import CryptoKit
import Foundation
import WalletCore

/// The key that counts points. It comes from the same seed phrase as the wallet key by a one-way road of its own, so the same words give the
/// same points in any app that does this. It can't sign for the money. But the keys of the book of moves come from it (`BookKeys`), so whoever has
/// it reads every move of the wallet, and can write moves that never were on all of its devices. That is why nothing the book says ever chooses
/// where money goes.
struct PointsKey: Equatable, Sendable {
    /// Never change it: every wallet would get a new key, and the server takes only the first.
    private static let label = Data("ryme points 1".utf8)

    fileprivate let secret: Data

    init(_ wallet: HDWallet) {
        secret = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: wallet.seed), info: Self.label, outputByteCount: 32).withUnsafeBytes { Data($0) }
    }

    fileprivate init(secret: Data) { self.secret = secret }

    static func == (one: Self, other: Self) -> Bool { one.secret == other.secret }

    private var key: Curve25519.Signing.PrivateKey? { try? Curve25519.Signing.PrivateKey(rawRepresentation: secret) }

    /// What the server knows it by: its public half, in hex.
    var name: String { key?.publicKey.rawRepresentation.hex ?? "" }

    /// Good for this path and this body. The body holds a code that works once.
    func sign(path: String, body: Data) throws -> String {
        guard let key else { throw TransferProblem.notSigned }
        return try key.signature(for: Data("Ryme points request\n\(path)\n\(Data(SHA256.hash(data: body)).hex)".utf8)).base64EncodedString()
    }

    /// What the book of moves is sealed and signed with (`BookKeys`). The same on every device of the wallet, and nobody can read this key back out of it.
    func book(_ label: String) -> SymmetricKey {
        HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: secret), info: Data(label.utf8), outputByteCount: 32)
    }
}

/// What the phone keeps for points, made while the vault is open anyway: the points key, and the one thing the wallet key ever signs for them.
/// It opens without a face, because it can move nothing itself. See `PointsKey` for what it can do.
struct PointsPass: Equatable, Sendable {
    /// In the Keychain.
    static let item = "points"

    let wallet: String
    let key: PointsKey
    let link: String

    init(_ wallet: HDWallet) throws {
        let owner = try WalletKey(wallet)
        (self.wallet, key) = (owner.accountId, PointsKey(wallet))
        let signed = try owner.sign(Data(Self.linkText(wallet: self.wallet, key: key.name).utf8))
        guard let bytes = Base58.decodeNoCheck(string: String(signed.dropFirst("ed25519:".count))), bytes.count == 64 else { throw TransferProblem.notSigned }
        link = bytes.base64EncodedString()
    }

    /// "This points key speaks for this wallet." Everything this wallet key can move money with is JSON that starts with a brace, a hash of 32
    /// bytes, or something that ends in a hash. This starts with a word, is longer, and ends in words that are always the same, so it can't be
    /// taken for any of them, whatever the two names in the middle are. The server writes the same text (_shared/sign.ts).
    static func linkText(wallet: String, key: String) -> String {
        """
        Ryme points

        This key may count points for this wallet.
        Wallet: \(wallet)
        Points key: \(key)

        It only counts points. This text can't move any money.

        """
    }
}

extension PointsPass: Codable {
    private enum Field: CodingKey { case wallet, secret, link }

    init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: Field.self)
        wallet = try fields.decode(String.self, forKey: .wallet)
        key = PointsKey(secret: try fields.decode(Data.self, forKey: .secret))
        link = try fields.decode(String.self, forKey: .link)
    }

    func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: Field.self)
        try fields.encode(wallet, forKey: .wallet)
        try fields.encode(key.secret, forKey: .secret)
        try fields.encode(link, forKey: .link)
    }
}
