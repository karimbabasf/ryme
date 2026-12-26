import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

struct KeyTests {
    /// The 24 English vectors BIP39 points to (trezor/python-mnemonic), passphrase TREZOR.
    @Test func bip39Vectors() throws {
        struct Vector: Decodable { let entropy, words, seed: String }
        let vectors = try JSONDecoder().decode([Vector].self, from: fixture("bip39-vectors"))
        #expect(vectors.count == 24)
        for vector in vectors {
            let entropy = try #require(Data(hex: vector.entropy))
            let made = try #require(HDWallet(entropy: entropy, passphrase: "TREZOR"))
            #expect(made.mnemonic == vector.words)
            let read = try #require(HDWallet(mnemonic: vector.words, passphrase: "TREZOR"))
            #expect(read.entropy == entropy)
            #expect(read.seed.hex == vector.seed)
        }
    }

    /// near-seed-phrase's own test: other NEAR wallets open the same account from these words.
    @Test func theSameWordsOpenTheSameAccountInOtherWallets() throws {
        let key = try WalletKey(#require(HDWallet(mnemonic: phrase, passphrase: "")))
        #expect(key.publicKeyText == "ed25519:r4yuiZE45mzeZAENDEF2pWeFBJkW8mQYGx3rU46zCqh")
        #expect(key.accountId == Base58.decodeNoCheck(string: "r4yuiZE45mzeZAENDEF2pWeFBJkW8mQYGx3rU46zCqh")?.hex)
    }

    @Test func aTransactionWrittenForAnotherAccountIsNotSigned() throws {
        let waiting = NearDeposit.Waiting(plain: 1, wrapped: 0, needsRegistration: false), block = Data(repeating: 7, count: 32)
        let stranger = try WalletKey.random().accountId
        #expect(throws: TransferProblem.wrongSigner) { try WalletKey.sample.sign(NearDeposit.transaction(waiting, account: stranger, nonce: 1, blockHash: block)) }
        // A block hash of the wrong length is wallet-core's own refusal.
        #expect(throws: TransferProblem.notSigned) {
            try WalletKey.sample.sign(NearDeposit.transaction(waiting, account: WalletKey.sample.accountId, nonce: 1, blockHash: block.dropLast()))
        }
    }

    /// Apple's own Ed25519 agrees with what wallet-core signs.
    @Test func aSignatureVerifiesUnderTheAccountsOwnKey() throws {
        let key = WalletKey.sample, message = Data("{\"intents\":[]}".utf8)
        let signature = try #require(Base58.decodeNoCheck(string: String(try key.sign(message).dropFirst(8))))
        let account = try Curve25519.Signing.PublicKey(rawRepresentation: #require(Data(hex: key.accountId)))
        #expect(account.isValidSignature(signature, for: message))
        #expect(!account.isValidSignature(signature, for: message + [0]))
    }
}
