import Foundation
import Testing
import WalletCore
@testable import Ryme

struct VaultTests {
    let store = MemoryStore()
    let suite = freshSuite()
    var vault: Vault { Vault(store: store, suite: suite) }
    let face = Vault.Unlock.face(reason: "Test")

    private func account(_ vault: Vault, _ unlock: Vault.Unlock) async throws -> String {
        try await vault.withKey(unlock) { $0.accountId }
    }

    private let proof = Vault.Proof.face(reason: "test")

    @Test func aNewWalletOpensWithTheFaceOrThePassword() async throws {
        let vault = vault
        #expect(try await vault.state() == .empty)
        let made = try await vault.create(password: password)
        #expect(made.usesFace)
        #expect(made.id.count == 64)
        #expect(try await vault.state() == .ready(made))
        #expect(try await account(vault, face) == made.id)
        #expect(try await account(vault, .password(password)) == made.id)
    }

    @Test func aWrongPasswordOpensNothing() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        for wrong in ["wrong horse", "", "Correct horse", "correct horse "] {
            await #expect(throws: VaultError.wrongPassword) { try await account(vault, .password(wrong)) }
            await #expect(throws: VaultError.wrongPassword) { try await vault.opens(wrong) }
            await #expect(throws: VaultError.wrongPassword) { try await vault.enrolFace(password: wrong) }
            // Four misses. One more and it makes them wait, so a good one in between.
            _ = try await account(vault, face)
        }
    }

    /// The simulator's Keychain gives an applicationPassword item to any password. The seal under it must still hold.
    @Test func aWrongPasswordFailsEvenWhenTheKeychainDoesNotCheckIt() async throws {
        final class Careless: SecretStore, @unchecked Sendable {
            let inner = MemoryStore()
            var canUseFace: Bool { false }
            func add(_ secret: Data, _ name: String, lock: SecretLock) throws(VaultError) { try inner.add(secret, name, lock: .open) }
            func replace(_ name: String, with secret: Data) throws(VaultError) { try inner.replace(name, with: secret) }
            func read(_ name: String, lock: SecretLock) throws(VaultError) -> Data { try inner.read(name, lock: .open) }
            func remove(_ name: String) throws(VaultError) { try inner.remove(name) }
            func names() throws(VaultError) -> Set<String> { try inner.names() }
        }
        let vault = Vault(store: Careless(), suite: suite)
        let made = try await vault.create(password: password)
        await #expect(throws: VaultError.wrongPassword) { try await account(vault, .password("wrong horse")) }
        #expect(try await account(vault, .password(password)) == made.id)
    }

    @Test func noCopyHoldsTheSecretInTheClearUnlessAFaceLocksIt() async throws {
        let vault = vault
        _ = try await vault.restore(phrase: phrase, password: password)
        let entropy = try #require(HDWallet(mnemonic: phrase, passphrase: "")).entropy
        for item in store.items.values {
            switch item.lock {
            case .face: #expect(item.secret == entropy)
            default:
                #expect(item.secret.range(of: entropy) == nil)
                #expect(!String(decoding: item.secret, as: UTF8.self).contains("shoot"))
            }
        }
    }

    @Test func restoringGivesTheSameAccountAndTheFaceShowsTheWords() async throws {
        let vault = vault
        let restored = try await vault.restore(phrase: "  Shoot ISLAND position soft burden budget\ntooth cruel issue economy destroy above ", password: password)
        #expect(restored.id == WalletKey.sample.accountId)
        #expect(try await vault.words(face) == phrase.split(separator: " ").map(String.init))
        store.faceAnswer = .cancelled
        await #expect(throws: VaultError.cancelled) { try await vault.words(face) }
        await #expect(throws: VaultError.words(.checksum)) {
            try await Vault(store: MemoryStore(), suite: freshSuite()).restore(phrase: String(repeating: "abandon ", count: 12), password: password)
        }
    }

    /// A copy that opens with the right password or face, and holds somebody else's words.
    @Test func aSecretThatIsNotThisWalletsIsRefused() async throws {
        let vault = vault, other = MemoryStore()
        _ = try await vault.create(password: password)
        _ = try await Vault(store: other, suite: freshSuite()).create(password: password)
        for kind in ["face-", "password-"] {
            let mine = try #require(store.items.keys.first { $0.hasPrefix(kind) }), theirs = try #require(other.items.first { $0.key.hasPrefix(kind) })
            store.items[mine]?.secret = theirs.value.secret
        }
        await #expect(throws: VaultError.damaged) { try await account(vault, face) }
        await #expect(throws: VaultError.damaged) { try await account(vault, .password(password)) }
    }

    @Test func aWalletIsNeverWrittenOver() async throws {
        let vault = vault
        let first = try await vault.create(password: password)
        await #expect(throws: VaultError.walletExists) { try await vault.create(password: password) }
        await #expect(throws: VaultError.walletExists) { try await vault.restore(phrase: phrase, password: password) }
        #expect(try await account(vault, .password(password)) == first.id)
    }

    @Test func aShortPasswordIsRefusedBeforeAnythingIsStored() async throws {
        let vault = vault
        await #expect(throws: VaultError.passwordTooShort) { try await vault.create(password: "ninechars") }
        #expect(store.items.isEmpty)
        let made = try await vault.create(password: "four odd words")
        await #expect(throws: VaultError.passwordTooShort) { try await vault.setPassword("short", proof: proof) }
        #expect(try await account(vault, .password("four odd words")) == made.id)
    }

    @Test func changingThePasswordRetiresTheOldOne() async throws {
        let vault = vault
        let made = try await vault.create(password: password)
        try await vault.setPassword("a new password", proof: proof)
        await #expect(throws: VaultError.wrongPassword) { try await account(vault, .password(password)) }
        #expect(try await account(vault, .password("a new password")) == made.id)
        #expect(try await account(vault, face) == made.id)
        #expect(store.locked == 3)
    }

    @Test func faceIDSetsANewPasswordWhenTheOldOneIsForgotten() async throws {
        let vault = vault
        let made = try await vault.create(password: password)
        try await vault.setPassword("a new password", proof: proof)
        #expect(try await account(vault, .password("a new password")) == made.id)
        store.faceAnswer = .cancelled
        await #expect(throws: VaultError.cancelled) { try await vault.setPassword("another password", proof: proof) }
        #expect(try await account(vault, .password("a new password")) == made.id)
    }

    /// The words do what the face does, also after too many wrong passwords. Another wallet's words do nothing.
    @Test func theWordsSetANewPassword() async throws {
        let vault = vault
        let made = try await vault.restore(phrase: phrase, password: password)
        for _ in 0..<5 { _ = try? await vault.opens("wrong horse") }
        let other = HDWallet(strength: 128, passphrase: "")!.mnemonic
        for (words, problem) in [(other, WordsProblem.otherWallet), ("shoot island", .count), (phrase.replacing("shoot", with: "shooot"), .unknown("shooot"))] {
            await #expect(throws: VaultError.words(problem)) { try await vault.setPassword("a new password", proof: .words(words)) }
        }
        await #expect(throws: VaultError.self) { try await vault.opens("a new password") }
        try await vault.setPassword("a new password", proof: .words(phrase.uppercased()))
        #expect(try await account(vault, .password("a new password")) == made.id)
        #expect(try await account(vault, face) == made.id)
        #expect(store.locked == 3)
    }

    /// The new copy counts from the moment the record points at it. A clean-up that fails after that is not "nothing changed".
    @Test func aFailedCleanUpIsNotAFailedChange() async throws {
        let vault = vault
        let made = try await vault.create(password: password)
        store.cannotList = true
        try await vault.setPassword("a new password", proof: proof)
        #expect(try await account(vault, .password("a new password")) == made.id)
        await #expect(throws: VaultError.wrongPassword) { try await account(vault, .password(password)) }
        store.cannotList = false
        try await vault.setPassword("one more password", proof: proof)
        #expect(store.locked == 3)
    }

    /// Or whoever knows the password could read the words, and with them set a password of their own.
    @Test func thePasswordAloneNeverShowsTheWords() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        // Whatever the phone says about faces right now: they can be made to fail.
        for (canUse, shown) in [(true, 1), (false, 1), (true, 2)] {
            (store.canUseFace, store.face) = (canUse, shown)
            for guess in [password, "wrong horse"] {
                await #expect(throws: VaultError.needsFace) { try await vault.words(.password(guess)) }
            }
        }
        // It asked nothing, so it gave nothing away and counted nothing.
        #expect(try await vault.opens(password))
        // A wallet with no Face ID has only its password.
        let bare = MemoryStore()
        bare.canUseFace = false
        let other = Vault(store: bare, suite: freshSuite())
        _ = try await other.create(password: password)
        #expect(try await other.words(.password(password)).count == 12)
        // Unless the phone has got one since: it is turned on first.
        bare.canUseFace = true
        await #expect(throws: VaultError.needsFace) { try await other.words(.password(password)) }
        try await other.enrolFace(password: password)
        #expect(try await other.words(face).count == 12)
    }

    @Test func aChangedFaceLosesItsCopyAndThePasswordMakesANewOne() async throws {
        let vault = vault
        let made = try await vault.create(password: password)
        store.face = 2
        await #expect(throws: VaultError.faceChanged) { try await account(vault, face) }
        try await vault.enrolFace(password: password)
        #expect(try await account(vault, face) == made.id)
        #expect(store.locked == 3)
    }

    @Test func aPhoneWithNoFaceIDStillGetsAWalletAndCanAddItLater() async throws {
        store.canUseFace = false
        let vault = vault
        let made = try await vault.create(password: password)
        #expect(!made.usesFace)
        await #expect(throws: VaultError.faceUnavailable) { try await account(vault, face) }
        await #expect(throws: VaultError.faceUnavailable) { try await vault.enrolFace(password: password) }
        store.canUseFace = true
        try await vault.enrolFace(password: password)
        #expect(try await account(vault, face) == made.id)
    }

    /// Cuts every write short in turn. Whatever is left must still open with the old password or the new one.
    @Test func aCrashWhileChangingThePasswordNeverLosesTheWallet() async throws {
        for step in 0..<4 {
            let store = MemoryStore(), vault = Vault(store: store, suite: freshSuite())
            let made = try await vault.create(password: password)
            store.failWrite = step
            try? await vault.setPassword("a new password", proof: proof)
            store.failWrite = nil
            let old = try? await account(vault, .password(password)), new = try? await account(vault, .password("a new password"))
            #expect(old == made.id || new == made.id, "step \(step)")
            #expect(try await account(vault, face) == made.id)
        }
    }

    @Test func aWalletFromAnEarlierInstallIsFoundAndNotTakenWithoutOpeningIt() async throws {
        let made = try await vault.create(password: password)
        let reinstalled = Vault(store: store, suite: freshSuite())
        #expect(try await reinstalled.state() == .leftover(made))
        await #expect(throws: VaultError.walletExists) { try await reinstalled.create(password: password) }
        await #expect(throws: VaultError.wrongPassword) { try await reinstalled.adopt(.password("wrong horse")) }
        #expect(try await reinstalled.state() == .leftover(made))
        #expect(try await reinstalled.adopt(.password(password)) == made)
        #expect(try await reinstalled.state() == .ready(made))
    }

    @Test func aLockedPhoneIsNotAnEmptyWallet() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        store.phoneLocked = true
        await #expect(throws: VaultError.phoneLocked) { try await vault.state() }
    }

    @Test func erasingLeavesNothing() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        try await vault.erase(face)
        #expect(store.items.isEmpty)
        #expect(try await vault.state() == .empty)
    }

    /// Whoever only holds the phone can't take the wallet off it, and so can't put one of their own in its place.
    @Test func onlySomebodyWhoCanOpenItErasesIt() async throws {
        let vault = vault
        let made = try await vault.create(password: password)
        store.faceAnswer = .cancelled
        await #expect(throws: VaultError.cancelled) { try await vault.erase(face) }
        await #expect(throws: VaultError.wrongPassword) { try await vault.erase(.password("wrong horse")) }
        #expect(try await vault.state() == .ready(made) && store.items.keys.contains { $0.hasPrefix("face-") })
        #expect(try await vault.opens(password))
    }

    /// "Keep my wallet", tapped while the face is being read.
    @Test func aLogOutThatWasCalledOffErasesNothing() async throws {
        let vault = vault, face = face
        let made = try await vault.create(password: password)
        let leaving = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            try await vault.erase(face)
        }
        await #expect(throws: VaultError.cancelled) { try await leaving.value }
        #expect(try await vault.state() == .ready(made) && store.locked == 3)
    }

    @Test func theWordsAreCheckedWithoutChangingAnything() async throws {
        let vault = vault
        _ = try await vault.restore(phrase: phrase, password: password)
        let before = store.log.count
        try await vault.check(words: phrase)
        await #expect(throws: VaultError.words(.otherWallet)) { try await vault.check(words: Array(repeating: "abandon", count: 11).joined(separator: " ") + " about") }
        #expect(store.log.count == before && store.locked == 3)
    }

    /// Both copies go by their own names, also when the Keychain won't say what it holds.
    @Test func erasingNeedsNoList() async throws {
        let vault = vault
        _ = try await vault.create(password: password)
        store.cannotList = true
        try await vault.erase(.password(password))
        #expect(store.items.isEmpty)
    }

    /// A copy the Keychain would not let go of is cleared with the next wallet, and opens nothing until then.
    @Test func aCopyThatStaysBehindIsClearedByTheNextWallet() async throws {
        let vault = vault
        let first = try await vault.create(password: password)
        let stray = try #require(store.items.first { $0.key.hasPrefix("password-") })
        try await vault.erase(face)
        store.items[stray.key] = stray.value
        #expect(try await vault.state() == .empty)
        await #expect(throws: VaultError.noWallet) { try await account(vault, .password(password)) }
        let second = try await vault.create(password: password)
        #expect(second.id != first.id && store.items[stray.key] == nil && store.locked == 3)
        #expect(try await account(vault, .password(password)) == second.id)
    }

    @Test func anAccentTypedTwoWaysIsTheSamePassword() async throws {
        let vault = vault
        let made = try await vault.create(password: "caf\u{E9} au lait")
        #expect(try await account(vault, .password("cafe\u{301} au lait")) == made.id)
    }

    /// The real Keychain, as far as a simulator goes: items store, list, replace and delete. It enforces neither lock
    /// there, so this does not show that a face or a password is needed. Only a phone can.
    @Test func theRealKeychainHoldsAWallet() async throws {
        let keychain = Keychain(service: "test." + UUID().uuidString), vault = Vault(store: keychain, suite: suite)
        let made = try await vault.restore(phrase: phrase, password: password)
        #expect(try await account(vault, .password(password)) == made.id)
        await #expect(throws: VaultError.wrongPassword) { try await account(vault, .password("wrong horse")) }
        try await vault.setPassword("a new password", proof: .words(phrase))
        #expect(try await vault.opens("a new password"))
        #expect(try keychain.names().subtracting([PointsPass.item]).count == (keychain.canUseFace ? 3 : 2))
        try await vault.erase(.password("a new password"))
        #expect(try keychain.names().isEmpty)
        #expect(try await vault.state() == .empty)
    }
}
