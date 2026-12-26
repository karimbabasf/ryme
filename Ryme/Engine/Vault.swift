import Foundation
import WalletCore

/// The wallet's secret, kept twice on this phone: one copy opens with Face ID, the other with the wallet password.
actor Vault {
    struct Account: Equatable, Sendable {
        /// The NEAR Intents account, which is also the wallet's own NEAR address.
        let id: String
        let usesFace: Bool
    }

    enum State: Equatable, Sendable {
        case empty
        /// A wallet was here and its key is not. Files and settings move to a new phone, the key never does.
        case keyStayedBehind
        case ready(Account)
        /// Left on this phone by an earlier install, because the Keychain outlives the app.
        case leftover(Account)
    }

    enum Unlock: Sendable {
        case face(reason: String)
        case password(String)
    }

    /// What a new password takes. Never the old one: whoever saw it being typed could lock the owner out.
    enum Proof: Sendable {
        case face(reason: String)
        /// The whole seed phrase, as typed.
        case words(String)
    }

    private static let installedKey = "wallet.installed", usedKey = "wallet.mayBeUsed"

    /// What is known about the wallet without opening it. A new copy gets a new name, so the one in use stays
    /// whole until the new one has been read back.
    private struct Record: Codable {
        static let name = "account"
        var account: String
        var password: String
        var face: String?
    }

    private let store: any SecretStore
    /// Deleted with the app, unlike the Keychain, which is how an earlier install's wallet is told apart.
    private let defaults: UserDefaults
    /// Keychain reads block while Face ID is on screen, so the vault runs on a thread of its own.
    private let queue = DispatchSerialQueue(label: "vault")
    nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private let uptime: @Sendable () -> Double

    init(store: any SecretStore = Keychain(service: "wallet"), suite: String? = nil, uptime: @escaping @Sendable () -> Double = Misses.uptime) {
        self.store = store
        self.uptime = uptime
        defaults = suite.flatMap(UserDefaults.init) ?? .standard
    }

    func state() throws(VaultError) -> State {
        guard let record = try record() else { return defaults.bool(forKey: Self.installedKey) ? .keyStayedBehind : .empty }
        let account = Account(id: record.account, usesFace: record.face != nil)
        return defaults.bool(forKey: Self.installedKey) ? .ready(account) : .leftover(account)
    }

    func create(password: String) throws(VaultError) -> Account {
        guard let wallet = HDWallet(strength: 128, passphrase: "") else { throw .damaged }
        return try save(wallet, password)
    }

    func restore(phrase: String, password: String) throws(VaultError) -> Account {
        try save(Self.wallet(typed: phrase), password)
    }

    /// Takes over a wallet an earlier install left, once it has been opened.
    func adopt(_ unlock: Unlock) throws(VaultError) -> Account {
        let (wallet, record) = try open(unlock)
        keepPoints(wallet, record)
        // What it did before this install is not on record any more.
        if !defaults.bool(forKey: Self.installedKey) { noteUse() }
        defaults.set(true, forKey: Self.installedKey)
        return Account(id: record.account, usesFace: record.face != nil)
    }

    /// Runs `body` with the key and drops the key when it returns. The only way to sign.
    func withKey<T: Sendable>(_ unlock: Unlock, _ body: @Sendable (WalletKey) throws -> T) throws -> T {
        try body(WalletKey(open(unlock).0))
    }

    /// The seed phrase, by Face ID. The password shows it only where there is no Face ID at all, in the wallet or on the
    /// phone, because the words set a new password, and then the password would too. A wallet that has a face stays with
    /// it whatever the phone says: whoever holds an unlocked phone can make Face ID fail, or take it away from the app.
    func words(_ unlock: Unlock) throws(VaultError) -> [String] {
        if case .password = unlock, try record()?.face != nil || store.canUseFace { throw .needsFace }
        return try open(unlock).0.mnemonic.split(separator: " ").map(String.init)
    }

    /// Whether this is the seed phrase of the wallet on this phone. Says what is wrong with it when it is not.
    func check(words phrase: String) throws(VaultError) { _ = try wallet(provedBy: phrase) }

    private func wallet(provedBy phrase: String) throws(VaultError) -> (HDWallet, Record) {
        guard let record = try record() else { throw .noWallet }
        let wallet = try Self.wallet(typed: phrase)
        guard (try? WalletKey(wallet).accountId) == record.account else { throw .words(.otherWallet) }
        return (wallet, record)
    }

    func setPassword(_ new: String, proof: Proof) throws(VaultError) {
        try Self.check(new)
        var (wallet, record) = switch proof {
        case .face(let reason): try open(.face(reason: reason))
        case .words(let phrase): try wallet(provedBy: phrase)
        }
        record.password = try addPasswordCopy(wallet, new)
        try commit(record)
        // The misses were about the password that is gone. The new one is in place by now, so this can't undo the yes.
        try? store.remove(Misses.name)
    }

    /// A new Face ID copy, for a changed face or a phone that had none when the wallet was made.
    func enrolFace(password: String) throws(VaultError) {
        guard store.canUseFace else { throw .faceUnavailable }
        var (wallet, record) = try open(.password(password))
        record.face = try addFaceCopy(wallet)
        try commit(record)
    }

    /// Forgets the wallet on this phone, for somebody who can open it. Without the seed phrase the money in it is gone, and
    /// whoever only holds the phone must not be able to put a wallet of their own in its place.
    func erase(_ unlock: Unlock) throws(VaultError) {
        _ = try open(unlock)
        // Whoever tapped "Keep my wallet" while the face was being read meant it.
        guard !Task.isCancelled else { throw .cancelled }
        try erase()
    }

    /// For somebody who can't open it any more. Whoever calls this has asked the owner of the phone first.
    func abandon() throws(VaultError) { try erase() }

    private func erase() throws(VaultError) {
        // The record goes first: a wallet with no record is gone, one with no copies is broken.
        let record = try? record()
        try store.remove(Record.name)
        defaults.removeObject(forKey: Self.installedKey)
        defaults.removeObject(forKey: Self.usedKey)
        // By their own names first, for a Keychain that won't list them. One that will not go now is cleared when the
        // next wallet is saved, and nothing points at it any more.
        for name in [record?.password, record?.face, Misses.name, PointsPass.item].compactMap({ $0 }) { try? store.remove(name) }
        for name in (try? store.names()) ?? [] { try? store.remove(name) }
    }

    // MARK: Points

    /// The points key of this wallet, without a face. Nil until the vault has been open once since the app learned to count points.
    func points() -> PointsPass? {
        guard let record = try? record(), let data = try? store.read(PointsPass.item, lock: .open),
              let pass = try? JSONDecoder().decode(PointsPass.self, from: data), pass.wallet == record.account else { return nil }
        return pass
    }

    /// Only ever beside something that opened the wallet anyway, and never in its way: if it doesn't work now, it does the next time.
    private func keepPoints(_ wallet: HDWallet, _ record: Record) {
        guard points() == nil, let pass = try? PointsPass(wallet), let data = try? JSONEncoder().encode(pass) else { return }
        try? store.remove(PointsPass.item)
        try? store.add(data, PointsPass.item, lock: .open)
    }

    /// Money may have come, or may be coming, with nothing else on this phone to say so.
    var mayBeUsed: Bool { defaults.bool(forKey: Self.usedKey) }
    func noteUse() { defaults.set(true, forKey: Self.usedKey) }

    // MARK: Copies

    private func save(_ wallet: HDWallet, _ password: String) throws(VaultError) -> Account {
        try Self.check(password)
        guard try record() == nil else { throw .walletExists }
        let record = Record(
            account: try WalletKey(wallet).accountId,
            password: try addPasswordCopy(wallet, password),
            face: store.canUseFace ? try? addFaceCopy(wallet) : nil
        )
        guard let data = try? JSONEncoder().encode(record) else { throw .damaged }
        try store.add(data, Record.name, lock: .open)
        defaults.removeObject(forKey: Self.usedKey)
        defaults.set(true, forKey: Self.installedKey)
        try? sweep(keeping: record)
        keepPoints(wallet, record)
        return Account(id: record.account, usesFace: record.face != nil)
    }

    private func record() throws(VaultError) -> Record? {
        do {
            return try JSONDecoder().decode(Record.self, from: try store.read(Record.name, lock: .open))
        } catch VaultError.noWallet {
            return nil
        } catch let error as VaultError {
            throw error
        } catch {
            throw .damaged
        }
    }

    /// Points the wallet at its new copy in one step, then clears the copies nothing points at.
    private func commit(_ record: Record) throws(VaultError) {
        guard let data = try? JSONEncoder().encode(record) else { throw .damaged }
        try store.replace(Record.name, with: data)
        // From here on the new copy is the one that counts, so a stray that won't go now must not read as a failure.
        try? sweep(keeping: record)
    }

    /// Only ever after the record is in place, so a copy that is in use is never taken for a stray.
    private func sweep(keeping record: Record) throws(VaultError) {
        for name in try store.names().subtracting([Record.name, Misses.name, PointsPass.item, record.password, record.face ?? ""]) {
            try store.remove(name)
        }
    }

    private func open(_ unlock: Unlock) throws(VaultError) -> (HDWallet, Record) {
        guard let record = try record() else { throw .noWallet }
        let wallet: HDWallet?
        switch unlock {
        case .face(let reason):
            guard let face = record.face else { throw .faceUnavailable }
            wallet = HDWallet(entropy: try store.read(face, lock: .face(reason: reason)), passphrase: "")
        case .password(let password):
            var misses = try misses()
            let now = uptime(), left = misses.left(at: now)
            if left > 0 {
                // After a restart the wait is counted from here, or it would never end.
                if now < misses.last { try note(Misses(count: misses.count, last: now)) }
                throw .waitToTry(seconds: left)
            }
            // Counted before it is checked, so ending the app halfway does not make a guess free.
            misses = Misses(count: misses.count + 1, last: now)
            try note(misses)
            do { wallet = try readPasswordCopy(record.password, Self.bytes(password)) } catch VaultError.wrongPassword {
                if misses.wait > 0 { throw .waitToTry(seconds: misses.wait) }
                throw .wrongPassword
            } catch {
                // The phone's fault and not a guess.
                try note(Misses(count: misses.count - 1, last: now))
                throw error
            }
        }
        guard let wallet, try WalletKey(wallet).accountId == record.account else { throw .damaged }
        try store.remove(Misses.name)
        return (wallet, record)
    }

    private static func check(_ password: String) throws(VaultError) {
        switch PasswordRule.problem(password) {
        case .short: throw .passwordTooShort
        case .easy: throw .passwordTooEasy
        case nil: break
        }
    }

    private func misses() throws(VaultError) -> Misses {
        do {
            return try JSONDecoder().decode(Misses.self, from: try store.read(Misses.name, lock: .open))
        } catch VaultError.noWallet {
            return Misses()
        } catch let error as VaultError {
            throw error
        } catch {
            // Nobody but this app writes it, so a damaged one is treated as many misses.
            return Misses(count: Misses.free, last: uptime())
        }
    }

    private func note(_ misses: Misses) throws(VaultError) {
        guard let data = try? JSONEncoder().encode(misses) else { throw .damaged }
        do { try store.replace(Misses.name, with: data) } catch VaultError.noWallet { try store.add(data, Misses.name, lock: .open) }
    }

    private func addFaceCopy(_ wallet: HDWallet) throws(VaultError) -> String {
        let name = "face-" + UUID().uuidString
        try store.add(wallet.entropy, name, lock: .face(reason: ""))
        return name
    }

    /// Locked by the Keychain with the password, and sealed with it again as wallet-core's encrypted key file: the
    /// simulator hands over an applicationPassword item for any password at all, so that lock alone could not be
    /// shown to hold.
    private func addPasswordCopy(_ wallet: HDWallet, _ password: String) throws(VaultError) -> String {
        let name = "password-" + UUID().uuidString, password = Self.bytes(password)
        guard let file = StoredKey.importHDWallet(mnemonic: wallet.mnemonic, name: "", password: password, coin: .near)?.exportJSON() else {
            throw .damaged
        }
        try store.add(file, name, lock: .password(password))
        guard try readPasswordCopy(name, password).entropy == wallet.entropy else { throw .damaged }
        return name
    }

    private func readPasswordCopy(_ name: String, _ password: Data) throws(VaultError) -> HDWallet {
        guard let file = StoredKey.importJSON(json: try store.read(name, lock: .password(password))) else { throw .damaged }
        guard let wallet = file.wallet(password: password) else { throw .wrongPassword }
        return wallet
    }

    private static func wallet(typed phrase: String) throws(VaultError) -> HDWallet {
        let words = phrase.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        if let problem = WordList.problem(words) { throw .words(problem) }
        guard let wallet = HDWallet(mnemonic: words.joined(separator: " "), passphrase: "") else { throw .words(.checksum) }
        return wallet
    }

    /// One spelling per password: an accented letter typed on another keyboard is the same letter.
    private static func bytes(_ password: String) -> Data {
        Data(password.precomposedStringWithCanonicalMapping.utf8)
    }
}
