import CryptoKit
import Foundation

/// What opens one wallet's book of moves, and what proves who asks for it (docs/book-sync.md). All of it comes from the points key, so the seed phrase brings the
/// book back on any device. None of it can sign for the money. But the points key opens without a face, and whoever has it reads the book and writes into it, so a move from
/// there is shown and never trusted with an address.
struct BookKeys: Sendable {
    /// What the server files the book under: the public half of the key that signs for it, in hex. Its name and its proof in one.
    let id: String

    private let seal: SymmetricKey
    private let sign: Curve25519.Signing.PrivateKey
    /// The first byte of a sealed record. One of another form is left alone: a later version of the app may read it.
    private static let form: UInt8 = 1

    /// Never change the two labels: every book would be another one, and what is in it lost.
    init(_ key: PointsKey) throws {
        (seal, sign) = (key.book("ryme book 1"), try Curve25519.Signing.PrivateKey(rawRepresentation: key.book("ryme book sign 1").withUnsafeBytes { Data($0) }))
        id = sign.publicKey.rawRepresentation.hex
    }

    /// Ties a sealed record to the move it is about, so that none can stand in for another.
    private static func bound(to id: String) -> Data { Data("ryme book record 1\n\(id)".utf8) }

    /// Base64 of the form, a random nonce and the record sealed under it. Only a test ever brings a nonce.
    func seal(_ record: Data, of id: String, nonce: AES.GCM.Nonce = AES.GCM.Nonce()) throws -> String {
        let box = try AES.GCM.seal(record, using: seal, nonce: nonce, authenticating: Self.bound(to: id))
        return (Data([Self.form]) + box.nonce + box.ciphertext + box.tag).base64EncodedString()
    }

    /// Nil for anything this key did not seal for this move: another book's, another move's, or one that was changed on the way.
    func open(_ blob: String, of id: String) -> Data? {
        guard let all = Data(base64Encoded: blob), all.count >= 29, all.first == Self.form, let box = try? AES.GCM.SealedBox(combined: Data(all.dropFirst())) else { return nil }
        return try? AES.GCM.open(box, using: seal, authenticating: Self.bound(to: id))
    }

    /// Good for this path and this body. The body holds a code that works once.
    func sign(path: String, body: Data) throws -> String {
        try sign.signature(for: Data("Ryme book request\n\(path)\n\(Data(SHA256.hash(data: body)).hex)".utf8)).base64EncodedString()
    }
}
