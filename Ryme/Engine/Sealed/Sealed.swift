import CryptoKit
import Foundation

/// NEAR AI's end-to-end encryption, version 4, with its Ed25519 suite. The whole question is locked on this phone to the
/// key of the model's sealed hardware, and the whole answer comes back locked to this one question. Whoever carries them
/// sees sizes and times. Held to NEAR's own test vectors, the ones its four SDKs share.
enum Sealed {
    enum Problem: Error, Equatable {
        case badKey
        /// It does not open with this question's key, or is not in the form or the order it has to be.
        case broken
    }

    static let path = "/v1/chat/completions"
    private static let suite: UInt8 = 2

    enum Kind: UInt8 { case whole = 1, event = 2, end = 3, abort = 4 }

    // MARK: The question

    /// A question on its way, with what it takes to open the answer. The secrets live as long as this does.
    struct Question: Sendable {
        /// In hex, for the body.
        let locked: String
        /// This question's own public key, in hex, for the header.
        let replyKey: String
        let secret: Data, nonce: Data, reply: Data
        let isStream: Bool
    }

    /// Locks `body` to the model's key. A new pair of keys and a new nonce every time.
    static func lock(_ body: Data, to modelKey: Data, model: String, isStream: Bool, now: Date = Date()) throws -> Question {
        let reply = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation
        return try lock(body, to: modelKey, model: model, isStream: isStream, now: now, reply: reply, pair: Curve25519.KeyAgreement.PrivateKey(), nonce: random(16), seal: random(24))
    }

    /// With every random part given, for the test vectors.
    static func lock(
        _ body: Data, to modelKey: Data, model: String, isStream: Bool, now: Date, reply: Data, pair: Curve25519.KeyAgreement.PrivateKey, nonce: Data, seal: Data
    ) throws -> Question {
        guard body.count < 4_000_000 else { throw Problem.broken }
        var frame = Data([4]) + bigEndian(UInt64(now.timeIntervalSince1970)) + nonce + bigEndian(UInt32(body.count)) + body
        frame += Data(count: padded(frame.count, block: 256) - frame.count)
        let secret = try secret(pair, modelKey), key = derive(secret, salt: Data(), info: Data("ed25519_encryption".utf8))
        let box = try XChaCha.seal(frame, key: key, nonce: seal, aad: requestLabel(reply, model: model, isStream: isStream))
        return Question(locked: (pair.publicKey.rawRepresentation + seal + box).hex, replyKey: reply.hex, secret: secret, nonce: nonce, reply: reply, isStream: isStream)
    }

    static func requestLabel(_ reply: Data, model: String, isStream: Bool) -> Data {
        Data("nearai-e2ee-request-v4".utf8) + [suite] + reply + [0] + Data(path.utf8) + [0] + Data(model.utf8) + [0, isStream ? 1 : 0]
    }

    // MARK: The answer

    /// Opens the pieces of one answer, in order, each once. The salt of the first one holds for all of them.
    struct Opener {
        private let question: Question
        private var salt: Data?, key: SymmetricKey?
        private(set) var count: UInt64 = 0

        init(_ question: Question) { self.question = question }

        /// The JSON inside. Anything out of its place does not open.
        mutating func open(_ hex: String, _ kind: Kind) throws -> Data {
            guard hex.utf8.count.isMultiple(of: 2), hex.utf8.count >= 2 * (16 + 24 + 4 + 16), let blob = Data(hex: hex) else { throw Problem.broken }
            let salt = Data(blob.prefix(16)), seal = Data(blob.dropFirst(16).prefix(24)), box = Data(blob.dropFirst(40))
            if let first = self.salt { guard first == salt else { throw Problem.broken } } else {
                self.salt = salt
                key = Sealed.derive(question.secret, salt: salt, info: Data("nearai-e2ee-response-key-v4".utf8) + [Sealed.suite] + question.reply + [0] + question.nonce)
            }
            let label = Sealed.responseLabel(question, salt: salt, kind, count)
            let frame = try XChaCha.open(box, key: key!, nonce: seal, aad: label)
            guard frame.count >= 4 else { throw Problem.broken }
            let length = frame.prefix(4).reduce(0) { $0 << 8 | Int($1) }, end = 4 + length
            guard length > 0, end <= frame.count, frame.count == Sealed.padded(end, block: 64), frame.dropFirst(end).allSatisfy({ $0 == 0 }) else { throw Problem.broken }
            if kind == .event { count += 1 }
            return Data(frame.dropFirst(4).prefix(length))
        }
    }

    fileprivate static func responseLabel(_ question: Question, salt: Data, _ kind: Kind, _ sequence: UInt64) -> Data {
        var label = Data("nearai-e2ee-response-v4".utf8) + [suite] + question.reply + [0] + question.nonce + [0] + salt + [0]
        label += Data(path.utf8) + [0, question.isStream ? 1 : 0, 0, kind.rawValue, 0]
        return label + bigEndian(sequence) + [kind == .event ? 0 : 1]
    }

    // MARK: Pieces

    /// Padmé: the size says little more than how long it roughly is.
    static func padded(_ length: Int, block: Int) -> Int {
        var padme = length
        if length > 1 {
            let e = Int.bitWidth - 1 - length.leadingZeroBitCount, s = Int.bitWidth - e.leadingZeroBitCount, z = e - s
            if z > 0 { padme = ((length + (1 << z) - 1) >> z) << z }
        }
        return (max(padme, block) + block - 1) / block * block
    }

    static func secret(_ pair: Curve25519.KeyAgreement.PrivateKey, _ modelKey: Data) throws -> Data {
        guard let other = try? Curve25519.KeyAgreement.PublicKey(rawRepresentation: Montgomery.form(of: modelKey)), let shared = try? pair.sharedSecretFromKeyAgreement(with: other) else { throw Problem.badKey }
        let secret = shared.withUnsafeBytes { Data($0) }
        // A key that makes the same secret with everybody is no key.
        guard secret.contains(where: { $0 != 0 }) else { throw Problem.badKey }
        return secret
    }

    static func derive(_ secret: Data, salt: Data, info: Data) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), salt: salt, info: info, outputByteCount: 32)
    }

    static func random(_ count: Int) -> Data { SymmetricKey(size: .init(bitCount: count * 8)).withUnsafeBytes { Data($0) } }
    private static func bigEndian<T: FixedWidthInteger>(_ value: T) -> Data { withUnsafeBytes(of: value.bigEndian) { Data($0) } }
}

/// ChaCha20-Poly1305 with the longer nonce. CryptoKit has the short one, and a first round of ChaCha makes one out of the
/// other (draft-irtf-cfrg-xchacha-03, with its test vectors).
enum XChaCha {
    static func seal(_ text: Data, key: SymmetricKey, nonce: Data, aad: Data) throws -> Data {
        let box = try ChaChaPoly.seal(text, using: subkey(key, nonce), nonce: short(nonce), authenticating: aad)
        return box.ciphertext + box.tag
    }

    static func open(_ box: Data, key: SymmetricKey, nonce: Data, aad: Data) throws -> Data {
        guard box.count >= 16, let sealed = try? ChaChaPoly.SealedBox(nonce: short(nonce), ciphertext: box.dropLast(16), tag: box.suffix(16)),
              let text = try? ChaChaPoly.open(sealed, using: subkey(key, nonce), authenticating: aad) else { throw Sealed.Problem.broken }
        return text
    }

    private static func short(_ nonce: Data) throws -> ChaChaPoly.Nonce { try ChaChaPoly.Nonce(data: Data(count: 4) + nonce.suffix(8)) }

    /// HChaCha20.
    static func subkey(_ key: SymmetricKey, _ nonce: Data) -> SymmetricKey {
        precondition(nonce.count >= 16)
        func words(_ data: Data) -> [UInt32] { let bytes = Array(data); return stride(from: 0, to: bytes.count, by: 4).map { i in (0..<4).reduce(0) { $0 | UInt32(bytes[i + $1]) << (8 * UInt32($1)) } } }
        var s: [UInt32] = [0x6170_7865, 0x3320_646E, 0x7962_2D32, 0x6B20_6574] + words(key.withUnsafeBytes { Data($0) }) + words(Data(nonce.prefix(16)))
        func turn(_ value: UInt32, _ by: UInt32) -> UInt32 { value << by | value >> (32 - by) }
        func quarter(_ a: Int, _ b: Int, _ c: Int, _ d: Int) {
            s[a] &+= s[b]; s[d] = turn(s[d] ^ s[a], 16)
            s[c] &+= s[d]; s[b] = turn(s[b] ^ s[c], 12)
            s[a] &+= s[b]; s[d] = turn(s[d] ^ s[a], 8)
            s[c] &+= s[d]; s[b] = turn(s[b] ^ s[c], 7)
        }
        for _ in 0..<10 {
            quarter(0, 4, 8, 12); quarter(1, 5, 9, 13); quarter(2, 6, 10, 14); quarter(3, 7, 11, 15)
            quarter(0, 5, 10, 15); quarter(1, 6, 11, 12); quarter(2, 7, 8, 13); quarter(3, 4, 9, 14)
        }
        return SymmetricKey(data: (s[0..<4] + s[12..<16]).reduce(into: Data()) { data, word in withUnsafeBytes(of: word.littleEndian) { data.append(contentsOf: $0) } })
    }
}

/// The model signs with an Ed25519 key and agrees on secrets with the same one in its other form. CryptoKit knows both
/// forms and not the way between them: u = (1 + y) / (1 - y), modulo 2^255 - 19. Public keys only, so its timing tells nothing.
enum Montgomery {
    static func form(of edwards: Data) throws -> Data {
        guard edwards.count == 32 else { throw Sealed.Problem.badKey }
        var y = read(edwards)
        y[3] &= 0x7FFF_FFFF_FFFF_FFFF
        let one: [UInt64] = [1, 0, 0, 0], below = reduced(subtract(one, y))
        guard below != [0, 0, 0, 0] else { throw Sealed.Problem.badKey }
        // 1 / x is x to the power of p - 2.
        var inverse = one, exponent = prime
        exponent[0] -= 2
        for bit in (0..<255).reversed() {
            inverse = times(inverse, inverse)
            if exponent[bit / 64] >> UInt64(bit % 64) & 1 == 1 { inverse = times(inverse, below) }
        }
        return reduced(times(reduced(add(one, y)), inverse)).reduce(into: Data()) { data, limb in withUnsafeBytes(of: limb.littleEndian) { data.append(contentsOf: $0) } }
    }

    private static let prime: [UInt64] = [0xFFFF_FFFF_FFFF_FFED, .max, .max, 0x7FFF_FFFF_FFFF_FFFF]

    private static func read(_ data: Data) -> [UInt64] { let bytes = Array(data); return (0..<4).map { limb in (0..<8).reduce(0) { $0 | UInt64(bytes[limb * 8 + $1]) << UInt64(8 * $1) } } }

    private static func add(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] { fold((0..<4).map { UInt128(a[$0]) + UInt128(b[$0]) }) }

    /// a - b, by way of a + 2p - b, which never goes below zero for a and b under 2^255.
    private static func subtract(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
        var out = [UInt64](repeating: 0, count: 4), borrow: UInt64 = 0
        let double: [UInt64] = [0xFFFF_FFFF_FFFF_FFDA, .max, .max, .max]
        for index in 0..<4 {
            let (first, low) = double[index].subtractingReportingOverflow(b[index]), (second, lower) = first.subtractingReportingOverflow(borrow)
            (out[index], borrow) = (second, low || lower ? 1 : 0)
        }
        return add(out, a)
    }

    private static func times(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
        var wide = [UInt64](repeating: 0, count: 8)
        for i in 0..<4 {
            var carry: UInt128 = 0
            for j in 0..<4 {
                let sum = UInt128(a[i]) * UInt128(b[j]) + UInt128(wide[i + j]) + carry
                wide[i + j] = UInt64(truncatingIfNeeded: sum)
                carry = sum >> 64
            }
            wide[i + 4] = UInt64(carry)
        }
        // 2^256 is 38 here.
        return fold((0..<4).map { UInt128(wide[$0]) + UInt128(wide[$0 + 4]) * 38 })
    }

    /// Carries, and brings what goes past 2^256 back in.
    private static func fold(_ columns: [UInt128]) -> [UInt64] {
        var out = [UInt64](repeating: 0, count: 4), carry: UInt128 = 0
        for index in 0..<4 {
            let sum = columns[index] + carry
            out[index] = UInt64(truncatingIfNeeded: sum)
            carry = sum >> 64
        }
        while carry > 0 {
            var more = carry * 38
            carry = 0
            for index in 0..<4 {
                let sum = UInt128(out[index]) + more
                out[index] = UInt64(truncatingIfNeeded: sum)
                more = sum >> 64
            }
            carry = more
        }
        return out
    }

    private static func reduced(_ value: [UInt64]) -> [UInt64] {
        var value = value
        while !value.reversed().lexicographicallyPrecedes(prime.reversed()) {
            var borrow: UInt64 = 0
            for index in 0..<4 {
                let (first, low) = value[index].subtractingReportingOverflow(prime[index]), (second, lower) = first.subtractingReportingOverflow(borrow)
                (value[index], borrow) = (second, low || lower ? 1 : 0)
            }
        }
        return value
    }
}
