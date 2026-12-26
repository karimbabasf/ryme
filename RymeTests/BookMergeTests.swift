import Foundation
import Testing
@testable import Ryme

/// Two words about one move, put together.
@Suite struct BookMergeTests {
    private let vectors = try! BookVectors()
    private static let states: [Activity.State] = [.waiting, .short, .checking, .moving, .held, .expired, .done, .returned, .neverLeft], ends: [Activity.State] = [.done, .returned, .neverLeft]

    /// A move of another device, as this one has it, with one leg in this state.
    private func of(_ state: Activity.State, _ rev: Int, _ change: (inout Activity) -> Void = { _ in }) -> Activity {
        var move = vectors.move
        (move.isUntold, move.rev, move.elsewhere, move.legs[0].state) = (nil, rev, true, state)
        change(&move)
        return move
    }
    private func merged(_ mine: Activity?, _ theirs: Activity) -> Activity? { Activity.merged(mine, with: theirs) }

    @Test func theTableBothAppsAreHeldTo() throws {
        let table = try #require(vectors.all.at("merge.legs")?.list)
        #expect(table.count == 18)
        for row in table {
            let states = try row.list!.map { try #require(Activity.State(rawValue: $0.text!)) }
            #expect(merged(of(states[0], 1), of(states[1], 2))?.legs[0].state == states[2], "\(states[0]) and then \(states[1])")
        }
    }

    @Test func anEndIsNeverUndone() throws {
        for mine in Self.states {
            for theirs in Self.states {
                let kept = try #require(merged(of(mine, 1), of(theirs, 2))?.legs[0].state)
                if Self.ends.contains(mine) { #expect(kept == mine) } else if Self.ends.contains(theirs) { #expect(kept == theirs) }
                #expect(kept == mine || kept == theirs)
            }
        }
    }

    /// Rule 1: a move made here. Rule 3: an older or the same word, and legs that are not the same move's.
    @Test func whatChangesNothing() {
        #expect(merged(of(.checking, 1) { $0.elsewhere = nil }, of(.done, 9)) == nil)
        #expect(merged(of(.checking, 3), of(.done, 3)) == nil && merged(of(.checking, 3), of(.done, 2)) == nil)
        #expect(merged(of(.checking, 1), of(.done, 2) { $0.legs.append($0.legs[0]) }) == nil)
    }

    /// Rule 2.
    @Test func aNewMoveComesInAsAnotherDevices() {
        let theirs = of(.moving, 4) { ($0.elsewhere, $0.inBook) = (nil, nil) }
        var expected = theirs
        expected.elsewhere = true
        #expect(merged(nil, theirs) == expected)
    }

    /// Rule 4, with more than one leg: each by itself.
    @Test func eachLegGoesItsOwnWay() {
        func legs(_ states: [Activity.State], _ rev: Int, _ name: String) -> Activity {
            of(.moving, rev) { move in move.legs = states.map { state in var leg = move.legs[0]; (leg.state, leg.hash) = (state, name); return leg } }
        }
        let kept = merged(legs([.done, .moving, .checking, .held], 1, "mine"), legs([.moving, .done, .moving, .moving], 2, "theirs"))
        #expect(kept?.legs.map(\.state) == [.done, .done, .moving, .moving] && kept?.legs.map(\.hash) == ["mine", "theirs", "theirs", "theirs"])
    }

    /// Rule 5.
    @Test func toldIsToldAndSeenIsSeenOnEitherDevice() throws {
        func together(_ mine: (inout Activity) -> Void, _ theirs: (inout Activity) -> Void) throws -> Activity { try #require(merged(of(.moving, 1, mine), of(.moving, 2, theirs))) }
        let nothing: (inout Activity) -> Void = { _ in }
        let both = try together({ $0.isUntold = true }, { $0.isUntold = true }), here = try together({ $0.isUntold = true }, nothing), there = try together(nothing, { $0.isUntold = true })
        #expect(both.isUntold == true && here.isUntold == nil && there.isUntold == nil)
        let (warnedHere, warnedThere, never) = (try together({ $0.isWarned = true }, nothing), try together(nothing, { $0.isWarned = true }), try together(nothing, nothing))
        #expect(warnedHere.isWarned == true && warnedThere.isWarned == true && never.isWarned == nil && never.seen == nil)
        for (mine, theirs, kept) in [(.over, .underWay, .over), (.underWay, .held, .held), (.short, nil, .short), (nil, .short, .short), (.held, .over, .over), (.short, .held, .short)] as [(Activity.News?, Activity.News?, Activity.News?)] {
            #expect(try together({ $0.seen = mine }, { $0.seen = theirs }).seen == kept, "\(String(describing: mine)) and \(String(describing: theirs))")
        }
        let rest = try together({ ($0.recipient, $0.card, $0.rev) = ("old", nil, 1) }, { $0.recipient = "new" })
        #expect(rest.recipient == "new" && rest.card == vectors.move.card && rest.rev == 2 && rest.elsewhere == true && rest.inBook == nil)
    }

    /// Rule 6.
    @Test func onceEveryLegHasEndedWhatArrivedIsWhatItSays() {
        let came = Amount(units: 4_995_000_000_000_000, decimals: 18)
        #expect(merged(of(.moving, 1), of(.done, 2) { $0.legs[0].received = came })?.into.amount == came)
        #expect(merged(of(.done, 1) { $0.legs[0].received = came }, of(.moving, 2))?.into.amount == came)
        #expect(merged(of(.moving, 1), of(.moving, 2) { $0.legs[0].received = came })?.into.amount == vectors.move.into.amount)
    }

    @Test func aCardAnotherDevicePaidWithIsPaidHereToo() {
        let (one, two) = (UUID(), UUID()), theirs = merged(nil, of(.checking, 0) { $0.card = one })!
        #expect(ActivityStore.isPaid(one, [], in: [theirs]) && ActivityStore.isPaid(two, [one], in: [theirs]) && !ActivityStore.isPaid(two, [], in: [theirs]))
    }

    /// What was sent to the book is no news for a screen that follows the move.
    @Test func theBooksOwnCountIsNoNews() {
        let move = of(.moving, 1)
        #expect(!of(.moving, 2) { $0.inBook = 2 }.hasNews(since: move) && of(.done, 1).hasNews(since: move))
    }
}

/// The moves on this phone, and what the book needs to know about them.
@Suite struct BookStoreTests {
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString), account = "me"
    private var file: URL { folder.appending(path: "activity.json") }

    private final class Ear: @unchecked Sendable { var heard: [Bool] = [] }
    private func store(_ ear: Ear? = nil) -> ActivityStore {
        let store = ActivityStore(file: file)
        if let ear { store.heard.withLock { $0 = { ear.heard.append($0) } } }
        return store
    }

    private func move(_ state: Activity.State = .checking, at seconds: Double = 0, account: String? = nil, _ change: (inout Activity) -> Void = { _ in }) -> Activity {
        let money = Activity.Money(symbol: "USDC", amount: Amount(units: 5, decimals: 6)), day = Date(timeIntervalSince1970: 1_797_665_415 + seconds)
        var move = Activity(id: UUID(), account: account ?? self.account, kind: .swap, date: day, out: money, into: money, legs: [.init(address: "x", out: money.amount, deadline: day + 180, state: state)])
        change(&move)
        return move
    }
    private func theirs(_ state: Activity.State = .moving, _ rev: Int = 0, at seconds: Double = 0) -> Activity { move(state, at: seconds) { $0.rev = rev } }

    @Test func aChangeOfAMoveMadeHereCountsUp() async throws {
        let ear = Ear(), store = store(ear), mine = move(), other = theirs(.moving, 5)
        try await store.add(mine)
        #expect(try await store.takeIn([other], upTo: 3, for: account))
        for _ in 0..<2 { _ = try await store.change(mine.id) { $0.legs[0].state = .moving } }
        _ = try await store.change(other.id) { $0.legs[0].state = .done }
        let all = try await store.all(account), (now, there) = (try #require(all.first { $0.id == mine.id }), try #require(all.first { $0.id == other.id }))
        // One change, however often it is said. What is learned of another device's move stays here, and the book is not told.
        #expect(now.rev == 1 && now.inBook == nil && there.rev == 5 && there.elsewhere == true && there.state == .done)
        #expect(ear.heard == [true, false])
    }

    @Test func whatWasSentIsMarkedUnlessItChangedMeanwhile() async throws {
        let store = store(), one = move(), other = move()
        for move in [one, other] { try await store.add(move) }
        _ = try await store.change(other.id) { $0.isUntold = nil; $0.legs[0].state = .moving }
        try await store.sent([one.id: 0, other.id: 0, UUID(): 3])
        // Also after a restart: the marks are in the file.
        let all = try await ActivityStore(file: file).all(account)
        #expect(all.first { $0.id == one.id }?.inBook == 0 && all.first { $0.id == other.id }?.inBook == nil)
    }

    /// The cursor and what a page brought are written in one step, in the one file.
    @Test func theCursorLiesBesideTheMoves() async throws {
        let store = store(), mine = move()
        try await store.add(mine)
        #expect(try await store.cursor(account) == 0)
        #expect(try await store.takeIn([theirs()], upTo: 41, for: account))
        #expect(try await store.cursor("somebody else") == 0)
        let next = ActivityStore(file: file)
        #expect(try await next.cursor(account) == 41)
        #expect(try await next.all(account).count == 2)
        // A page with nothing new still moves it on.
        #expect(try await next.takeIn([], upTo: 42, for: account) == false)
        #expect(try await ActivityStore(file: file).cursor(account) == 42)
        // Whoever loses the moves reads the whole book again.
        try Data("{ cut short".utf8).write(to: file)
        #expect(try await ActivityStore(file: file).cursor(account) == 0)
    }

    /// Every write makes a new file, and none of them goes into a backup: it names receivers and amounts, and the seed phrase brings the moves back.
    @Test func theMovesStayOutOfBackups() async throws {
        let store = store()
        for _ in 0..<2 {
            try await store.add(move())
            #expect(try URL(filePath: file.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
        }
    }

    /// ATTACK by an update: the file of the app before this one is a list of moves and nothing else. Read as damaged it would take every "may have gone" along.
    @Test func theFileFromBeforeTheBookStillReads() async throws {
        let old = [move(.checking) { ($0.isUntold, $0.card) = (true, UUID()) }, move(.done)]
        try JSONEncoder().encode(old).savePrivately(to: file)
        // As it was written then, without the new fields.
        #expect(try !String(contentsOf: file, encoding: .utf8).contains("rev"))
        let store = store()
        #expect(try await store.all(account) == old)
        #expect(try await store.cursor(account) == 0)
        await #expect(throws: SpendProblem.alreadySent) { try await store.add(move { $0.card = old[0].card }) }
        try await store.add(move())
        #expect(try await ActivityStore(file: file).all(account).count == 3)
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path) == ["activity.json"])
    }

    @Test func whatComesInStandsAmongTheOthersByDate() async throws {
        let store = store(), (old, new) = (move(at: 0), move(at: 100))
        for move in [old, new] { try await store.add(move) }
        let (between, newest, oldest) = (theirs(at: 50), theirs(at: 200), theirs(at: -50))
        _ = try await store.takeIn([oldest, between, newest], upTo: 1, for: account)
        #expect(try await store.all(account).map(\.id) == [newest, new, between, old, oldest].map(\.id))
    }

    /// Rule 2 ends with the trim: the newest 300, and every one that is still open. What was made here is never dropped for what comes in, and another wallet keeps all of its own.
    @Test func theOldestOfTheOthersMakeRoom() async throws {
        let mine = move(.done, at: -3000), open = move(.held, at: -4000) { $0.elsewhere = true }, stranger = move(.done, at: -5000, account: "somebody else") { $0.elsewhere = true }
        let old = Array((0..<299).map { day in move(.done, at: Double(day)) { $0.elsewhere = true } }.reversed())
        try JSONEncoder().encode(old + [mine, open, stranger]).savePrivately(to: file)
        let store = store(), brought = (0..<3).map { theirs(.done, 0, at: 1000 + Double($0)) }
        #expect(try await store.takeIn(brought, upTo: 1, for: account))
        // 302 of the others are over: the oldest two go.
        let all = try await store.all(account)
        #expect(all.count == 302 && all.first?.id == brought[2].id && all.suffix(2).map(\.id) == [mine.id, open.id])
        #expect(!all.contains { [old[298].id, old[297].id].contains($0.id) } && all.contains { $0.id == old[296].id })
        #expect(try await store.all("somebody else").count == 1)
        // Without a new move nothing is trimmed, and neither when one is made here.
        try await store.add(move(at: 5000))
        #expect(try await store.all(account).count == 303)
    }

    /// Two devices' moves of one wish, and one that came in while the other was being signed.
    @Test func whatIsOnRecordIsAskedInTheStepThatWrites() async throws {
        struct Stop: Error {}
        let store = store(), other = theirs()
        _ = try await store.takeIn([other], upTo: 1, for: account)
        await #expect(throws: Stop.self) { try await store.add(move()) { if $0.contains(where: { $0.id == other.id }) { throw Stop() } } }
        #expect(try await store.all(account).map(\.id) == [other.id])
    }

    /// A page that can't be written down was not read: neither its moves nor its cursor count.
    @Test func aPageThatCannotBeKeptIsReadAgain() async throws {
        let store = store()
        try await store.add(move())
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path) }
        await #expect(throws: (any Error).self) { try await store.takeIn([theirs()], upTo: 7, for: account) }
        #expect(try await store.cursor(account) == 0)
        #expect(try await store.all(account).count == 1)
    }
}
