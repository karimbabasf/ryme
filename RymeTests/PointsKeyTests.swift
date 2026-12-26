import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

@Suite struct PointsKeyTests {
    private let words = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
    private let wallet = HDWallet(mnemonic: phrase, passphrase: "")!

    /// The server's own test makes the same key with other libraries (server/tests/unit/sign.test.ts), and so will the Telegram app.
    @Test func theSameWordsGiveTheSameKeyEverywhere() throws {
        #expect(PointsKey(try #require(HDWallet(mnemonic: words, passphrase: ""))).name == "6ad5627ab0a02d86c267afda9e183cb96022c63e8d69147fa08aa98041571d60")
        #expect(PointsKey(wallet) == PointsKey(wallet))
        #expect(PointsKey(wallet).name != PointsKey(HDWallet(mnemonic: words, passphrase: "")!).name)
    }

    /// ATTACK: a points key signing a transfer. intents.near takes a transfer only from the key the account is named after.
    @Test func aPointsKeyCannotSignForTheMoney() throws {
        let pass = try PointsPass(wallet), owner = try WalletKey(wallet), salt = Data([1, 2, 3, 4]), now = Date()
        #expect(pass.key.name != owner.accountId)
        let transfer = Transfer(signer: owner.accountId, receiver: String(repeating: "ab", count: 32), asset: "nep141:wrap.near", units: 5)
        let payload = transfer.payload(nonce: try .fresh(salt: salt, deadline: now + 60), deadline: now + 60)
        // The nearest it gets: a transfer as the body of a request. The signature covers other words, so it is worth nothing for the payload.
        let signature = try #require(Data(base64Encoded: try pass.key.sign(path: "/points/claim", body: Data(payload.utf8))))
        for name in [pass.key.name, owner.accountId] {
            let key = try Curve25519.Signing.PublicKey(rawRepresentation: try #require(Data(hex: name)))
            #expect(!key.isValidSignature(signature, for: Data(payload.utf8)))
            #expect(!key.isValidSignature(signature, for: Data(SHA256.hash(data: Data(payload.utf8)))))
        }
        // And what it signs is no payload at all.
        #expect(throws: TransferProblem.unreadable) { try transfer.check("Ryme points request\n/points/claim\n" + Data(SHA256.hash(data: Data(payload.utf8))).hex, salt: salt, now: now) }
    }

    /// The wallet key signs the link, so the link must be useless everywhere its signature would move money.
    @Test func theLinkCannotBeTakenForATransfer() throws {
        let pass = try PointsPass(wallet), owner = try WalletKey(wallet), text = PointsPass.linkText(wallet: pass.wallet, key: pass.key.name), bytes = Data(text.utf8)
        let signer = try Curve25519.Signing.PublicKey(rawRepresentation: try #require(Data(hex: owner.accountId)))
        #expect(signer.isValidSignature(try #require(Data(base64Encoded: pass.link)), for: bytes))
        // raw_ed25519, the form this wallet's own transfers take: JSON and nothing else.
        #expect(throws: JSON.Malformed.self) { try JSON(bytes) }
        let transfer = Transfer(signer: owner.accountId, receiver: String(repeating: "ab", count: 32), asset: "nep141:wrap.near", units: 5)
        #expect(throws: TransferProblem.unreadable) { try transfer.check(text, salt: Data(count: 4), now: .now) }
        // NEP-413, SEP-53, TON Connect, a NEAR transaction and a delegated one: a SHA-256, 32 bytes.
        #expect(bytes.count > 32)
        // WebAuthn: its last 32 bytes are the hash of something the attacker writes. Ours are the same words every time.
        #expect(bytes.suffix(32) == Data("This text can't move any money.\n".utf8))
        // Whatever the names in the middle are, also ones nobody should ever put there.
        for odd in ["{\"signer_id\":\"x\"}", "", "\n\n", String(repeating: "}", count: 500)] {
            let bent = Data(PointsPass.linkText(wallet: odd, key: odd).utf8)
            #expect(throws: JSON.Malformed.self) { try JSON(bent) }
            #expect(bent.suffix(32) == bytes.suffix(32) && bent.starts(with: Data("Ryme points".utf8)))
        }
    }
}

@Suite struct PointsPassTests {
    private let store = MemoryStore(), suite = freshSuite()
    private var vault: Vault { Vault(store: store, suite: suite) }

    @Test func itIsThereAfterMakingAWalletAndNeedsNoFace() async throws {
        let vault = vault, account = try await vault.create(password: password)
        store.faceAnswer = .faceUnavailable
        let pass = try #require(await vault.points())
        #expect(pass.wallet == account.id)
    }

    @Test func aWalletFromBeforePointsGetsOneWhenItOpens() async throws {
        let vault = vault
        _ = try await vault.restore(phrase: phrase, password: password)
        let first = try #require(await vault.points())
        store.items[PointsPass.item] = nil
        #expect(await vault.points() == nil)
        _ = try await vault.adopt(.password(password))
        #expect(await vault.points() == first)
    }

    @Test func aNewPasswordKeepsItAndLoggingOutTakesItAlong() async throws {
        let vault = vault
        _ = try await vault.restore(phrase: phrase, password: password)
        try await vault.setPassword("another good horse", proof: .words(phrase))
        #expect(await vault.points() != nil)
        // Also in a Keychain that won't list what it holds.
        store.cannotList = true
        try await vault.erase(.password("another good horse"))
        #expect(store.items[PointsPass.item] == nil)
        #expect(await vault.points() == nil)
    }

    @Test func oneOfAnotherWalletIsNobodys() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        store.items[PointsPass.item]!.secret = try JSONEncoder().encode(PointsPass(HDWallet(mnemonic: phrase, passphrase: "")!))
        #expect(await vault.points() == nil)
        let account = try await vault.adopt(.password(password))
        #expect(await vault.points()?.wallet == account.id)
    }

    @Test func aKeychainThatWontKeepItDoesNotStopTheWallet() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        store.items[PointsPass.item] = nil
        store.failWrite = 0
        _ = try await vault.adopt(.face(reason: ""))
        #expect(await vault.points() == nil)
    }
}
