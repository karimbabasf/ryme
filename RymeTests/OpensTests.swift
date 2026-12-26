import Foundation
import Testing
@testable import Ryme

/// Opening the app is a nameless plus one.
@Suite struct OpensTests {
    private final class Wire: @unchecked Sendable {
        var sent: [URLRequest] = []
        var isAway = false, status = 200
        var http: HTTP {
            HTTP { [self] request in
                if isAway { throw HTTP.NoAnswer() }
                sent.append(request)
                return (Data(#"{"ok":true}"#.utf8), status)
            }
        }
    }

    private let wire = Wire(), suite = freshSuite(), noon = Date(timeIntervalSince1970: 1_797_681_600)
    private func opens() -> Opens { Opens(server: URL(string: "https://ryme.example/functions/v1")!, suite: suite, http: wire.http) }

    /// All of it, so there is no room for an address, a points key or the phone's own key.
    @Test func anOpeningIsAnEmptyMessage() async throws {
        await opens().tell(today: noon)
        let sent = try #require(wire.sent.first)
        #expect(wire.sent.count == 1 && sent.httpMethod == "POST")
        #expect(sent.url?.absoluteString == "https://ryme.example/functions/v1/device/open")
        #expect(sent.httpBody == Data("{}".utf8))
        #expect(sent.allHTTPHeaderFields == ["Content-Type": "application/json"])
    }

    @Test func twoOpeningsADayAreOne() async {
        let first = opens()
        await withTaskGroup(of: Void.self) { group in for _ in 0..<5 { group.addTask { await first.tell(today: noon) } } }
        await first.tell(today: noon + 3600)
        // Also after a restart, and when the server has enough for now.
        await opens().tell(today: noon + 7200)
        #expect(wire.sent.count == 1)
        wire.status = 429
        for _ in 0..<2 { await first.tell(today: noon + 86_400) }
        #expect(wire.sent.count == 2)
    }

    @Test func withNobodyToHearItTheNextOpeningOfTheDaySaysIt() async {
        wire.isAway = true
        await opens().tell(today: noon)
        wire.isAway = false
        await opens().tell(today: noon)
        #expect(wire.sent.count == 1)
    }

    @Test func withoutAServerNothingIsSent() async {
        await Opens(server: nil, suite: suite, http: wire.http).tell(today: noon)
        #expect(wire.sent.isEmpty)
    }
}

/// What a whole start of the app asks of the points server: nothing.
@MainActor
@Suite struct OpeningTests {
    private func wallet() -> WordsTests.Still {
        let wallet = WordsTests.Still(WalletSnapshot(coins: [], readAt: .now))
        wallet.hasPoints = true
        return wallet
    }

    @Test func openingTheAppAsksForNoPoints() async throws {
        let defaults = UserDefaults(suiteName: freshSuite())!, service = wallet()
        defaults.set(true, forKey: PointsModel.consentKey)
        let model = WalletModel(service: service, defaults: defaults)
        #expect(model.door == .locked)
        model.enter()
        model.left(at: .now - .seconds(20))
        model.returned()
        model.left(at: .now - .seconds(400))
        model.returned()
        model.enter()
        try await waitUntil { service.openings == 3 }
        try await Task.sleep(for: .milliseconds(1100))
        #expect(service.openings == 3 && service.asked.isEmpty)
        // The page is what asks.
        await model.points.visit()
        #expect(service.asked == [.visit])
    }

    /// Off, or never asked: not even the nameless one.
    @Test func withoutAYesNothingIsSentAtAll() async throws {
        let service = wallet(), model = WalletModel(service: service, defaults: UserDefaults(suiteName: freshSuite())!)
        func openTwice() async throws {
            model.enter()
            model.left(at: .now - .seconds(20))
            model.returned()
            try await Task.sleep(for: .milliseconds(1100))
        }
        try await openTwice()
        #expect(service.openings == 0 && service.asked.isEmpty)
        model.points.turn(on: true)
        model.points.turn(on: false)
        try await openTwice()
        #expect(service.openings == 0 && service.asked.isEmpty)
        // And it was the no that kept it quiet.
        model.points.turn(on: true)
        try await openTwice()
        #expect(service.openings == 2)
    }

    @Test func aYesOnTheWayInIsToldOnce() async throws {
        let service = wallet(), model = WalletModel(service: service, defaults: UserDefaults(suiteName: freshSuite())!)
        model.points.turn(on: true)
        model.enter()
        try await waitUntil { service.asked.count == 1 }
        model.lock()
        model.enter()
        try await waitUntil { service.openings == 2 }
        try await Task.sleep(for: .milliseconds(200))
        #expect(service.asked == [.hello])
    }

    private func waitUntil(_ isTrue: () -> Bool) async throws {
        for _ in 0..<200 where !isTrue() { try await Task.sleep(for: .milliseconds(20)) }
        #expect(isTrue())
    }
}
