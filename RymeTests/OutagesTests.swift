import Foundation
import Testing
@testable import Ryme

/// What NEAR Intents says it has closed. The same cases as in telegram/test/outages.test.ts.
struct OutagesTests {
    /// Word for word what the status page said on 2026-12-25, with the resolved ones cut to one.
    private static let real = #"{"activeIncidentCount":1,"activeIncidents":[{"id":"e07df924-0417-4fdf-868c-826621c81eee","scopeType":"chain","scopeValue":"ton","direction":"*","status":"active","createdAt":"2026-12-24T10:22:53.784Z","updatedAt":"2026-12-24T10:22:53.784Z"}],"recentlyResolved":[{"id":"fdd105e6","scopeType":"chain","scopeValue":"eth","direction":"deposit","createdAt":"2026-12-24T07:52:36.178Z","resolvedAt":"2026-12-24T08:47:35.970Z"}]}"#
    private static let since = Date(iso: "2026-12-24T10:22:53.784Z")!
    private static let ton = Outage(of: .network(.ton), way: .both, since: since)

    static func incident(_ type: String, _ value: String, _ way: String = "*", status: String = "active") -> JSON {
        ["scopeType": .string(type), "scopeValue": .string(value), "direction": .string(way), "status": .string(status), "createdAt": "2026-12-24T10:22:53.784Z"]
    }

    private func read(_ incidents: [JSON]) -> [Outage]? { Outage.read(["activeIncidents": .array(incidents)]) }

    // MARK: The status page

    @Test func theRealPageIsReadAsItIs() throws { #expect(Outage.read(try JSON(Data(Self.real.utf8))) == [Self.ton]) }

    @Test func aNetworkHasAWayInAndAWayOut() {
        #expect(read([Self.incident("chain", "eth", "deposit"), Self.incident("chain", "BASE", "withdraw")]) == [
            Outage(of: .network(.eth), way: .into, since: Self.since), Outage(of: .network(.base), way: .out, since: Self.since),
        ])
    }

    @Test func itCanCloseEverythingOrEveryWayInAndOut() {
        #expect(read([Self.incident("intents", ""), Self.incident("chain_all", "*")])?.map(\.of) == [.everything, .everyNetwork])
    }

    @Test func nothingIsSaidAboutWhatThisAppCantBeSureOf() {
        #expect(read([
            Self.incident("bridge", "poa"), Self.incident("token", "nep141:x"), Self.incident("address", "x"), Self.incident("chain", "xlayer"), Self.incident("chain", "ton", "sideways"),
            Self.incident("chain", "ton", "*", status: "resolved"), "ton", .null,
        ]) == [])
    }

    @Test(arguments: ["{}", "[]", "null", #"{"activeIncidents":"none"}"#, #""operational""#]) func anythingElseHasSaidNothing(text: String) throws {
        #expect(Outage.read(try? JSON(Data(text.utf8))) == nil)
    }

    // MARK: Whom it stops

    /// GRAM sits inside NEAR Intents on the iPhone, so TON being closed stops no swap of it, only what goes over TON.
    @Test func aClosedNetworkStopsWhatGoesOverItAndNoSwap() throws {
        let ton = [Self.ton], over = WalletNetwork(.ton), base = WalletNetwork(.base)
        func coin(_ symbol: String) throws -> WalletCoin { WalletCoin(try #require(CoinTable.coin(symbol))) }
        let gram = try coin("GRAM"), usdt = try coin("USDT"), near = try coin("NEAR")
        func only(_ way: Outage.Way) -> [Outage] { [Outage(of: .network(.ton), way: way, since: nil)] }
        #expect(ton.stoppingSwaps == nil)
        #expect([Outage(of: .everyNetwork, way: .both, since: nil)].stoppingSwaps == nil)
        #expect([Outage(of: .everything, way: .both, since: nil)].stoppingSwaps != nil)
        #expect(ton.stoppingSends(over: over) == Self.ton && ton.stoppingSends(over: base) == nil && ton.stoppingSends(over: nil) == nil)
        #expect(only(.into).stoppingSends(over: over) == nil && only(.out).stoppingSends(over: over) != nil)
        #expect(ton.stoppingDeposits(of: gram, over: over) == Self.ton && ton.stoppingDeposits(of: usdt, over: base) == nil && ton.stoppingDeposits(of: gram, over: nil) == nil)
        #expect(only(.out).stoppingDeposits(of: gram, over: over) == nil && only(.into).stoppingDeposits(of: gram, over: over) != nil)
        // NEAR lands at the wallet's own address, and other coins on NEAR do not.
        let closed = [Outage(of: .network(.near), way: .both, since: nil)], own = WalletNetwork(.near)
        let usdc = try coin("USDC")
        #expect(closed.stoppingDeposits(of: near, over: own) == nil && closed.stoppingDeposits(of: usdc, over: own) != nil)
    }

    @Test func itSaysWhoIsClosedWhatThatMeansAndThatTheMoneyIsSafe() throws {
        #expect(Self.ton.problem.reason == "TON is paused on NEAR Intents right now, so nothing can be sent there. Your money is safe. Try again later.")
        #expect(Outage(of: .everything, way: .both, since: nil).problem.sentence == "Your money has not moved. NEAR Intents is paused right now. Your balance has not changed. Try again later.")
        let gram = WalletCoin(try #require(CoinTable.coin("GRAM"))), usdt = WalletCoin(try #require(CoinTable.coin("USDT"))), over = WalletNetwork(.ton)
        #expect(WalletProblem.noPrice.reasonForNoAddress(gram, over, [Self.ton]) == "TON is paused on NEAR Intents right now, so GRAM can't come in over it. Try again later.")
        #expect(WalletProblem.noPrice.reasonForNoAddress(usdt, over, [Self.ton]) == "TON is paused on NEAR Intents right now, so USDT can't come in over it. Pick another network, or try again later.")
        // Nobody who wants an address asked for an amount or another coin.
        #expect(WalletProblem.noPrice.reasonForNoAddress(usdt, over, []) == "The swap service takes no USDT on TON right now. Pick another network, or try again later.")
        #expect(WalletProblem.offline.reasonForNoAddress(usdt, over, []) == WalletProblem.offline.reason)
    }

    // MARK: In the wallet

    private func opened(_ net: PretendNetwork) async throws -> Ryme.Wallet {
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
        return net.wallet(vault)
    }

    @Test func itIsAskedForTwiceAMinuteAtMostStandsThroughAShortSilenceAndGoes() async throws {
        let net = PretendNetwork(), wallet = try await opened(net)
        net.incidents = [Self.incident("chain", "ton")]
        #expect(await wallet.status.outages() == [Self.ton])
        net.incidents = []
        #expect(await wallet.status.outages() == [Self.ton])
        #expect(net.requests.filter { $0.url == StatusPage.url }.count == 1)
        net.now += 31
        net.silent = ["shield.chaindefuser.com"]
        #expect(await wallet.status.outages() == [Self.ton])
        net.now += 360
        #expect(await wallet.status.outages() == [])
    }

    @Test func itNeverStandsBetweenAPersonAndAPriceThatComes() async throws {
        let net = PretendNetwork(), wallet = try await opened(net), eth = try #require(CoinTable.coin("ETH"))
        net.incidents = [Self.incident("intents", ""), Self.incident("chain_all", "*"), Self.incident("chain", "ton")]
        #expect(await wallet.status.outages().count == 3)
        let seen = try await wallet.estimate(Spend(from: "USDC", amount: Amount("10", decimals: 18)!, goal: .swap(into: eth)))
        #expect(try await wallet.approve(seen, with: .face(reason: "Test")).state == .moving)
    }
}

/// How long somebody waits, and that nothing is skipped for it. The same cases as in telegram/test/outages.test.ts.
struct WaitingTests {
    let net = PretendNetwork()
    let store = ActivityStore(file: .temporaryDirectory.appending(path: "\(UUID().uuidString).json"))
    let wallet: Ryme.Wallet
    let face = Vault.Unlock.face(reason: "Test")

    init() async throws {
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        wallet = net.wallet(vault, store: store)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000]
    }

    private func swap(_ text: String = "10", from: String = "USDC", into: String = "ETH") -> Spend {
        Spend(from: from, amount: Amount(text, decimals: 18)!, goal: .swap(into: CoinTable.coin(into)!))
    }
    private func count(_ route: String) -> Int { net.sent.filter { $0 == route }.count }
    private func ticks() async throws { try await Task.sleep(for: .milliseconds(150)) }

    /// A price to look at takes the list there is, and the yes a new one.
    @Test func noPriceWaitsForTheListOfCoinsOnceThereWasOne() async throws {
        _ = try await wallet.estimate(swap())
        net.now += 120
        let list = Gate()
        net.slow["tokens"] = list
        let seen = try await wallet.estimate(swap())
        await list.arrival()
        #expect(count("tokens") == 2)
        let move = Task { try await wallet.approve(seen, with: face) }
        try await ticks()
        #expect(count("submit-intent") == 0, "The yes waits for the new list")
        await list.open()
        #expect(try await move.value.state == .moving)
        #expect(count("tokens") == 2)
    }

    @Test func aListOlderThanAnHourIsNone() async throws {
        _ = try await wallet.estimate(swap())
        net.now += 61 * 60
        net.silent = ["tokens"]
        await #expect(throws: HTTP.NoAnswer.self) { try await wallet.estimate(swap()) }
    }

    /// Whoever walks away does not wait for the list, and nothing was sent.
    @Test func aYesThatIsCalledOffWaitsForNoList() async throws {
        let seen = try await wallet.estimate(swap()), list = Gate()
        net.now += 61
        net.slow["tokens"] = list
        let move = Task { try await wallet.approve(seen, with: face) }
        await list.arrival()
        move.cancel()
        await #expect(throws: CancellationError.self) { try await move.value }
        #expect(count("submit-intent") == 0)
        await list.open()
    }

    /// By an old list a dollar coin that just fell can look like a price that takes too much, so a new one is asked before anybody hears that.
    @Test func aPriceThatTakesTooMuchByAnOldListIsLookedAtAgainByANewOne() async throws {
        _ = try await wallet.estimate(swap())
        net.now += 120
        net.loss = 0.2
        net.assets[PretendNetwork.usdcNear] = .init(symbol: "USDC", chain: "near", decimals: 6, price: 0.8, contract: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1")
        let quotes = count("quote")
        await #expect(throws: SpendProblem.self) { try await wallet.estimate(swap()) }
        #expect(count("quote") == quotes + 2 && count("tokens") == 2)
        // The list says the same as before, so there is nothing to look at again.
        await #expect(throws: SpendProblem.self) { try await wallet.estimate(swap()) }
        #expect(count("quote") == quotes + 3)
    }

    @Test func theOtherDevicesAndTheLastPriceAreAskedSideBySide() async throws {
        let gate = Gate(), vault = Vault(store: MemoryStore(), suite: freshSuite()), book = PretendBook()
        _ = try await vault.restore(phrase: phrase, password: password)
        book.gate = gate
        let wallet = net.wallet(vault, book: book.place, bookPatience: .seconds(20)), seen = try await wallet.estimate(swap()), before = count("quote")
        let move = Task { try await wallet.approve(seen, with: face) }
        await gate.arrival()
        try await ticks()
        #expect(count("quote") == before + 1, "The price is on its way while the other devices are asked")
        #expect(count("submit-intent") == 0, "What they say comes first")
        await gate.open()
        #expect(try await move.value.state == .moving)
    }

    /// The live price is asked for before the other devices have told of their moves, and 1Click can name an address that one of them has paid.
    @Test func noAddressIsPaidThatTurnsOutToBePaidWhileThePriceWasOnItsWay() async throws {
        let first = try await wallet.approve(try await wallet.estimate(swap("1")), with: face), price = Gate()
        net.settle()
        _ = try await wallet.refresh()
        // Another wallet with the same words, which has not heard of that move.
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        let other = ActivityStore(file: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")), wallet = net.wallet(vault, store: other)
        let seen = try await wallet.estimate(swap("0.001", from: "ETH", into: "USDC"))
        net.depositAddresses = [first.legs[0].address]
        net.slow["quote"] = price
        let move = Task { try await wallet.approve(seen, with: face) }
        await price.arrival()
        var told = first
        told.elsewhere = true
        try await other.add(told)
        await price.open()
        await #expect(throws: QuoteProblem.strangeAddress) { try await move.value }
        #expect(count("submit-intent") == 1)
    }

    /// The word of a record alone names no address, or whoever holds the book's key could close any.
    @Test func aRecordWithoutTheSwapServicesWordClosesNoAddress() async throws {
        let first = try await wallet.approve(try await wallet.estimate(swap("1")), with: face)
        net.settle()
        _ = try await wallet.refresh()
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        let other = ActivityStore(file: .temporaryDirectory.appending(path: "\(UUID().uuidString).json")), wallet = net.wallet(vault, store: other)
        var told = first
        (told.elsewhere, told.legs[0].receipt) = (true, first.legs[0].receipt?.replacing("signature", with: "signatura"))
        try await other.add(told)
        net.depositAddresses = [first.legs[0].address]
        #expect(try await wallet.approve(try await wallet.estimate(swap("0.001", from: "ETH", into: "USDC")), with: face).state != .neverLeft)
    }

    /// Most swaps are over in ten seconds, and somebody watches the first twenty.
    @Test func aMoveIsAskedAboutEverySecondAndAHalfAtFirst() async throws {
        let move = try await wallet.approve(try await wallet.estimate(swap()), with: face)
        let follow = Task { for await _ in wallet.updates(to: move) {} }
        while net.pauses.count < 18 { try await Task.sleep(for: .milliseconds(5)) }
        follow.cancel()
        #expect(net.pauses.prefix(12).allSatisfy { $0 == 1.5 })
        #expect(net.pauses[12] > 1.5 && net.pauses.allSatisfy { $0 <= 4 })
    }

    /// The button says what the wait is for, so nobody waits for a face that is not asked for.
    @Test @MainActor func aYesSaysWhatItWaitsFor() async throws {
        final class Heard { var turns: [ApprovalTurn] = [] }
        let heard = Heard(), seen = try await wallet.estimate(swap()), price = Gate()
        net.slow["quote"] = price
        let move = Task { try await ApprovalTurn.$onTurn.withValue({ heard.turns.append($0) }, operation: { try await wallet.approve(seen, with: face) }) }
        await price.arrival()
        try await ticks()
        #expect(heard.turns.isEmpty, "No face is asked for while the price is on its way")
        await price.open()
        _ = try await move.value
        #expect(heard.turns == [.face, .going])
        // A password has been typed by then, and nobody asks for a face.
        heard.turns = []
        let next = try await wallet.estimate(swap("0.001", from: "ETH", into: "USDC"))
        _ = try await ApprovalTurn.$onTurn.withValue({ heard.turns.append($0) }, operation: { try await wallet.approve(next, with: .password(password)) })
        #expect(heard.turns == [.going])
    }
}
