import CryptoKit
import Foundation
@testable import Ryme

/// NEAR's side, written from its protocol and not from ours (docs.near.ai, "End-to-End Encrypted Chat Completions", and inference-proxy
/// docs/e2ee.md): machines with a key each, which open what they are sent, answer from a script, and sign a receipt over the bytes that went by.
final class PretendModel: @unchecked Sendable {
    /// What one question gets: the pieces of an answer as the model writes them, or a refusal.
    enum Turn {
        case says([JSON])
        case refuses(Int, JSON)
        /// Nobody answers.
        case silence
    }

    private let lock = NSLock()
    var keys = [Curve25519.Signing.PrivateKey(), Curve25519.Signing.PrivateKey()]
    private var turns: [Turn]
    /// What it was sent, in the order it came. `asked` is what was inside the lock.
    private(set) var requests: [URLRequest] = [], asked: [JSON] = []
    /// Changes the lines on their way out, and the receipt. The receipt signs what left the machine, so a change here is one made on the way.
    var bend: ([String]) -> [String] = { $0 }
    var bendReceipt: (JSON) -> JSON = { $0 }
    /// Leaves out what closes an answer.
    var cutsOff = false, hasReceipts = true
    var gate: Gate?
    private var receipts: [String: JSON] = [:]

    init(_ turns: Turn...) { self.turns = turns }
    init(_ refusals: JSON..., count status: Int) { turns = refusals.map { .refuses(status, $0) } }

    static func words(_ words: String...) -> [JSON] { words.map { ["choices": [["index": 0, "delta": ["content": .string($0)]]]] } }
    static func call(_ index: Int, _ parts: (id: String?, name: String?, arguments: String)...) -> [JSON] {
        parts.map { part in
            var row: [String: JSON] = ["index": .number(String(index))], function: [String: JSON] = ["arguments": .string(part.arguments)]
            if let id = part.id { (row["id"], row["type"]) = (.string(id), "function") }
            if let name = part.name { function["name"] = .string(name) }
            row["function"] = .object(function)
            return ["choices": [["index": 0, "delta": ["tool_calls": [.object(row)]]]]]
        }
    }

    func count(_ path: String) -> Int { lock.withLock { requests.filter { $0.url!.path().contains(path) }.count } }

    /// The keys, as a proof would name them. Judging real proofs is `SealedTests`' part.
    static let judge: NearDoor.Judge = { proofs, _, nonce in proofs.filter { $0["request_nonce"]?.text == nonce.hex }.compactMap { $0["signing_public_key"]?.text.flatMap { Data(hex: $0) } } }

    func door(judge: @escaping NearDoor.Judge = PretendModel.judge, now: @escaping @Sendable () -> ContinuousClock.Instant = { .now }) -> NearDoor {
        NearDoor(.init(base: URL(string: "https://model.example")!, admit: { $0 }, wire: wire), judge: judge, now: now)
    }

    var wire: Wire {
        Wire { [self] request in
            lock.withLock { requests.append(request) }
            let path = request.url!.path()
            if path.contains("attestation") {
                let nonce = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!.queryItems!.first { $0.name == "nonce" }!.value!
                return Self.answer(200, JSON.object(["model_attestations": .array(lock.withLock { keys }.map { ["signing_public_key": .string($0.publicKey.rawRepresentation.hex), "request_nonce": .string(nonce)] })]).data)
            }
            if path.contains("signature") {
                guard hasReceipts, let receipt = lock.withLock({ receipts[request.url!.lastPathComponent] }) else { return Self.answer(404, Data("{}".utf8)) }
                return Self.answer(200, bendReceipt(receipt).data)
            }
            let turn = lock.withLock { turns.isEmpty ? .says(Self.words("Hello.")) : turns.removeFirst() }
            switch turn {
            case .silence: throw HTTP.NoAnswer()
            case .refuses(let status, let body): return Self.answer(status, body.data)
            case .says(let pieces): return try say(pieces, to: request)
            }
        }
    }

    private static func answer(_ status: Int, _ body: Data) -> Wire.Answer {
        // In bites of an odd size, as a network hands them over.
        .init(status: status, headers: [:], pieces: AsyncThrowingStream { stream in
            for start in stride(from: 0, to: body.count, by: 317) { stream.yield(body[start..<min(body.count, start + 317)]) }
            stream.finish()
        })
    }

    private func say(_ pieces: [JSON], to request: URLRequest) throws -> Wire.Answer {
        func header(_ name: String) -> String { request.value(forHTTPHeaderField: name) ?? "" }
        guard let seed = lock.withLock({ keys.first { $0.publicKey.rawRepresentation.hex == header("X-Model-Pub-Key") } }) else {
            return Self.answer(409, (["error": ["code": "stale_model_key", "message": "gone"]] as JSON).data)
        }
        let outer = try JSON(request.httpBody!), model = outer["model"]!.text!
        // The strict envelope: three fields and no other.
        guard case .object(let fields) = outer, Set(fields.keys) == ["model", "stream", "encrypted_request"], header("X-Encryption-Version") == "4", header("X-Signing-Algo") == "ed25519", header("X-Key-Mode") == "ephemeral",
              let blob = Data(hex: outer["encrypted_request"]!.text!), let reply = Data(hex: header("X-Client-Pub-Key")), reply.count == 32 else { return Self.answer(400, Data("{}".utf8)) }

        // ephemeral public 32 | nonce 24 | box, over a frame: 4 | seconds 8 | nonce 16 | length 4 | body | zeros.
        let secret = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: Data(Data(SHA512.hash(data: seed.rawRepresentation)).prefix(32)))
            .sharedSecretFromKeyAgreement(with: .init(rawRepresentation: Data(blob.prefix(32)))).withUnsafeBytes { Data($0) }
        func key(_ salt: Data, _ info: Data) -> SymmetricKey { HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: salt, info: info, outputByteCount: 32) }
        /// Parts one after the other, with a zero between them.
        func label(_ head: String, _ parts: [Data]) -> Data { Data(head.utf8) + [2] + parts.enumerated().reduce(into: Data()) { all, part in all += (part.offset == 0 ? Data() : Data([0])) + part.element } }
        let path = Data("/v1/chat/completions".utf8), asking = label("nearai-e2ee-request-v4", [reply, path, Data(model.utf8), Data([1])])
        let frame = try XChaCha.open(Data(blob.dropFirst(56)), key: key(Data(), Data("ed25519_encryption".utf8)), nonce: Data(blob.dropFirst(32).prefix(24)), aad: asking)
        let length = frame[25..<29].reduce(0) { $0 << 8 | Int($1) }, nonce = Data(frame[9..<25]), inner = try JSON(Data(frame[29..<29 + length]))
        guard frame[0] == 4, frame.count.isMultiple(of: 256), frame[(29 + length)...].allSatisfy({ $0 == 0 }), inner["model"] == outer["model"], inner["stream"] == true else { return Self.answer(400, Data("{}".utf8)) }
        lock.withLock { asked.append(inner) }

        let salt = Sealed.random(16), id = "chatcmpl-" + Sealed.random(8).hex
        let lockKey = key(salt, label("nearai-e2ee-response-key-v4", [reply, nonce]))
        func sealed(_ body: JSON, _ kind: UInt8, _ sequence: Int) throws -> String {
            let text = body.data, number = withUnsafeBytes(of: UInt64(sequence).bigEndian) { Data($0) }
            var frame = withUnsafeBytes(of: UInt32(text.count).bigEndian) { Data($0) } + text
            frame += Data(count: Sealed.padded(frame.count, block: 64) - frame.count)
            let place = label("nearai-e2ee-response-v4", [reply, nonce, salt, path, Data([1]), Data([kind]), number + Data([kind == 2 ? 0 : 1])]), seal = Sealed.random(24)
            return (salt + seal + (try XChaCha.seal(frame, key: lockKey, nonce: seal, aad: place))).hex
        }
        func line(_ field: String, _ value: String) -> String { "data: " + JSON.object(["id": .string(id), "object": "chat.completion.chunk", "created": 1_797_700_000, "model": .string(model), field: .string(value)]).stableText + "\n\n" }
        var lines: [String] = []
        for (index, piece) in pieces.enumerated() { lines.append(line("encrypted_event", try sealed(piece.setting(["id"], to: .string(id)), 2, index))) }
        if !cutsOff { lines += [line("encrypted_end", try sealed(["chunk_count": .number(String(pieces.count))], 3, pieces.count)), "data: [DONE]\n\n"] }

        let body = Data(lines.joined().utf8), text = "\(model):\(Data(SHA256.hash(data: request.httpBody!)).hex):\(Data(SHA256.hash(data: body)).hex)"
        let receipt: JSON = [
            "text": .string(text), "signature": .string(try seed.signature(for: Data(text.utf8)).hex), "signing_address": .string(seed.publicKey.rawRepresentation.hex), "signing_algo": "ed25519", "signature_kind": "provider_tee",
        ]
        lock.withLock { receipts[id] = receipt }
        return Self.answer(200, Data(bend(lines).joined().utf8))
    }
}
