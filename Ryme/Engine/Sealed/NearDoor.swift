import CryptoKit
import Foundation

/// The way to the model at NEAR AI. Before anything is asked, the machine that will answer proves itself: a real sealed chip, NEAR's own system and
/// programs on it, and a key that lives nowhere but in its memory. The question is locked to that key on this phone, and the answer comes back locked
/// to the question, so whoever carries them, Ryme's server too, sees sizes and times. When any of it doesn't hold, nothing is sent. There is no other
/// way through here, and none without the lock.
actor NearDoor: ModelDoor {
    /// Where requests go, and what it takes to be let in there.
    struct Line: Sendable {
        let base: URL
        /// Puts on the request whatever proves that it may ask.
        let admit: @Sendable (URLRequest) async throws -> URLRequest
        /// The other side doesn't know this phone any more.
        var forget: @Sendable () async -> Void = {}
        var wire = Wire.live
    }

    struct Model: Sendable {
        let name: String
        /// How little it should think, which each of them is told in its own words.
        let calm: [String: JSON], calmer: [String: JSON]

        /// The answer comes from the first. The second stands in while the first is away or can't prove itself.
        static let all = [
            Model(name: "z-ai/glm-5.3-flash", calm: ["reasoning_effort": "low"], calmer: ["reasoning_effort": "low", "thinking_token_budget": 16]),
            Model(name: "Qwen/Qwen3.8-27B", calm: ["chat_template_kwargs": ["enable_thinking": false]], calmer: ["chat_template_kwargs": ["enable_thinking": false]]),
        ]
    }

    /// The keys among these proofs that hold.
    typealias Judge = @Sendable (_ proofs: [JSON], _ model: String, _ nonce: Data) async throws -> [Data]

    /// How many receipts held, didn't, or never came.
    struct Receipts: Equatable, Sendable { var good = 0, bad = 0, missing = 0 }

    private struct Proof {
        /// One for each machine. The first is used for as long as it answers, because it remembers how the last question began.
        var keys: [Data]
        /// Keeps this phone's questions apart from everybody else's inside the machine. It only ever travels inside the lock.
        let salt = Sealed.random(32).hex
        let made: ContinuousClock.Instant
    }

    private let line: Line, models: [Model], judge: Judge, now: @Sendable () -> ContinuousClock.Instant
    private var proofs: [String: Proof] = [:], proving: [String: Task<Proof, any Error>] = [:]
    private(set) var receipts = Receipts()
    private static let life: Duration = .seconds(3600), most = 2000

    init(
        _ line: Line, models: [Model] = Model.all, judge: @escaping Judge = { try await Papers.shared.keys(in: $0, model: $1, nonce: $2) },
        now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }
    ) { (self.line, self.models, self.judge, self.now) = (line, models, judge, now) }

    // MARK: ModelDoor

    /// Renews a proof that would run out in the middle of a talk.
    func warmUp() async { _ = try? await proof(of: models[0], younger: Self.life / 2) }

    nonisolated func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
        AsyncThrowingStream { stream in
            let work = Task {
                do {
                    try await answer(ask) { stream.yield($0) }
                    stream.finish()
                } catch { stream.finish(throwing: error is CancellationError ? error : DoorProblem(error)) }
            }
            stream.onTermination = { _ in work.cancel() }
        }
    }

    // MARK: One question

    /// This machine started again and knows the key no more, or it is too busy.
    private struct Gone: Error { let isStale: Bool }

    private func answer(_ ask: ModelAsk, _ give: (ModelPiece) -> Void) async throws {
        var hasSpoken = false, problems: [DoorProblem] = []
        for model in models {
            do {
                return try await answer(ask, model) { piece in
                    hasSpoken = true
                    give(piece)
                }
            } catch is CancellationError { throw CancellationError() } catch {
                let problem = DoorProblem(error)
                // Two models can't share one answer, and neither can help without a network or with nothing left for today.
                guard !hasSpoken, problem == .busy || problem == .notPrivate else { throw problem }
                problems.append(problem)
            }
        }
        throw problems.contains(.busy) ? DoorProblem.busy : .notPrivate
    }

    private func answer(_ ask: ModelAsk, _ model: Model, _ give: (ModelPiece) -> Void) async throws {
        var last: Gone?
        // Every machine there is a proof of, and then one new proof. Nothing has been shown by then: a machine says this before its first word.
        for _ in 0..<2 {
            var proof = try await proof(of: model, younger: Self.life)
            while let key = proof.keys.first {
                do { return try await send(ask, model, key, proof.salt, give) } catch let gone as Gone {
                    last = gone
                    retire(key, model.name)
                    proof.keys.removeFirst()
                }
            }
        }
        // The key that all machines share would still open, and it is never asked for.
        throw last?.isStale == true ? DoorProblem.notPrivate : .busy
    }

    private func send(_ ask: ModelAsk, _ model: Model, _ key: Data, _ salt: String, _ give: (ModelPiece) -> Void) async throws {
        let question = try Sealed.lock(Self.body(ask, model, salt: salt), to: key, model: model.name, isStream: true)
        let body = (["model": .string(model.name), "stream": true, "encrypted_request": .string(question.locked)] as JSON).data
        var request = URLRequest(url: line.base.appending(path: "v1/chat/completions"), timeoutInterval: 60)
        (request.httpMethod, request.httpBody) = ("POST", body)
        for (name, value) in [
            "Content-Type": "application/json", "Accept": "text/event-stream", "X-Signing-Algo": "ed25519", "X-Client-Pub-Key": question.replyKey, "X-Model-Pub-Key": key.hex,
            "X-Encryption-Version": "4", "X-Key-Mode": "ephemeral",
        ] { request.setValue(value, forHTTPHeaderField: name) }
        // One message can take several calls. The first one says so, for the count of messages.
        if ask.thinks, ask.messages.last?.role == .user { request.setValue("1", forHTTPHeaderField: "X-Message-Start") }

        var reader = AnswerReader(question)
        for try await bytes in try await open(request).pieces {
            let words = try reader.take(bytes)
            if !words.isEmpty { give(.text(words)) }
        }
        // A stream that is called off just ends.
        try Task.checkCancellation()
        for call in try reader.finish() { give(.call(call)) }
        if let id = reader.id, id.wholeMatch(of: /[A-Za-z0-9_\-]{4,120}/) != nil { Task { await checkReceipt(id, "\(model.name):\(Data(SHA256.hash(data: body)).hex):\(reader.hash)", key, model.name) } }
    }

    /// Everything that is asked, before it is locked.
    static func body(_ ask: ModelAsk, _ model: Model, salt: String) -> Data {
        // Some models want their rules in one piece, and in front.
        let rules = ask.messages.prefix { $0.role == .system }, rest = ask.messages.dropFirst(rules.count)
        let messages = (rules.isEmpty ? [] : [ModelMessage(role: .system, text: rules.map(\.text).joined(separator: "\n\n"))]) + rest
        var fields: [String: JSON] = [
            "model": .string(model.name), "stream": true, "messages": .array(messages.map(\.json)), "max_tokens": .number(String(most)), "temperature": .number("0.3"), "cache_salt": .string(salt),
        ]
        if !ask.tools.isEmpty { (fields["tools"], fields["tool_choice"]) = (.array(ask.tools.map(\.json)), "auto") }
        return JSON.object(fields.merging(ask.thinks ? model.calm : model.calmer) { $1 }).data
    }

    // MARK: The proof

    private func proof(of model: Model, younger age: Duration) async throws -> Proof {
        if let proof = proofs[model.name], !proof.keys.isEmpty, proof.made.duration(to: now()) < age { return proof }
        // Whoever comes while it is being made gets the same one.
        if let proving = proving[model.name] { return try await proving.value }
        let task = Task { try await prove(model.name) }
        proving[model.name] = task
        defer { proving[model.name] = nil }
        let proof = try await task.value
        proofs[model.name] = proof
        return proof
    }

    /// Every machine has to answer for a number this phone has just thought up, so an old proof can't be shown again.
    private func prove(_ model: String) async throws -> Proof {
        let nonce = Sealed.random(32)
        let said = try await get("v1/attestation/report", ["model": model, "provider": "near", "signing_algo": "ed25519", "key_mode": "ephemeral", "nonce": nonce.hex])
        let keys = try await judge(said["model_attestations"]?.list ?? [], model, nonce)
        guard !keys.isEmpty else { throw DoorProblem.notPrivate }
        return Proof(keys: keys.shuffled(), made: now())
    }

    private func retire(_ key: Data, _ model: String) { proofs[model]?.keys.removeAll { $0 == key } }

    // MARK: The receipt

    /// The model signs what it was sent and what it said. The lock has proven both by now, so nobody waits for this. A receipt that is wrong ends the
    /// proof it goes with, and the next question needs a new one.
    private func checkReceipt(_ id: String, _ text: String, _ key: Data, _ model: String) async {
        // It is written down a moment after the last word.
        for pause in [0.3, 1, 3] {
            try? await Task.sleep(for: .seconds(pause))
            guard let said = try? await get("v1/signature/\(id)", ["signing_algo": "ed25519"]), said["signature"] != nil else { continue }
            guard Self.isGood(said, for: text, by: key) else {
                receipts.bad += 1
                return retire(key, model)
            }
            return receipts.good += 1
        }
        receipts.missing += 1
    }

    static func isGood(_ receipt: JSON, for text: String, by key: Data) -> Bool {
        guard receipt["signature_kind"]?.text == "provider_tee", receipt["signing_algo"]?.text == "ed25519", receipt["signing_address"]?.text?.lowercased() == key.hex, receipt["text"]?.text == text,
              let signature = receipt["signature"]?.text.flatMap({ Data(hex: $0.hasPrefix("0x") ? String($0.dropFirst(2)) : $0) }) else { return false }
        return (try? Curve25519.Signing.PublicKey(rawRepresentation: key))?.isValidSignature(signature, for: Data(text.utf8)) ?? false
    }

    // MARK: Requests

    private func get(_ path: String, _ query: KeyValuePairs<String, String>) async throws -> JSON {
        var request = URLRequest(url: line.base.appending(path: path).appending(queryItems: query.map { URLQueryItem(name: $0.key, value: $0.value) }), timeoutInterval: 20)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let said = try? JSON(try await open(request).whole()) else { throw DoorProblem.busy }
        return said
    }

    private func open(_ request: URLRequest) async throws -> Wire.Answer {
        var request = request
        // A name that stands for another model would go to a machine that has proven nothing.
        request.setValue("true", forHTTPHeaderField: "x-no-aliasing")
        // The receipt is about the bytes as they are sent.
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        for attempt in 0..<3 {
            let answer = try await line.wire.open(try await line.admit(request))
            if answer.status == 200 { return answer }
            let said = try? JSON(try await answer.whole()), word = said?.at("error.code")?.text ?? said?["error"]?.text
            switch (answer.status, word) {
            // A request that was overtaken by too many others is refused like one of an unknown phone, so the same phone asks once more first.
            case (401, "device") where attempt < 2: if attempt == 1 { await line.forget() }
            case (409, _), (_, "ephemeral_replica_unavailable"): throw Gone(isStale: answer.status == 409)
            case (_, "limit"): throw DoorProblem.dailyLimit(until: said?["until"]?.text.flatMap(Date.init(iso:)) ?? Date().addingTimeInterval(86_400))
            default: throw DoorProblem.busy
            }
        }
        throw DoorProblem.busy
    }
}

extension NearDoor.Line {
    /// Through Ryme's server, which holds the key to NEAR and lets in real phones only.
    static func relay(_ server: URL, device: Device = .shared) -> Self {
        Self(base: server.appending(path: "relay"), admit: { try await device.signed($0) }, forget: { await device.forget() })
    }
}

extension DoorProblem {
    /// What went wrong, in the words the agent has for it.
    init(_ error: any Error) {
        self = switch error {
        case let problem as DoorProblem: problem
        case is HTTP.NoAnswer, is URLError: .offline
        // Cut off or stopped is no harm to anybody's secrets. Anything else about the lock is.
        case AnswerReader.Problem.cut, AnswerReader.Problem.stopped: .busy
        case is AnswerReader.Problem, is Sealed.Problem, is HardwareProof.Problem: .notPrivate
        default: .busy
        }
    }
}

private extension ModelMessage {
    /// As the model's side wants it written.
    var json: JSON {
        var fields: [String: JSON] = ["role": .string(role.rawValue), "content": .string(text)]
        if !calls.isEmpty {
            fields["tool_calls"] = .array(calls.map { ["id": .string($0.id), "type": "function", "function": ["name": .string($0.name), "arguments": .string($0.arguments)]] })
        }
        if let callID { fields["tool_call_id"] = .string(callID) }
        return .object(fields)
    }
}
