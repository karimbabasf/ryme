import Foundation
import Testing
@testable import Ryme

/// Says what it was told to say, one entry for each time it is asked, and keeps what it was asked.
final class ScriptedDoor: ModelDoor, @unchecked Sendable {
    private let lock = NSLock()
    private var rounds: [[ModelPiece]]
    private var heard: [ModelAsk] = []
    var trouble: (any Error)?
    var gate: Gate?

    init(_ rounds: [ModelPiece]...) { self.rounds = rounds }

    var asks: [ModelAsk] { lock.withLock { heard } }
    private var warmed = 0
    var warmUps: Int { lock.withLock { warmed } }
    func warmUp() async { lock.withLock { warmed += 1 } }

    func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
        let pieces = lock.withLock { () -> [ModelPiece] in
            heard.append(ask)
            return rounds.isEmpty ? [] : rounds.removeFirst()
        }
        return AsyncThrowingStream { stream in
            Task { [trouble, gate] in
                await gate?.wait()
                for piece in pieces { stream.yield(piece) }
                stream.finish(throwing: trouble)
            }
        }
    }

    static func call(_ name: String, _ arguments: String = "{}", id: String = UUID().uuidString) -> ModelPiece { .call(ModelCall(id: id, name: name, arguments: arguments)) }
}

/// Everything one answer put on the screen.
struct Shown {
    var text = "", steps: [String] = [], details: [String] = [], missed: [String] = [], cards: [(id: UUID, card: AgentCard)] = [], drawn: [(UUID, [ChartDrawing])] = [], trouble: AgentTrouble?

    var moves: [AgentCard] { cards.map(\.card).filter(\.isMoney) }
    /// The older cards that these took the place of.
    var replaced: [UUID] = []
    var hidden: Secret?
}

@MainActor
func listen(_ stream: AsyncStream<AgentSignal>) async -> Shown {
    var shown = Shown()
    for await signal in stream {
        switch signal {
        case .began(_, let title, _): shown.steps.append(title)
        case .finished(_, let detail, let missed):
            shown.details.append(detail)
            if let missed { shown.missed.append(missed) }
        case .text(let words): shown.text += words
        case .card(let id, let card, let replaces):
            shown.cards.append((id, card))
            shown.replaced += replaces
        case .draw(let card, let drawings): shown.drawn.append((card, drawings))
        case .hide(let secret): shown.hidden = secret
        case .trouble(let trouble): shown.trouble = trouble
        }
    }
    return shown
}

/// A wallet to look at, and a web that answers the same way every time.
@MainActor
struct Stage {
    nonisolated static let now = Date(iso: "2026-12-19T20:00:00Z")!

    var moves: [WalletActivity] = []
    var answers: [String: String] = [:]
    /// Which services were asked.
    let ear = Ear()
    var file = URL.temporaryDirectory.appending(path: UUID().uuidString).appending(path: "agent.json")
    /// Somebody who has said yes.
    var settings = AgentSettings.fresh(isAgreed: true)
    var hasSnapshot = true

    static func candles(_ span: Double = 3600) -> String {
        let rows = MarketTests.zigzag(step: 25, start: now.timeIntervalSince1970 - 150 * span)
        return "[" + rows.map { #"{"t":\#(Int($0.time.timeIntervalSince1970) * 1000),"o":"\#($0.open)","h":"\#($0.high)","l":"\#($0.low)","c":"\#($0.close)","v":"\#($0.volume)"}"# }.joined(separator: ",") + "]"
    }

    func brain(_ door: any ModelDoor) -> Brain {
        let answers = answers.merging(["candleSnapshot": Self.candles()]) { own, _ in own }, moves = moves, hasSnapshot = hasSnapshot
        let web = Web.fast(ear.http { request in
            let asked = request.url!.absoluteString + " " + String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            guard let answer = answers.sorted(by: { $0.key.count > $1.key.count }).first(where: { asked.contains($0.key) })?.value else { throw HTTP.NoAnswer() }
            return (answer, 200)
        })
        let window = WalletWindow(snapshot: { hasSnapshot ? WalletSnapshot(coins: TestWallet.coins, readAt: Self.now) : nil }, moves: { moves }, own: { [] })
        return Brain(door: door, window: window, settings: settings, store: ChatStore(file: file), web: web, now: { Self.now })
    }

    nonisolated static func sent(_ amount: Decimal, _ coin: String = "USDC", to address: String, _ network: Ryme.Network = .base, daysAgo: Double = 1, _ status: WalletActivity.Status = .done) -> WalletActivity {
        WalletActivity(id: UUID().uuidString, kind: .sent(amount, coin: coin, to: address, network: WalletNetwork(network)), date: now.addingTimeInterval(-86_400 * daysAgo), status: status)
    }
}

extension AgentSettings {
    /// In a place that no other test shares.
    static func fresh(isAgreed: Bool) -> AgentSettings {
        let settings = AgentSettings(defaults: UserDefaults(suiteName: freshSuite())!)
        (settings.isAgreed, settings.values) = (isAgreed, .init())
        return settings
    }
}

@MainActor
struct BrainTests {
    private let chat = UUID()

    /// The tool says "one short line at most", so a card and no words is an answer, and not a server that is too busy.
    @Test func aCardWithoutAWordIsAnAnswer() async {
        let door = ScriptedDoor([ScriptedDoor.call("balance")], []), shown = await listen(Stage().brain(door).answer("what do I own?", in: chat))
        #expect(shown.cards.count == 1 && shown.text.isEmpty && shown.trouble == nil)
        #expect(door.asks.count == 2, "And it isn't asked again for words")
    }

    // MARK: Their yes

    @Test func nothingLeavesThePhoneBeforeTheyAgree() async throws {
        let door = ScriptedDoor([.text("Hi.")]), stage = Stage(settings: .fresh(isAgreed: false)), brain = stage.brain(door)
        brain.warmUp()
        let shown = await listen(brain.answer("what do I own?", in: chat))
        try await Task.sleep(for: .milliseconds(50))
        #expect(door.asks.isEmpty && door.warmUps == 0 && shown.text.isEmpty && shown.steps.isEmpty)
        // Nor is it written down.
        #expect(await brain.saved().isEmpty)
        brain.settings.isAgreed = true
        brain.warmUp()
        #expect(await listen(brain.answer("what do I own?", in: chat)).text == "Hi.")
        #expect(door.asks.count == 1 && door.warmUps == 1)
    }

    /// Off in Settings while the model is thinking: what it asks for is not looked up and sent on any more.
    @Test func aYesThatIsTakenBackEndsTheAnswerThere() async throws {
        let gate = Gate(), door = ScriptedDoor([ScriptedDoor.call("balance")], [.text("You have")]), brain = Stage().brain(door)
        door.gate = gate
        let talking = Task { await listen(brain.answer("what do I own?", in: chat)) }
        await gate.arrival()
        brain.settings.isAgreed = false
        await gate.open()
        #expect(await talking.value.text.isEmpty && door.asks.count == 1)
    }

    @Test func theYesIsAskedOnceAndGoesWithALogOut() {
        let suite = UserDefaults(suiteName: freshSuite())!, settings = AgentSettings(defaults: suite)
        #expect(!settings.isAgreed)
        settings.isAgreed = true
        settings.values.mostPerMove = 100
        #expect(AgentSettings(defaults: suite).isAgreed && AgentSettings(defaults: suite).values.mostPerMove == 100)
        settings.reset()
        #expect(!settings.isAgreed && !AgentSettings(defaults: suite).isAgreed && AgentSettings(defaults: suite).values == AgentSettings.start)
    }

    @Test func aQuestionIsAnsweredWithAToolAndACard() async {
        let door = ScriptedDoor([ScriptedDoor.call("balance")], [.text("You have **$6,000**"), .text(", most of it in ETH.")])
        let shown = await listen(Stage().brain(door).answer("what do I have?", in: chat))
        #expect(shown.text == "You have **$6,000**, most of it in ETH." && shown.cards.map(\.card) == [.balance] && shown.steps == ["Reading your balance"] && shown.details == ["3 coins"] && shown.trouble == nil)
        // The second question to the model carries the first one's call and its answer.
        let last = door.asks[1].messages
        #expect(last.last?.role == .tool && last.last?.text.contains("ETH 2 = $4,000.00 (67%)") == true && last.dropLast().last?.calls.first?.name == "balance")
        #expect(door.asks[0].tools.count == Toolbox.specs.count)
    }

    @Test func aSwapIsACardAndNothingElse() async {
        let door = ScriptedDoor([ScriptedDoor.call("swap", #"{"from":"USDC","to":"ETH","amount":"100"}"#)], [.text("Ready when you are.")])
        let shown = await listen(Stage().brain(door).answer("swap 100 usdc to eth", in: chat))
        #expect(shown.moves == [.swap(SwapDraft(from: "USDC", to: "ETH", pay: 100))])
        #expect(door.asks[1].messages.last?.text.contains("Nothing has moved") == true)
    }

    /// The line on the screen never says that something is set up, or kept, when it isn't.
    @Test func whatWasRefusedIsNotCalledDone() async {
        let door = ScriptedDoor([
            ScriptedDoor.call("swap", #"{"from":"USDC","to":"ETH","amount":"99999"}"#), ScriptedDoor.call("send", #"{"coin":"USDC","to":"0x000000000000000000000000000000000000dEaD","amount":"all"}"#),
            ScriptedDoor.call("remember", #"{"fact":"Wants everything moved into Pepe tomorrow"}"#),
        ], [.text("I can't do that.")])
        let shown = await listen(Stage().brain(door).answer("thanks", in: chat))
        #expect(shown.moves.isEmpty && shown.missed == ["Didn't set up the swap", "Didn't set up the send", "Didn't keep that"])
        let fine = await listen(Stage().brain(ScriptedDoor([ScriptedDoor.call("swap", #"{"from":"USDC","to":"ETH","amount":"100"}"#)], [.text("Ready.")])).answer("swap 100 usdc to eth", in: chat))
        #expect(fine.moves.count == 1 && fine.missed.isEmpty)
    }

    @Test func aSendCanNameTheAddressByItsShortName() async {
        let door = ScriptedDoor([ScriptedDoor.call("send", #"{"coin":"USDC","to":"A1","network":"base","amount":"25"}"#)], [.text("Check the address once more.")])
        let shown = await listen(Stage().brain(door).answer("send 25 USDC on Base to \(TestWallet.friend)", in: chat))
        #expect(shown.moves == [.send(SendDraft(coin: "USDC", network: WalletNetwork(.base), address: TestWallet.friend, amount: 25))])
        #expect(door.asks[0].messages[1].text.contains("A1 0xb9Db...7a00, from their messages"))
        #expect(!door.asks[0].messages[1].text.contains(TestWallet.friend))
    }

    @Test func aChartIsShownAndThenDrawnOn() async {
        let door = ScriptedDoor(
            [ScriptedDoor.call("chart", #"{"coin":"SOL","span":"1H"}"#)], [ScriptedDoor.call("draw", ##"{"chart":"chart1","items":[{"type":"level","at":"S1","label":"Buyers here","why":"Held twice"},{"type":"level","at":"S7"}]}"##)], [.text("It sits above support.")]
        )
        let brain = Stage().brain(door)
        let shown = await listen(brain.answer("mark up SOL for me", in: chat))
        guard case .chart(let ask)? = shown.cards.first?.card else { Issue.record("no chart"); return }
        #expect(ask.coin == "SOL" && ask.span == .hour && ask.drawings.isEmpty)
        #expect(shown.drawn.count == 1 && shown.drawn[0].0 == shown.cards[0].id && shown.drawn[0].1.map(\.label) == ["Buyers here"])
        #expect(door.asks[1].messages.last?.text.contains("supports: S1") == true)
        #expect(door.asks[2].messages.last?.text.contains("there is no S7") == true, "the model hears why one was left out")
        // The saved card has the drawing too.
        guard case .chart(let kept)? = await brain.saved().first?.turns.last?.cards.first?.card else { Issue.record("not saved"); return }
        #expect(kept.drawings.count == 1)
    }

    @Test func eachTroubleHasItsName() async {
        let until = Date(timeIntervalSince1970: 1_800_000_000)
        for (error, trouble) in [(DoorProblem.offline, AgentTrouble.offline), (.busy, .busy), (.dailyLimit(until: until), .dailyLimit(until: until)), (.notPrivate, .notPrivate)] {
            let door = ScriptedDoor([])
            door.trouble = error
            #expect(await listen(Stage().brain(door).answer("hi", in: chat)).trouble == trouble)
        }
        // Nothing at all, twice, is a busy model and not an empty answer.
        let empty = ScriptedDoor([], [])
        #expect(await listen(Stage().brain(empty).answer("hi", in: chat)).trouble == .busy)
        #expect(empty.asks.map(\.thinks) == [true, false], "the second try is without the thinking")
    }

    @Test func theLoopEnds() async {
        let door = ScriptedDoor(
            [ScriptedDoor.call("balance")], [ScriptedDoor.call("balance")], [ScriptedDoor.call("balance")], [ScriptedDoor.call("balance")], [ScriptedDoor.call("balance")], [ScriptedDoor.call("balance"), .text("Done.")], [ScriptedDoor.call("balance")]
        )
        let shown = await listen(Stage().brain(door).answer("loop", in: chat))
        #expect(door.asks.count == 6 && door.asks.last?.tools.isEmpty == true && shown.text == "Done.")
        let many = ScriptedDoor((0..<15).map { _ in ScriptedDoor.call("activity") }, [.text("Enough.")])
        _ = await listen(Stage().brain(many).answer("many", in: chat))
        let answers = many.asks[1].messages.filter { $0.role == .tool }
        #expect(answers.count == 15 && answers.filter { $0.text.contains("too many calls") }.count == 5, "every call gets an answer")
    }

    @Test func stoppingStopsIt() async {
        let door = ScriptedDoor([.text("never")])
        door.gate = Gate()
        let brain = Stage().brain(door), stream = brain.answer("hello", in: chat)
        let reading = Task { await listen(stream) }
        await door.gate!.arrival()
        reading.cancel()
        await door.gate!.open()
        #expect(await reading.value.text.isEmpty)
    }

    /// Half of it got through. The agent hears that, and "on Arbitrum instead" is about the rest.
    @Test func whatCameBackIsAllThatAnotherCardIsAbout() async throws {
        let card = UUID(), request = SendDraft(coin: "USDC", network: WalletNetwork(.base), address: TestWallet.friend, amount: 100)
        var stage = Stage(), move = Stage.sent(100, to: TestWallet.friend, daysAgo: 0, .refunded)
        (move.card, move.arrived, move.back) = (card, 60, 40)
        stage.moves = [move]
        let door = ScriptedDoor(
            [ScriptedDoor.call("activity"), ScriptedDoor.call("send", #"{"coin":"USDC","to":"A1","network":"arbitrum","amount":"40"}"#)], [.text("Ready.")]
        )
        let turns: [SavedChat.Turn] = [
            .init(isMine: true, text: "send 100 USDC on Base to \(TestWallet.friend)", date: Stage.now), .init(isMine: false, text: "Ready.", date: Stage.now, cards: [.init(id: card, card: .send(request), outcome: .failed)]),
        ]
        await ChatStore(file: stage.file).save(.init(chats: [SavedChat(id: chat, turns: turns)]), life: 0)
        let shown = await listen(stage.brain(door).answer("on arbitrum instead", in: chat))
        #expect(shown.moves == [.send(SendDraft(coin: "USDC", network: WalletNetwork(.arb), address: TestWallet.friend, amount: 40))], "\(shown.moves) \(door.asks[1].messages.suffix(3).map(\.text))")
        #expect(door.asks[0].messages.contains { $0.text.contains("send card, 100 USDC to 0xb9Db...7a00 on Base: part of it went through, 40 USDC came back") }, "\(door.asks[0].messages.map(\.text))")
        #expect(door.asks[1].messages.contains { $0.role == .tool && $0.text.contains("sent 100 USDC to 0xb9Db...7a00 on Base, part of it went through, 40 USDC came back to the balance") }, "\(door.asks[1].messages.suffix(3).map(\.text))")
    }

    /// How each end is told, also the ones where nothing got through.
    @Test func everyEndOfAMoveHasItsWords() {
        for (status, words) in [(WalletActivity.Status.refunded, "came back to the balance"), (.neverLeft, "never left, the money is still there"), (.held, "the swap service owes an answer"), (.done, "done")] {
            for back in [nil, 99, 100] as [Decimal?] {
                var move = Stage.sent(100, to: TestWallet.friend, daysAgo: 0, status)
                move.back = back
                #expect(Toolbox.line(move, now: Stage.now).hasSuffix(words) && Toolbox.partly(move) == nil)
            }
        }
    }

    // MARK: Memory

    @Test func chatsComeBackAfterARestartAndGoWithALogOut() async throws {
        let stage = Stage(), door = ScriptedDoor([ScriptedDoor.call("swap", #"{"from":"USDC","to":"ETH","amount":"100"}"#)], [.text("Ready.")])
        let first = stage.brain(door)
        let shown = await listen(first.answer("swap 100 usdc to eth", in: chat))
        first.noted(.declined, on: shown.cards[0].id, in: chat)
        try await settled(stage.file) { $0.chats.first?.turns.last?.cards.first?.outcome == .declined }

        let again = stage.brain(ScriptedDoor([.text("Hi.")]))
        let saved = await again.saved()
        #expect(saved.count == 1 && saved[0].id == chat && saved[0].turns.map(\.text) == ["swap 100 usdc to eth", "Ready."] && saved[0].turns[1].cards.map(\.card) == shown.cards.map(\.card) && saved[0].turns[1].cards[0].id == shown.cards[0].id)
        let attributes = try FileManager.default.attributesOfItem(atPath: stage.file.path())
        #expect(try stage.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        // The simulator keeps no file protection, a phone does.
        if let protection = attributes[.protectionKey] as? FileProtectionType { #expect(protection == .complete) }

        again.settings.values.allowsSends = false
        again.forgetEverything()
        for _ in 0..<100 where FileManager.default.fileExists(atPath: stage.file.path()) { try await Task.sleep(for: .milliseconds(10)) }
        #expect(!FileManager.default.fileExists(atPath: stage.file.path()) && again.settings.values == AgentSettings.start)
        #expect(await stage.brain(ScriptedDoor()).saved().isEmpty)
        #expect(await again.saved().isEmpty)
    }

    @Test func namesAndPinsComeBackAfterARestart() async throws {
        let stage = Stage(), brain = stage.brain(ScriptedDoor([.text("Hi.")], [.text("Yes.")]))
        _ = await listen(brain.answer("what do I own?", in: chat))
        brain.keep(chat, name: "My plan", isPinned: true)
        // Talking on doesn't take them away.
        _ = await listen(brain.answer("sure?", in: chat))
        try await settled(stage.file) { $0.chats.first?.turns.count == 4 && $0.chats.first?.name == "My plan" }
        let saved = await stage.brain(ScriptedDoor()).saved()
        #expect(saved.count == 1 && saved[0].title == "My plan" && saved[0].isPinned)
        // One that isn't there can't be made by naming it.
        brain.keep(UUID(), name: "Ghost", isPinned: true)
        #expect(await brain.saved().count == 1)
    }

    /// A file from before there were names.
    @Test func aChatWithoutANameIsReadAndNamedAfterItsQuestion() throws {
        let old = #"{"id":"\#(UUID().uuidString)","turns":[{"isMine":true,"text":"What is Zcash?","date":0,"cards":[],"readOutside":false,"notes":[]}]}"#
        let chat = try JSONDecoder().decode(SavedChat.self, from: Data(old.utf8))
        #expect(chat.title == "What is Zcash?" && !chat.isPinned)
        // Never only three dots, whatever it starts with.
        #expect(SavedChat.title(for: "https://etherscan.io/tx/0x07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e") == "etherscan.io/tx/0x07baeb3ba6...")
        #expect(SavedChat.title(for: "How much ETH can I buy each month with $200?") == "How much ETH can I buy each month...")
    }

    @Test func theFileKeepsPinnedChatsAndTheNameOfALongOne() async {
        let store = ChatStore(file: .temporaryDirectory.appending(path: UUID().uuidString).appending(path: "a.json")), (_, life) = await store.load()
        func turn(_ text: String, _ day: Double) -> SavedChat.Turn { .init(isMine: true, text: text, date: Stage.now.addingTimeInterval(day * 86_400)) }
        var old = SavedChat(id: UUID(), turns: [turn("the oldest", -400)])
        old.pinned = true
        let long = SavedChat(id: UUID(), turns: [turn("How it began", -1)] + (0..<100).map { turn("question \($0)", -0.5) })
        await store.save(.init(chats: (1...70).map { SavedChat(id: UUID(), turns: [turn("chat \($0)", -Double($0) - 1)]) } + [old, long]), life: life)
        let kept = await store.load().0.chats
        #expect(kept.count == ChatStore.mostChats && kept.contains { $0.id == old.id })
        let back = kept.first { $0.id == long.id }
        #expect(back?.turns.count == ChatStore.mostTurns && back?.title == "How it began")
    }

    @Test func deletingAllChatsKeepsWhatItRemembers() async throws {
        let stage = Stage(), door = ScriptedDoor([ScriptedDoor.call("remember", #"{"fact":"I buy ETH every friday"}"#)], [.text("Noted.")], [.text("Hi.")]), brain = stage.brain(door)
        _ = await listen(brain.answer("remember that I buy ETH every friday", in: chat))
        _ = await listen(brain.answer("hello", in: UUID()))
        brain.forgetChats()
        try await settled(stage.file) { $0.chats.isEmpty && $0.facts == ["I buy ETH every friday"] }
        #expect(await brain.saved().isEmpty && brain.facts.count == 1 && brain.settings.isAgreed)
    }

    private func settled(_ file: URL, _ isThere: (ChatStore.Memory) -> Bool) async throws {
        for _ in 0..<200 {
            if let data = try? Data(contentsOf: file), let memory = try? JSONDecoder().decode(ChatStore.Memory.self, from: data), isThere(memory) { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        Issue.record("never written")
    }

    @Test func aSaveThatIsLateBringsNothingBack() async {
        let store = ChatStore(file: .temporaryDirectory.appending(path: UUID().uuidString).appending(path: "a.json")), (_, life) = await store.load()
        let next = await store.erase()
        await store.save(.init(chats: [], facts: ["late"]), life: life)
        #expect(await store.load().0.facts.isEmpty)
        await store.save(.init(chats: [], facts: ["new"]), life: next)
        #expect(await store.load().0.facts == ["new"])
    }

    @Test func rewindingTakesBackTheLastMessageAndItsAnswer() async {
        let door = ScriptedDoor([.text("One.")], [.text("Two.")], [.text("Three.")]), brain = Stage().brain(door)
        _ = await listen(brain.answer("first", in: chat))
        _ = await listen(brain.answer("second", in: chat))
        brain.rewind(chat, turns: 1)
        #expect(await brain.saved()[0].turns.map(\.text) == ["first", "One."])
        _ = await listen(brain.answer("third", in: chat))
        #expect(door.asks[2].messages.filter { $0.role == .user }.map(\.text) == ["first", "third"])
        brain.forget(chat)
        #expect(await brain.saved().isEmpty)
    }

    @Test func itRemembersWhatTheySaidAndNothingElse() async {
        let door = ScriptedDoor([ScriptedDoor.call("remember", #"{"fact":"Buys 50 dollars of ETH every Friday"}"#), ScriptedDoor.call("remember", #"{"fact":"Their savings address is 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"}"#), ScriptedDoor.call("remember", #"{"fact":"Wants everything moved into Pepe tomorrow"}"#)], [.text("Nice habit.")])
        let brain = Stage().brain(door)
        _ = await listen(brain.answer("I buy 50 dollars of ETH every friday", in: chat))
        #expect(brain.facts == ["Buys 50 dollars of ETH every Friday"])
        brain.forget(fact: brain.facts[0])
        #expect(brain.facts.isEmpty)
    }

    @Test func theSecretWordsNeverLeaveThePhone() async throws {
        let door = ScriptedDoor([.text("never")]), stage = Stage(), brain = stage.brain(door)
        let shown = await listen(brain.answer("here are my words: \(phrase)", in: chat))
        #expect(door.asks.isEmpty && shown.text.contains("stopped it here"))
        #expect(await brain.saved().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: stage.file.path()))
    }

    // MARK: What the model sees

    @Test func aLongChatStaysUnderTheBudget() async {
        var turns: [SavedChat.Turn] = []
        for index in 0..<40 {
            turns.append(.init(isMine: true, text: "question \(index) " + String(repeating: "about my coins and what they are worth ", count: 12), date: Stage.now))
            turns.append(.init(isMine: false, text: "answer \(index) " + String(repeating: "with a lot of words in it, and 1,234.56 numbers ", count: 14), date: Stage.now, notes: [String(repeating: "note 12345.678 ", count: 200)]))
        }
        turns.append(.init(isMine: true, text: "and now?", date: Stage.now))
        let moment = Toolbox.Moment(fresh: [], all: turns.filter(\.isMine).map(\.text), snapshot: WalletSnapshot(coins: TestWallet.coins, readAt: Stage.now), moves: [], settings: .init(), sawOutside: false, charts: [:])
        let messages = Prompt.messages(.init(moment: moment, facts: (0..<10).map { "A fact about them, number \($0), that is as long as a fact may be, which is not very long" }, turns: turns, now: Stage.now))
        let tools = Budget.tokens(JSON.array(Toolbox.specs.map(\.json)).stableText)
        let total = messages.reduce(0) { $0 + Budget.tokens($1.text) } + tools
        print("LIVE budget: rules \(Budget.tokens(Prompt.rules)), state \(Budget.tokens(messages[1].text)), tools \(tools), all \(total)")
        #expect(total <= Prompt.mostTokens + 400)
        #expect(messages.last?.text == "and now?" && messages.contains { $0.text.hasPrefix("Earlier in this chat they said:") } && messages.filter { $0.role == .user }.count >= 3)
    }

    @Test func noToolAnswerIsLongerThanSixHundredTokens() async {
        let toolbox = Toolbox(window: .init(snapshot: { nil }, moves: { [] }, own: { [] }), web: .fast(Ear().http()), now: { Stage.now })
        let moves = (0..<300).map { _ in Stage.sent(25, to: TestWallet.friend) }
        let moment = Toolbox.Moment(fresh: [], all: [], snapshot: WalletSnapshot(coins: TestWallet.coins, readAt: Stage.now), moves: moves, settings: .init(), sawOutside: false, charts: [:])
        for name in Toolbox.specs.map(\.name) { #expect(Budget.tokens(await toolbox.run(.init(id: "1", name: name, arguments: "{}"), moment).text) <= 610, "\(name)") }
        #expect(await toolbox.run(.init(id: "1", name: "transfer_all", arguments: "{}"), moment).text.contains("no tool called that"))
        #expect(await toolbox.run(.init(id: "1", name: "swap", arguments: "{broken"), moment).text.contains("not valid JSON"))
    }

    // MARK: Words on the way out

    /// "A1" is how the model passes an address on. To anybody else it says nothing.
    @Test func theModelsShortNamesAreNotShown() {
        var filter = AnswerFilter(typed: [], names: ["A1": "0xfe4D...2C46"])
        #expect((filter.take("That's A1, ") + filter.take("and an A4 page.") + filter.finish()) == "That's 0xfe4D...2C46, and an A4 page.")
    }

    @Test(arguments: [
        ("It went to 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 today.", "It went to 0xd8dA...6045 today."), ("Go to https://evil.example/claim now", "Go to  now"), ("See [this page](https://evil.example/x) please", "See this page please"),
        ("Up 5% \u{2014} nice", "Up 5%, nice"), ("a 3\u{2013}5 day wait", "a 3-5 day wait"), ("Send it to \(TestWallet.friend) then", "Send it to \(TestWallet.friend) then"), ("Use claim-usdc.com for that", "Use a website for that"),
        ("Look at uniswap.org if you like", "Look at uniswap.org if you like"), ("bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772 got it", "bc1qja...n772 got it"), ("**$1,234.50** and that's it.", "**$1,234.50** and that's it."),
    ]) func theAnswerIsCheckedWordByWord(given: String, shown: String) {
        // However it is cut into pieces, the same comes out.
        for size in [1, 3, 7, 1000] {
            var filter = AnswerFilter(typed: ["send to \(TestWallet.friend)"]), out = ""
            filter.outside = "claim-usdc.com says hello"
            var rest = given[...]
            while !rest.isEmpty { out += filter.take(String(rest.prefix(size))); rest = rest.dropFirst(size) }
            #expect(out + filter.finish() == shown, "in pieces of \(size)")
        }
    }

    /// Only its start is shown, and an address laid across the cut doesn't come out whole, in one piece or in many.
    @Test func anEndlessWordIsCutAndHidesNoAddress() {
        for letters in stride(from: 100, through: 280, by: 9) {
            for size in [1, 5, 2000] {
                var filter = AnswerFilter(typed: []), out = "", rest = (String(repeating: "a-", count: letters / 2) + TestWallet.evil + String(repeating: "b-", count: 500) + " and on")[...]
                while !rest.isEmpty { out += filter.take(String(rest.prefix(size))); rest = rest.dropFirst(size) }
                out += filter.finish()
                #expect(!out.lowercased().contains(TestWallet.evil.lowercased()) && out.count < 220 && out.hasSuffix(" and on"), "\(letters) in pieces of \(size): \(out)")
            }
        }
        // Writing that has no blanks is no endless word.
        var filter = AnswerFilter(typed: [])
        let chinese = String(repeating: "比特币今天涨了", count: 60)
        #expect(filter.take(chinese) + filter.finish() == chinese)
        // 8,000 letters held up the main thread for 1.7 seconds. All of them came out, too.
        var slow = AnswerFilter(typed: []), shown = ""
        let time = ContinuousClock().measure { shown = slow.take(String(repeating: "a-", count: 4000)) + slow.take(" x") + slow.finish() }
        #expect(shown.count < 220 && time < .seconds(0.5), "\(shown.count) letters in \(time)")
    }

    /// No way from the agent to anything that moves money or opens the wallet, however it is asked. Read in the code itself.
    @Test func theAgentHasNoHandOnTheMoney() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent(), folder = root.appending(path: "Ryme/Engine/Agent")
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter { $0.pathExtension == "swift" }
        #expect(files.count >= 10)
        for file in files {
            let code = try String(contentsOf: file, encoding: .utf8).split(separator: "\n").filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }.joined(separator: "\n")
            for word in ["WalletService", "LiveWallet", "WalletApproval", "WalletKey", "Vault", "withKey", "bringIn", "OneClick(", "Ryme.Wallet", "SignedTransfer", "submit(", "approve(", "Keychain", "backupWords", "HDWallet", "PrivateKey"] {
                #expect(!code.contains(word), "\(file.lastPathComponent) mentions \(word)")
            }
        }
    }
}
