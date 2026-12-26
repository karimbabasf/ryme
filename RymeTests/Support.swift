import Foundation
import Testing
import WalletCore
@testable import Ryme

func fixture(_ name: String) throws -> Data {
    try Data(contentsOf: try #require(Bundle(for: Anchor.self).url(forResource: name, withExtension: "json"), "no fixture \(name)"))
}

private final class Anchor {}

/// The Keychain's promises, kept in memory: a face item needs the enrolled face, a password item its password, and a
/// changed face destroys what the old one locked.
final class MemoryStore: SecretStore, @unchecked Sendable {
    struct Item { var secret: Data; var lock: SecretLock; var face: Int }

    var items: [String: Item] = [:]
    var canUseFace = true
    var face = 1
    /// What the next reads by face do.
    var faceAnswer: VaultError?
    /// Goes on while a face is asked for.
    var whileFaceIsAsked: @Sendable () -> Void = {}
    var phoneLocked = false
    /// Fails the write with this number, counting from now.
    var failWrite: Int?
    var log: [String] = []

    private func write(_ what: String) throws(VaultError) {
        log.append(what)
        guard let left = failWrite else { return }
        failWrite = left - 1
        if left == 0 { throw .keychain(-1) }
    }

    func add(_ secret: Data, _ name: String, lock: SecretLock) throws(VaultError) {
        try write("add \(name.prefix(8))")
        guard items[name] == nil else { throw .keychain(errSecDuplicateItem) }
        items[name] = Item(secret: secret, lock: lock, face: face)
    }

    func replace(_ name: String, with secret: Data) throws(VaultError) {
        try write("replace \(name.prefix(8))")
        guard items[name] != nil else { throw .noWallet }
        items[name]!.secret = secret
    }

    func read(_ name: String, lock: SecretLock) throws(VaultError) -> Data {
        guard !phoneLocked else { throw .phoneLocked }
        guard let item = items[name] else {
            if case .face = lock { throw .faceChanged }
            throw .noWallet
        }
        switch (item.lock, lock) {
        case (.open, .open): return item.secret
        case (.password(let right), .password(let given)) where right == given: return item.secret
        case (.password, _): throw .wrongPassword
        case (.face, .face):
            whileFaceIsAsked()
            if let faceAnswer { throw faceAnswer }
            guard item.face == face else { throw .faceChanged }
            return item.secret
        default: throw .keychain(errSecAuthFailed)
        }
    }

    /// The record and its copies of the key. The points key beside them locks nothing up.
    var locked: Int { items.count - (items[PointsPass.item] == nil ? 0 : 1) }

    func remove(_ name: String) throws(VaultError) { items[name] = nil }
    var cannotList = false
    func names() throws(VaultError) -> Set<String> {
        if cannotList { throw .keychain(-1) }
        return Set(items.keys)
    }
}

/// A place for the install mark that no other test shares.
/// A new phone starts at a limit of $10 a move. The tests are about the rules, so theirs starts open, also for the agent a live wallet makes for itself.
/// Written each time, because a log out in another test takes it away again.
func freshSuite() -> String {
    UserDefaults.standard.set(try? JSONEncoder().encode(AgentSettings.Values()), forKey: "agent.settings")
    return "test." + UUID().uuidString
}

let phrase = "shoot island position soft burden budget tooth cruel issue economy destroy above"

extension WalletKey {
    /// The key behind `phrase`.
    static var sample: WalletKey { try! WalletKey(HDWallet(mnemonic: phrase, passphrase: "")!) }
    static func random() throws -> WalletKey { try WalletKey(HDWallet(strength: 128, passphrase: "")!) }
}
let password = "correct horse"

extension Vault {
    /// Whether the password opens the wallet. It shows no words: those take a face.
    func opens(_ password: String) throws -> Bool { try withKey(.password(password)) { _ in true } }
}
