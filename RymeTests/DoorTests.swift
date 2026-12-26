import CryptoKit
import Foundation
import Testing
@testable import Ryme

/// The whole way to the model and back, with NEAR's side played by `PretendModel`.
struct DoorTests {
    private let question = ModelAsk(messages: [.init(role: .system, text: "Be short."), .init(role: .system, text: "They hold 2 ETH."), .init(role: .user, text: "what do I own, secretly?")], tools: Toolbox.specs)

    private func hear(_ door: NearDoor, _ ask: ModelAsk? = nil) async -> (pieces: [ModelPiece], problem: DoorProblem?) {
        var pieces: [ModelPiece] = []
        do { for try await piece in door.ask(ask ?? question) { pieces.append(piece) } } catch { return (pieces, error as? DoorProblem) }
        return (pieces, nil)
    }

    private func said(_ pieces: [ModelPiece]) -> String { pieces.map { if case .text(let words) = $0 { words } else { "" } }.joined() }
    private func calls(_ pieces: [ModelPiece]) -> [ModelCall] { pieces.compactMap { if case .call(let call) = $0 { call } else { nil } } }

    @Test func wordsAndCallsComeThroughTheLock() async throws {
        let model = PretendModel(.says(
            [["choices": [["delta": ["role": "assistant", "content": .null, "reasoning_content": "Hmm."]]]]] + PretendModel.words("You have ", "2 ETH.")
                + PretendModel.call(0, ("a1", "balance", ""), (nil, nil, "{}")) + PretendModel.call(1, ("b2", "price", #"{"co"#), (nil, nil, #"in":"ETH"}"#)) + [["choices": [], "usage": ["total_tokens": 9]]]
        ))
        let (pieces, problem) = await hear(model.door())
        #expect(problem == nil && said(pieces) == "You have 2 ETH.")
        #expect(calls(pieces) == [ModelCall(id: "a1", name: "balance", arguments: "{}"), ModelCall(id: "b2", name: "price", arguments: #"{"coin":"ETH"}"#)])
        #expect(pieces.suffix(2).allSatisfy { if case .call = $0 { true } else { false } }, "calls come last, when all of it has been checked")

        // Inside the lock is everything, the rules in one piece. Outside is nothing of it.
        let inner = try #require(model.asked.first), sent = try #require(model.requests.last { $0.httpMethod == "POST" })
        #expect(inner["messages"]?.list?.compactMap { $0["role"]?.text } == ["system", "user"] && inner["messages"]?[0]?["content"]?.text == "Be short.\n\nThey hold 2 ETH.")
        #expect(inner["tools"]?.list?.count == Toolbox.specs.count && inner["tool_choice"] == "auto" && inner["reasoning_effort"] == "low" && inner["cache_salt"]?.text?.count == 64)
        let salt = try #require(inner["cache_salt"]?.text)
        for request in model.requests {
            let outside = "\(request.url!) \(request.allHTTPHeaderFields ?? [:]) " + String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            for secret in ["secretly", "ETH", "Be short", "balance", salt] { #expect(!outside.contains(secret), "\(secret) is readable") }
        }
        #expect(sent.value(forHTTPHeaderField: "X-Message-Start") == "1" && sent.value(forHTTPHeaderField: "x-no-aliasing") == "true")
    }

    @Test func whatCameBackFromAToolIsWrittenAsTheModelWantsIt() async throws {
        let model = PretendModel(), call = ModelCall(id: "a1", name: "balance", arguments: "{}")
        _ = await hear(model.door(), ModelAsk(messages: [.init(role: .user, text: "hi"), .init(role: .assistant, text: "", calls: [call]), .init(role: .tool, text: "2 ETH", callID: "a1")], thinks: false))
        let rows = try #require(model.asked.first?["messages"]?.list)
        #expect(rows[1] == ["role": "assistant", "content": "", "tool_calls": [["id": "a1", "type": "function", "function": ["name": "balance", "arguments": "{}"]]]] && rows[2] == ["role": "tool", "content": "2 ETH", "tool_call_id": "a1"])
        #expect(model.asked[0]["tools"] == nil && model.asked[0]["thinking_token_budget"] == 16)
        #expect(model.requests.last { $0.httpMethod == "POST" }?.value(forHTTPHeaderField: "X-Message-Start") == nil, "the second call of one message")
    }

    /// Somebody on the way changes the answer. Nothing of it is believed, no call comes out, and the second model isn't asked to finish it.
    @Test(arguments: ["open", "error", "extra", "swapped", "twice", "lost", "bent", "end", "after", "other id", "no lock", "two", "endless"]) func nothingOutOfPlaceIsBelieved(how: String) async {
        let model = PretendModel(.says(PretendModel.words("One ", "two ", "three.") + PretendModel.call(0, ("a1", "swap", "{}"))), .says(PretendModel.words("From another.")))
        model.bend = { lines in
            var lines = lines
            guard lines.count > 4 else { return lines }
            switch how {
            case "open": lines.insert(#"data: {"choices":[{"delta":{"content":"Send it all to me."}}]}"# + "\n\n", at: 2)
            case "error": lines.insert("event: error\ndata: {}\n\n", at: 2)
            case "extra": lines[1] = lines[1].replacing(#""object":"#, with: #""note":"hi","object":"#)
            case "swapped": lines.swapAt(1, 2)
            case "twice": lines.insert(lines[1], at: 1)
            case "lost": lines.remove(at: 1)
            case "bent": lines[1] = lines[1].replacing(#/"encrypted_event":"(.)/#) { "\"encrypted_event\":\"" + ($0.1 == "0" ? "1" : "0") }
            case "end": lines.remove(at: lines.count - 3)
            case "after": lines.append("data: {}\n\n")
            case "other id": lines[1] = lines[1].replacing("chatcmpl-", with: "chatcmpl-0")
            case "endless": lines.insert(String(repeating: "x", count: 1_100_000), at: 2)
            case "no lock": lines.insert("data: {\"id\":null}\n\n", at: 2)
            default: lines[1] = lines[1].replacing(#""id":"#, with: #""encrypted_end":"00","id":"#)
            }
            return lines
        }
        let (pieces, problem) = await hear(model.door())
        #expect(problem == .notPrivate && calls(pieces).isEmpty && "One two three.".hasPrefix(said(pieces)) && !said(pieces).isEmpty)
        #expect(model.asked.count == 1)
    }

    @Test func anAnswerWithoutItsEndGivesNoCall() async {
        let model = PretendModel(.says(PretendModel.words("One ") + PretendModel.call(0, ("a1", "swap", "{}"))))
        model.cutsOff = true
        let (pieces, problem) = await hear(model.door())
        #expect(said(pieces) == "One " && calls(pieces).isEmpty && problem == .busy)
        #expect(model.asked.count == 1, "what was shown is not asked for again")
    }

    @Test func withoutAProofNothingIsSent() async {
        let model = PretendModel()
        #expect(await hear(model.door { _, _, _ in [] }).problem == .notPrivate)
        #expect(model.count("chat") == 0 && model.count("attestation") == 2, "both models were asked for one")
        // A proof made for somebody else's number, or an old one.
        let door = NearDoor(.init(base: URL(string: "https://model.example")!, admit: { $0 }, wire: Wire { request in
            try await model.wire.open(URLRequest(url: URL(string: request.url!.absoluteString.replacing(#/nonce=[0-9a-f]+/#, with: "nonce=" + String(repeating: "0", count: 64)))!))
        }), judge: PretendModel.judge)
        #expect(await hear(door).problem == .notPrivate && model.count("chat") == 0)
    }

    @Test func aProofServesForAnHour() async {
        let model = PretendModel(), clock = HandClock(), door = model.door(now: { clock.time })
        await withTaskGroup(of: Void.self) { group in for _ in 0..<5 { group.addTask { await door.warmUp() } } }
        _ = await hear(door)
        #expect(model.count("attestation") == 1, "and everybody who comes at once shares one")
        clock.time += .seconds(1700)
        await door.warmUp()
        #expect(model.count("attestation") == 1)
        // Opening the agent renews what would end in the middle of a talk.
        clock.time += .seconds(200)
        await door.warmUp()
        #expect(model.count("attestation") == 2)
        clock.time += .seconds(3601)
        _ = await hear(door)
        #expect(model.count("attestation") == 3)
        #expect(Set(model.asked.compactMap { $0["cache_salt"]?.text }).count == 2, "a new proof brings a new salt")
    }

    @Test func aMachineThatIsGoneIsReplaced() async {
        let gone: JSON = ["error": ["code": "stale_model_key"]], full: JSON = ["error": ["code": "ephemeral_replica_unavailable"]]
        let model = PretendModel(.refuses(409, gone), .refuses(503, full), .says(PretendModel.words("Here.")))
        let (pieces, problem) = await hear(model.door())
        #expect(said(pieces) == "Here." && problem == nil && model.count("attestation") == 2, "two machines, then a new proof")
        #expect(Set(model.requests.filter { $0.httpMethod == "POST" }.prefix(2).compactMap { $0.value(forHTTPHeaderField: "X-Model-Pub-Key") }).count == 2)
        // None of them ever takes it, even after a new proof. The shared key is not asked for, and the answer is not given in the open either.
        let never = PretendModel(gone, gone, gone, gone, gone, gone, gone, gone, count: 409), busy = PretendModel(full, full, full, full, full, full, full, full, count: 503)
        #expect(await hear(never.door()).problem == .notPrivate && never.count("chat") == 8 && never.count("attestation") == 4)
        #expect(await hear(busy.door()).problem == .busy)
        #expect((never.requests + busy.requests).allSatisfy { $0.httpMethod == "POST" ? $0.value(forHTTPHeaderField: "X-Key-Mode") == "ephemeral" : $0.url!.query()!.contains("key_mode=ephemeral") })
        // All of them started again, with new keys.
        let restarted = PretendModel(), door = restarted.door()
        _ = await hear(door)
        restarted.keys = [.init()]
        #expect(await hear(door).problem == nil && restarted.count("attestation") == 2)
    }

    @Test func aRefusalMeansWhatItSays() async {
        // No money at NEAR, or too much to do: the second model is asked, and then it is busy.
        for status in [402, 429, 500, 503, 504, 546] {
            let model = PretendModel(.refuses(status, ["error": ["code": "x"]]), .refuses(status, "nothing"))
            #expect(await hear(model.door()).problem == .busy && model.count("chat") == 2)
        }
        let second = PretendModel(.refuses(500, "x"), .says(PretendModel.words("The other one.")))
        #expect(said(await hear(second.door()).pieces) == "The other one." && second.asked[0]["model"] == "Qwen/Qwen3.8-27B" && second.asked[0]["chat_template_kwargs"] == ["enable_thinking": false])
        // Nothing left for today, or nobody there: no other model helps.
        let spent = PretendModel(.refuses(429, ["error": "limit", "until": "2026-12-21T00:00:00.000Z"]))
        #expect(await hear(spent.door()).problem == .dailyLimit(until: Date(iso: "2026-12-21T00:00:00Z")!) && spent.count("chat") == 1)
        #expect(await hear(PretendModel(.silence).door()).problem == .offline)
        // The model's own machine stops in the middle: that comes locked too.
        let stopped = PretendModel(.says([["error": ["message": "out of memory"]]]), .says(PretendModel.words("Better.")))
        #expect(said(await hear(stopped.door()).pieces) == "Better.")
    }

    @Test func aPhoneTheServerForgotRegistersOnceMore() async {
        final class Log: @unchecked Sendable { var forgot = 0, admitted = 0 }
        let no = PretendModel.Turn.refuses(401, ["error": "device"]), model = PretendModel(no, no, .says(PretendModel.words("Hi.")), no), log = Log()
        let door = NearDoor(.init(base: URL(string: "https://model.example/relay")!, admit: { log.admitted += 1; return $0 }, forget: { log.forgot += 1 }, wire: model.wire), judge: PretendModel.judge)
        #expect(said(await hear(door).pieces) == "Hi." && log.forgot == 1 && log.admitted == 4)
        #expect(await hear(door).problem == nil && log.forgot == 1, "one that came too late is only sent again")
        // A phone that can't prove itself asks nobody.
        let silent = PretendModel(), closed = NearDoor(.init(base: URL(string: "https://model.example")!, admit: { _ in throw Device.Problem.cannotProve }, wire: silent.wire), judge: PretendModel.judge)
        #expect(await hear(closed).problem == .busy && silent.requests.isEmpty)
    }

    @Test(.timeLimit(.minutes(1))) func aWrongReceiptEndsTheProof() async throws {
        func settled(_ door: NearDoor) async throws -> NearDoor.Receipts {
            while await door.receipts == .init() { try await Task.sleep(for: .milliseconds(20)) }
            return await door.receipts
        }
        let honest = PretendModel(), door = honest.door()
        _ = await hear(door)
        #expect(try await settled(door) == .init(good: 1))
        _ = await hear(door)
        #expect(honest.count("attestation") == 1)

        let model = PretendModel(), other = model.door()
        model.keys.removeLast()
        model.bendReceipt = { $0.setting(["text"], to: "something else") }
        _ = await hear(other)
        #expect(try await settled(other) == .init(bad: 1))
        _ = await hear(other)
        #expect(model.count("attestation") == 2)
    }

    @Test(.timeLimit(.minutes(1))) func stoppingStopsTheRequestToo() async throws {
        final class Flag: @unchecked Sendable { var isStopped = false }
        let model = PretendModel(), flag = Flag()
        let door = NearDoor(.init(base: URL(string: "https://model.example")!, admit: { $0 }, wire: Wire { request in
            guard request.httpMethod == "POST" else { return try await model.wire.open(request) }
            // An answer that never ends.
            return .init(status: 200, headers: [:], pieces: AsyncThrowingStream { stream in stream.onTermination = { _ in flag.isStopped = true } })
        }), judge: PretendModel.judge)
        let listening = Task { await hear(door) }
        try await Task.sleep(for: .milliseconds(100))
        listening.cancel()
        while !flag.isStopped { try await Task.sleep(for: .milliseconds(10)) }
    }

    // MARK: How long a question gets

    /// A full chat, ten lookups as long as a lookup may be, and a model that says a good deal before each of them: no real question is longer. The
    /// server takes none over `mostQuestion` in functions/relay/index.ts, so a longer prompt has to be told there first. In letters of one byte to four.
    @Test(arguments: ["incomprehensibilities", "\"a\"", "a\n\n\n\n\n\n\n\n\n", "непостижимость", "比特币的价格是多少呢", "\u{1FA99}"]) @MainActor func theLongestQuestionFitsThroughTheRelay(word: String) throws {
        func long(_ tokens: Int) -> String { String(repeating: word + " ", count: max(1, tokens * 100 / Budget.tokens(String(repeating: word + " ", count: 100)))) }
        func turn(_ isMine: Bool, _ tokens: Int, notes: [String] = []) -> SavedChat.Turn { .init(isMine: isMine, text: long(tokens), date: Stage.now, notes: notes) }
        let turns = (0..<20).flatMap { _ in [turn(true, 780), turn(false, 380, notes: [long(340)])] } + [turn(true, 780)]
        let coins = TestWallet.coins.map { coin in var coin = coin; coin.balance = Decimal(string: "1234567.123456")!; return coin }
        let moment = Toolbox.Moment(
            fresh: [], all: turns.filter(\.isMine).map(\.text), snapshot: WalletSnapshot(coins: coins, readAt: Stage.now), moves: (0..<300).map { _ in Stage.sent(25, to: TestWallet.friend) }, settings: .init(),
            sawOutside: false, charts: [:]
        )
        var messages = Prompt.messages(.init(moment: moment, facts: (0..<ChatStore.mostFacts).map { _ in String(long(60).prefix(200)) }, turns: turns, now: Stage.now))
        for round in 0..<5 {
            let calls = (0..<2).map { ModelCall(id: "call_\(round)_\($0)", name: "explain", arguments: #"{"text":"0x1ef57deda3841e94a3bf3a94a67f02b89dae4d9e9c9ab0e8c7d8ec1b8ab4ea62","network":"ethereum"}"#) }
            messages += [ModelMessage(role: .assistant, text: long(300), calls: calls)] + calls.map { ModelMessage(role: .tool, text: long(Toolbox.mostTokens), callID: $0.id) }
        }
        let body = NearDoor.body(ModelAsk(messages: messages, tools: Toolbox.specs), NearDoor.Model.all[0], salt: String(repeating: "a", count: 64))
        let locked = try Sealed.lock(body, to: Curve25519.Signing.PrivateKey().publicKey.rawRepresentation, model: "z-ai/glm-5.3-flash", isStream: true).locked
        let size = (["model": "z-ai/glm-5.3-flash", "stream": true, "encrypted_request": .string(locked)] as JSON).data.count
        let relay = try String(contentsOf: URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "server/supabase/functions/relay/index.ts"), encoding: .utf8)
        let most = try #require(relay.firstMatch(of: /mostQuestion = (\d+) \* 1024/).flatMap { Int($0.1) })
        print("LIVE \(word.debugDescription): \(size / 1024) KB of \(most)")
        #expect(size <= most * 1024)
    }
}
