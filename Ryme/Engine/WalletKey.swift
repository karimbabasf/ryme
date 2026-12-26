import Foundation
import WalletCore

/// The one key that owns the money. It lives in memory only while something is being signed.
struct WalletKey {
    private let key: PrivateKey

    /// m/44'/397'/0', the path NEAR wallets use, so the seed phrase opens the same account elsewhere.
    init(_ wallet: HDWallet) throws(VaultError) {
        guard let key = wallet.getKeyForCoin(coin: .near) else { throw .damaged }
        self.key = key
    }

    /// The NEAR Intents account: the public key as 64 hex characters.
    var accountId: String { key.getPublicKeyEd25519().data.hex }

    var publicKeyText: String { Self.text(key.getPublicKeyEd25519().data) }

    func sign(_ message: Data) throws(TransferProblem) -> String {
        guard let signature = key.sign(digest: message, curve: .ed25519) else { throw .notSigned }
        return Self.text(signature)
    }

    /// The bytes to send and the hash the chain will know them by.
    func sign(_ transaction: NEARSigningInput) throws(TransferProblem) -> (bytes: Data, hash: String) {
        guard transaction.signerID == accountId else { throw .wrongSigner }
        var input = transaction
        input.privateKey = key.data
        let output: NEARSigningOutput = AnySigner.sign(input: input, coin: .near)
        guard output.error == .ok, output.hash.count == 32, !output.signedTransaction.isEmpty else { throw .notSigned }
        return (output.signedTransaction, Base58.encodeNoCheck(data: output.hash))
    }

    /// A key or a signature the way NEAR writes one.
    static func text(_ bytes: Data) -> String { "ed25519:" + Base58.encodeNoCheck(data: bytes) }
}
