import Foundation
import Testing
@testable import Ryme

/// What an update has to find again on a phone that already holds a wallet. Another name here, and its owner opens the app to an empty one.
struct StorageNamesTests {
    @Test func theWalletIsWhereItWas() async throws {
        let store = MemoryStore(), suite = freshSuite(), vault = Vault(store: store, suite: suite)
        let made = try await vault.create(password: password)
        let names = try store.names().sorted()
        #expect(names.map { $0.replacing(/-[0-9A-F-]{36}$/, with: "") } == ["account", "face", "password", "points"])
        let record = try #require(JSONSerialization.jsonObject(with: try store.read("account", lock: .open)) as? [String: String])
        // The points key and what goes with it, which the book of moves opens with too.
        let points = try #require(JSONSerialization.jsonObject(with: try store.read("points", lock: .open)) as? [String: String])
        #expect(points.keys.sorted() == ["link", "secret", "wallet"])
        #expect(record == ["account": made.id, "face": names[1], "password": names[2]])
        #expect(UserDefaults(suiteName: suite)?.bool(forKey: "wallet.installed") == true)
        #expect((Mirror(reflecting: Vault()).descendant("store") as? Keychain)?.service == "wallet")
        #expect(Misses.name == "misses")
    }

    /// The Keychain and the defaults belong to this name, and so does everything above.
    @Test func theAppIsTheSameApp() { #expect(Bundle.main.bundleIdentifier == "com.rymewallet.app") }

    @Test @MainActor func theNotesAreWhereTheyWere() {
        #expect(ActivityStore.defaultFile.lastPathComponent == "activity.json" && ChatStore.defaultFile.lastPathComponent == "agent.json")
        #expect(Wallet.Parts().sheet.lastPathComponent == "balances.json")
        #expect(Backup.key == "wordsAreChecked" && PointsModel.consentKey == "points.consent")
    }

    /// The server and the other app know these words. The keys made from them are held by `points-key` and `book-vectors.json`.
    @Test func theFeeHasItsName() { #expect(Fee.name == "ryme") }
}
