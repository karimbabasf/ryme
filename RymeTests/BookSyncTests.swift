import Foundation
import Testing
import WalletCore
@testable import Ryme

/// A device of a wallet: its own phone, its own files, and Ryme's server.
@MainActor
struct BookDevice {
    let live: LiveWallet, wallet: Ryme.Wallet, store: ActivityStore, keys: MemoryStore, suite: String, folder: URL
    let account: String

    /// Open, with the balance read, and up to date with the book.
    init(_ net: PretendNetwork, _ book: BookPlace?, words: String = phrase, patience: Duration = .seconds(2)) async throws {
        (keys, suite, folder) = (MemoryStore(), freshSuite(), .temporaryDirectory.appending(path: UUID().uuidString))
        let vault = Vault(store: keys, suite: suite)
        account = try await vault.restore(phrase: words, password: password).id
        store = ActivityStore(file: folder.appending(path: "activity.json"))
        wallet = net.wallet(vault, folder: folder, store: store, book: book, bookPatience: patience)
        live = try await LiveWallet(wallet)
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        await sync()
    }

    @discardableResult func sync() async -> Bool { await wallet.book.catchUp(isDue: true) }
    var moves: [Activity] { get async throws { try await wallet.activity() } }
    var ids: [String] { get async throws { try await moves.map(\.id.uuidString) } }

    func swap(_ pay: Decimal = 10, _ from: String = "USDC", _ to: String = "ETH", card: UUID? = nil) async throws -> WalletActivity {
        var quote = try await live.swapQuote(.init(from: from, to: to, pay: pay, slippage: Decimal(5) / 1000))
        quote.card = card
        return try await live.swap(quote, approval: .faceID)
    }

    func send(_ amount: Decimal = 10) async throws -> WalletActivity {
        let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"
        return try await live.send(try await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: amount)), approval: .faceID)
    }
}

/// Until it holds, or for five seconds.
@MainActor func soon(_ holds: () async throws -> Bool) async rethrows -> Bool {
    for _ in 0..<250 {
        if try await holds() { return true }
        try? await Task.sleep(for: .milliseconds(20))
    }
    return try await holds()
}

/// One wallet on two devices, through the book.
@MainActor
struct BookSyncTests {
    let net = PretendNetwork(), book = PretendBook()

    init() { net.holdings = [PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000] }

    private func device(_ words: String = phrase, patience: Duration = .seconds(2)) async throws -> BookDevice { try await BookDevice(net, book.place, words: words, patience: patience) }
    private var submits: Int { net.sent.filter { $0 == "submit-intent" }.count }
    private func isStillChecking(_ error: any Error) -> Bool { if case .stillChecking? = error as? WalletProblem { true } else { false } }

    @Test func aMoveMadeOnOneDeviceShowsOnTheOther() async throws {
        let one = try await device(), other = try await device(), moved = try await one.swap()
        #expect(await one.sync() == false)
        #expect(await other.sync())
        // The same line in Activity, to the last word, and a card on Home like any other.
        var there = await one.live.moves()
        let here = await other.live.moves()
        #expect(there.map(\.id) == [moved.id] && !there[0].isElsewhere)
        there[0].isElsewhere = true
        #expect(here == there)
        let home = WalletModel(service: other.live, startsOpen: true, defaults: UserDefaults(suiteName: freshSuite())!)
        await home.loadMoves()
        #expect(home.moves.map(\.id) == [moved.id] && home.history?.map(\.id) == [moved.id])
        // Looking asked 1Click, and what it said is the last there is to say. After that nothing is new and nothing is written.
        await one.sync()
        await other.sync()
        let puts = book.puts
        #expect(await one.sync() == false)
        #expect(await other.sync() == false)
        #expect(book.puts == puts)
    }

    @Test func whatItsMakerLearnsLaterComesTooAndAnEndNeverGoesBack() async throws {
        let one = try await device(), other = try await device()
        _ = try await one.swap()
        await one.sync()
        await other.sync()
        let early = book.only.records
        // The other device asks 1Click itself and learns that it is done. The one that made it was away and writes later, still moving.
        net.settle()
        #expect(try await other.wallet.refresh().first?.state == .done)
        let id = try await one.moves[0].id
        _ = try await one.store.change(id) { $0.legs[0].isConfirmed = true }
        await one.sync()
        #expect(await other.sync())
        let here = try await other.moves[0], there = try await one.moves[0]
        #expect(here.state == .done && here.rev == there.rev && there.state == .moving && here.into.amount == here.legs[0].received)
        // An old record played back by the server changes nothing.
        for (id, record) in early { book.change { $0.write(id, record.blob) } }
        #expect(await other.sync() == false)
        #expect(try await other.moves[0] == here)
        // And the end comes to the device that made it from 1Click, as it always did.
        #expect(try await one.wallet.refresh().first?.state == .done)
    }

    /// The other device has not looked since it opened. Its approval looks first.
    @Test func aCardIsPaidOnceOverBothDevices() async throws {
        final class Asked: @unchecked Sendable { var faces = 0 }
        let one = try await device(), other = try await device(), card = UUID(), asked = Asked()
        _ = try await one.swap(5, card: card)
        #expect(await soon { book.only.records.count == 1 })
        other.keys.whileFaceIsAsked = { asked.faces += 1 }
        await #expect(throws: WalletProblem.alreadySent) { try await other.swap(5, card: card) }
        #expect(submits == 1 && asked.faces == 0, "Nobody is asked for a face over a card that is paid")
    }

    /// Written down, and in the book with nobody asking. The other device's approval reads the book first.
    @Test func aLostAnswerHoldsTheCoinOnTheOtherDevice() async throws {
        let one = try await device(), other = try await device(), alone = try await BookDevice(net, nil)
        net.submit = .lost
        #expect(try await one.send().status == .checking)
        net.submit = .accepted
        #expect(await soon { book.only.records.count == 1 })
        await #expect { try await other.send() } throws: { isStillChecking($0) }
        // Without the book a device knows nothing of it, and pays: that is what the book is for.
        #expect(try await alone.send().status == .moving)
        #expect(net.submitted.count == 1)
    }

    @Test func theOtherDeviceWarnsThatTheFirstMayHaveGone() async throws {
        let one = try await device(), other = try await device()
        net.submit = .acceptedButSilent
        _ = try await one.send()
        net.submit = .accepted
        #expect(await soon { book.only.records.count == 1 })
        await #expect(throws: WalletProblem.lastMayHaveGone) { try await other.send() }
        #expect(net.submitted.count == 1)
        // Said once. After that it is a new decision, and an older word from the book does not bring the warning back.
        _ = try await other.send()
        #expect(net.submitted.count == 2)
    }

    /// NEAR has one place where it waits, and both devices see it there.
    @Test func nearIsBroughtInOnceOverBothDevices() async throws {
        let one = try await device(), other = try await device(), near = WalletNetwork(.near)
        net.accounts[one.account] = Amount("3.15", decimals: 24)!.units
        let brought = try await one.live.bringIn(try await one.live.deposit(coin: "NEAR", network: near), approval: .faceID)
        #expect(await soon { book.only.records.count == 1 })
        let shown = try await other.live.bringIn(try await other.live.deposit(coin: "NEAR", network: near), approval: .faceID)
        #expect(shown.id == brought.id && Set(net.broadcasts).count == 1)
        #expect(try await other.moves.map(\.elsewhere) == [true])
    }

    @Test func aMoveIsSentOnceAndAgainOnlyWhenItChanges() async throws {
        let one = try await device()
        _ = try await one.swap()
        await one.sync()
        let sent = book.puts, before = try await one.moves[0]
        #expect(before.inBook == before.rev ?? 0)
        for _ in 0..<3 { await one.sync() }
        #expect(book.puts == sent)
        net.settle()
        _ = try await one.wallet.refresh()
        #expect(await soon { book.puts == sent + 1 })
        #expect(try await soon { try await one.moves[0].inBook == (before.rev ?? 0) + 1 })
    }

    @Test func anotherDevicesMoveIsNeverWrittenIntoTheBook() async throws {
        let one = try await device(), other = try await device()
        _ = try await one.swap()
        await one.sync()
        await other.sync()
        let before = book.puts, rev = try await one.moves[0].rev
        net.settle()
        _ = try await other.wallet.refresh()
        await other.live.saw(try #require(await other.live.moves().first))
        try await Task.sleep(for: .milliseconds(500))
        await other.sync()
        #expect(book.puts == before)
        // What it learned stays here, and the word of its maker is still the last one it had.
        #expect(try await other.moves[0].rev == rev)
        #expect(try await other.moves[0].state == .done)
    }

    /// The seed phrase brings every move back on a new phone, and a log out deletes nothing on the server.
    @Test func theSeedPhraseBringsEveryMoveBackOnANewPhone() async throws {
        let one = try await device()
        _ = try await one.swap(1)
        _ = try await one.swap(1)
        await one.sync()
        let moved = try await one.ids
        try await one.live.logOut(.faceID)
        #expect(book.only.records.count == 2)
        let puts = book.puts, next = try await device()
        #expect(try await next.ids.sorted() == moved.sorted())
        #expect(try await next.moves.allSatisfy { $0.elsewhere == true })
        // They are over there already, and only their maker writes them.
        #expect(book.puts == puts)
        #expect(await next.live.hasHistory())
    }

    /// The first start with the book: a phone with a past, in the file as it was. Twenty to a write, and the newest last, because a full book forgets what was written longest ago.
    @Test func aLongPastGoesInParts() async throws {
        let first = try await BookDevice(net, nil), money = Activity.Money(symbol: "USDC", amount: Amount(units: 5, decimals: 6))
        let past = (0..<45).map { day in
            Activity(id: UUID(), account: first.account, kind: .swap, date: net.now - Double(day), out: money, into: money, legs: [.init(address: "x\(day)", out: money.amount, deadline: net.now, state: .done)])
        }
        try JSONEncoder().encode(past).savePrivately(to: first.folder.appending(path: "past.json"))
        let store = ActivityStore(file: first.folder.appending(path: "past.json")), wallet = net.wallet(Vault(store: first.keys, suite: first.suite), store: store, book: book.place)
        _ = await wallet.book.catchUp()
        let sizes = book.requests.filter { $0.url!.lastPathComponent == "put" }.compactMap { try? JSON($0.httpBody!)["records"]?.list?.count }
        #expect(sizes == [20, 20, 5] && book.only.records.count == 45)
        #expect(book.only.records[past[0].bookID]?.version == 3 && book.only.records[past[44].bookID]?.version == 1)
        // A page holds whole writes. Each is kept as it comes, so a line that breaks goes on where it was.
        let other = try await BookDevice(net, nil), later = ActivityStore(file: other.folder.appending(path: "later.json")), reader = net.wallet(Vault(store: other.keys, suite: other.suite), store: later, book: book.place)
        book.perPage = 1
        book.bend = { [book] action, answer in
            if action == "since", answer["cursor"] == "2" { book.isSilent = true }
            return answer
        }
        // The line broke after the second page. What came in until then is here, and is news.
        #expect(await reader.book.catchUp(isDue: true))
        #expect(try await later.cursor(first.account) == 2)
        #expect(try await later.all(first.account).count == 40)
        book.isSilent = false
        book.bend = { $1 }
        #expect(await reader.book.catchUp(isDue: true))
        #expect(try await later.all(first.account).map(\.id) == past.map(\.id))
    }

    /// Two devices at the same moment: neither loses its own move or the other's.
    @Test func twoDevicesAtOnceLoseNothing() async throws {
        let one = try await device(), other = try await device()
        async let first = one.swap(5), second = other.swap(0.1, "ETH", "USDC")
        let ids = Set([try await first.id, try await second.id])
        await one.sync()
        await other.sync()
        await one.sync()
        for (device, own) in [(one, try await first.id), (other, try await second.id)] {
            let moves = try await device.moves
            #expect(Set(moves.map(\.id.uuidString)) == ids && moves.count == 2)
            #expect(moves.filter { $0.elsewhere != true }.map(\.id.uuidString) == [own])
        }
        #expect(book.only.records.count == 2 && net.submitted.count == 2)
    }

    /// What an opening or an approval brought in is news for the page that shows the moves, once.
    @Test func whateverBroughtItInThePageHearsOfIt() async throws {
        let one = try await device(), other = try await device()
        _ = try await one.swap(1)
        #expect(await soon { book.only.records.count == 1 })
        // The coin is another one, so nothing holds it back.
        _ = try await other.swap(0.1, "ETH", "USDC")
        #expect(try await other.moves.count == 2)
        #expect(await other.live.catchUp())
        #expect(await other.live.catchUp() == false)
        let again = try await LiveWallet(net.wallet(Vault(store: other.keys, suite: other.suite), book: book.place))
        #expect(await soon { await again.catchUp() })
    }

    // MARK: When it reads

    @Test func onceInThirtySecondsUnlessItIsDue() async throws {
        let clock = HandClock(), vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        let sync = BookSync(server: PretendBook.server, door: book.door, vault: vault, store: ActivityStore(file: .temporaryDirectory.appending(path: UUID().uuidString)), now: { clock.time })
        func reads() -> Int { book.actions.filter { $0 == "since" }.count }
        for _ in 0..<3 { _ = await sync.catchUp() }
        #expect(reads() == 1)
        clock.time += .seconds(29)
        _ = await sync.catchUp()
        #expect(reads() == 1)
        _ = await sync.catchUp(isDue: true)
        clock.time += .seconds(30)
        _ = await sync.catchUp()
        #expect(reads() == 3)
        // Each answer brought the next code. After four minutes it is too old, and a fresh one is asked for.
        #expect(book.actions == ["code", "since", "since", "since"])
        clock.time += .seconds(241)
        _ = await sync.catchUp()
        #expect(book.actions.suffix(2) == ["code", "since"])
    }

    @Test func aCodeThatGotTooOldOnTheWayGetsOneMoreTry() async throws {
        let one = try await device()
        book.bend = { action, answer in answer.setting(["code"], to: action == "since" ? "spent" : answer["code"]) }
        await one.sync()
        let before = book.actions.count
        await one.sync()
        #expect(Array(book.actions.dropFirst(before)) == ["since", "code", "since"])
        #expect(book.requests.count < 20)
    }

    /// Changes that come right after one another go in one write.
    @Test func aChangeWaitsForTheNextOne() async throws {
        let one = try await device()
        _ = try await one.swap()
        await one.sync()
        let id = try await one.moves[0].id, before = book.puts
        for name in ["a", "b", "c", "d"] { _ = try await one.store.change(id) { $0.legs[0].told = name } }
        #expect(await soon { book.puts > before })
        try await Task.sleep(for: .milliseconds(400))
        #expect(book.puts == before + 1)
        #expect(try await one.moves[0].inBook == one.moves[0].rev)
    }

    /// Somebody who swipes the app away right after the face: the phone stays awake for a new move until it is in the book, and for nothing else.
    @Test func thePhoneStaysAwakeUntilANewMoveIsInTheBook() async throws {
        final class Log: @unchecked Sendable { var puts: [Int] = [] }
        let one = try await BookDevice(net, nil), log = Log(), store = ActivityStore(file: one.folder.appending(path: "awake.json"))
        let sync = BookSync(server: PretendBook.server, door: book.door, awake: { [book] work in
            log.puts.append(book.puts)
            await BookSync.awake(work)
            log.puts.append(book.puts)
        }, vault: Vault(store: one.keys, suite: one.suite), store: store)
        var move = BookRecordTests.full(one.account)
        move.rev = nil
        try await store.add(move)
        #expect(await soon { log.puts == [0, 1] })
        _ = try await store.change(move.id) { $0.isUntold = nil }
        #expect(await soon { book.puts == 2 })
        #expect(log.puts == [0, 1])
        await sync.forget()
    }

    /// What opens the book is kept since the wallet was opened once with an app that knows it.
    @Test func aWalletFromBeforePointsHasNoBookUntilItIsOpened() async throws {
        let first = try await BookDevice(net, nil)
        first.keys.items[PointsPass.item] = nil
        let live = try await LiveWallet(net.wallet(Vault(store: first.keys, suite: first.suite), folder: first.folder, book: book.place))
        #expect(await live.catchUp() == false)
        #expect(book.requests.isEmpty)
        try await live.unlock(.faceID)
        #expect(await soon { book.actions.contains("since") })
    }

    @Test func homeAndActivityAskForItAndNobodyElse() async throws {
        let still = WordsTests.Still(WalletSnapshot(coins: [], readAt: .now)), home = WalletModel(service: still, startsOpen: true, defaults: UserDefaults(suiteName: freshSuite())!)
        func looks(_ change: () -> Void) async throws -> Int {
            change()
            let before = still.looks, loop = Task { await home.keepBook() }
            try await Task.sleep(for: .milliseconds(150))
            loop.cancel()
            return still.looks - before
        }
        #expect(try await looks {} == 1)
        #expect(try await looks { home.tab = .activity } == 1)
        #expect(try await looks { home.tab = .points } == 0)
        #expect(try await looks { (home.tab, home.sheet) = (.wallet, .settings) } == 0)
        #expect(try await looks { home.sheet = nil; home.left() } == 0)
        #expect(try await looks { home.returned() } == 1)
        #expect(try await looks { home.lock() } == 0)
    }
}
