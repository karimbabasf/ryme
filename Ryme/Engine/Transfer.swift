import CryptoKit
import Foundation
import WalletCore

/// The 32 bytes that let intents.near run a transfer once: magic, version, its salt, an end date, then randomness.
struct Nonce: Equatable, Sendable {
    private static let head = Data([0x56, 0x28, 0xF6, 0xC6, 0x00])

    let bytes: Data
    var text: String { bytes.base64EncodedString() }
    var salt: Data { bytes[5..<9] }
    var deadline: Date {
        let nanoseconds = bytes[9..<17].reversed().reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
        return Date(timeIntervalSince1970: Double(nanoseconds / 1_000_000) / 1000)
    }

    init(salt: Data, deadline: Date, random: Data) {
        precondition(salt.count == 4 && random.count == 15)
        let nanoseconds = UInt64(deadline.milliseconds) * 1_000_000
        bytes = Self.head + salt + withUnsafeBytes(of: nanoseconds.littleEndian) { Data($0) } + random
    }

    init?(_ text: String) {
        guard let bytes = Data(base64Encoded: text), bytes.count == 32, bytes.prefix(5) == Self.head else { return nil }
        self.bytes = bytes
    }

    static func fresh(salt: Data, deadline: Date) throws -> Nonce {
        var random = Data(count: 15)
        let status = random.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, $0.count, $0.baseAddress!) }
        guard status == errSecSuccess else { throw TransferProblem.randomness }
        return Nonce(salt: salt, deadline: deadline, random: random)
    }
}

enum TransferProblem: Error, Equatable {
    case randomness
    case notSigned
    case unreadable
    case wrongContract
    case wrongSigner
    case wrongNonce
    case deadline
    case notOneTransfer
    case wrongReceiver
    case wrongAsset
    case wrongAmount
    /// Something is in there that this app never writes.
    case stranger
}

/// The one thing this app ever signs for intents.near: one asset, one exact amount, to one receiver, for minutes.
struct Transfer: Equatable, Sendable {
    /// How long a signature may stay good. The transfer runs in seconds or not at all, and the shorter this is the
    /// sooner "it never left" can be proven.
    static let longestLife: TimeInterval = 180
    /// How long the nonce outlives the transfer. intents.near may forget a nonce once its own date has passed, and
    /// until then an unused nonce proves the transfer never ran.
    static let nonceLife: TimeInterval = 30 * 86_400

    let signer: String
    let receiver: String
    let asset: String
    let units: UInt128

    func payload(nonce: Nonce, deadline: Date) -> String {
        let body: JSON = [
            "signer_id": .string(signer),
            "verifying_contract": .string(Ledger.contract),
            "deadline": .string(deadline.iso),
            "nonce": .string(nonce.text),
            "intents": [["intent": "transfer", "receiver_id": .string(receiver), "tokens": [asset: .string(String(units))].json]],
        ]
        return body.stableText
    }

    /// Reads a payload back the way a stranger would and throws unless it says exactly this transfer. Nothing gets a
    /// signature without passing here.
    func check(_ payload: String, salt: Data, now: Date) throws(TransferProblem) {
        guard let body = try? JSON(Data(payload.utf8)), case .object(let fields) = body else { throw .unreadable }
        guard Set(fields.keys) == ["signer_id", "verifying_contract", "deadline", "nonce", "intents"] else { throw .stranger }
        guard body["verifying_contract"]?.text == Ledger.contract else { throw .wrongContract }
        guard body["signer_id"]?.text == signer else { throw .wrongSigner }
        guard let deadline = body["deadline"]?.text.flatMap(Date.init(iso:)), deadline > now,
              deadline.timeIntervalSince(now) <= Self.longestLife else { throw .deadline }
        guard let nonce = body["nonce"]?.text.flatMap(Nonce.init), nonce.salt == salt, nonce.deadline >= deadline else { throw .wrongNonce }
        guard let intents = body["intents"]?.list, intents.count == 1, intents[0]["intent"] == "transfer" else { throw .notOneTransfer }
        guard case .object(let intent) = intents[0], Set(intent.keys) == ["intent", "receiver_id", "tokens"] else { throw .stranger }
        guard intent["receiver_id"]?.text == receiver else { throw .wrongReceiver }
        guard case .object(let tokens)? = intent["tokens"], Array(tokens.keys) == [asset] else { throw .wrongAsset }
        guard units > 0, tokens[asset] == .string(String(units)) else { throw .wrongAmount }
    }

    /// Writes the payload, checks it, and signs those same bytes.
    func signed(by key: WalletKey, salt: Data, now: Date) throws -> SignedTransfer {
        guard key.accountId == signer else { throw TransferProblem.wrongSigner }
        let deadline = Date(timeIntervalSince1970: (now.timeIntervalSince1970 + Self.longestLife).rounded(.down))
        let nonce = try Nonce.fresh(salt: salt, deadline: deadline.addingTimeInterval(Self.nonceLife))
        let payload = payload(nonce: nonce, deadline: deadline)
        try check(payload, salt: salt, now: now)
        return SignedTransfer(
            receiver: receiver, payload: payload, publicKey: key.publicKeyText, signature: try key.sign(Data(payload.utf8)), nonce: nonce, deadline: deadline
        )
    }
}

struct SignedTransfer: Equatable, Sendable {
    let receiver: String
    let payload: String
    let publicKey: String
    let signature: String
    let nonce: Nonce
    let deadline: Date

    /// The name intents.near will know it by, whether or not anybody answers.
    var hash: String { Self.hash(of: payload) }

    static func hash(of payload: String) -> String {
        Base58.encodeNoCheck(data: Data(SHA256.hash(data: Data(payload.utf8))))
    }

    var body: JSON {
        ["standard": "raw_ed25519", "payload": .string(payload), "public_key": .string(publicKey), "signature": .string(signature)]
    }
}

extension [String: JSON] {
    var json: JSON { .object(self) }
}

extension Date {
    var milliseconds: Int64 { Int64((timeIntervalSince1970 * 1000).rounded()) }

    /// "2026-12-19T07:40:15.017Z", the way JavaScript writes it, so 1Click echoes it back unchanged.
    var iso: String {
        let seconds = Date(timeIntervalSince1970: Double(milliseconds / 1000)).ISO8601Format()
        return seconds.dropLast() + String(format: ".%03dZ", milliseconds % 1000)
    }

    init?(iso: String) {
        guard let date = (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(iso, strategy: .iso8601)) else { return nil }
        self = date
    }
}
