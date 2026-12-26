import Foundation
import Testing
@testable import Ryme

/// What the app says about money. Every state has its own words, and none of them is "failed".
@MainActor
struct WordsTests {
    private func dec(_ text: String) -> Decimal { Decimal(string: text)! }

    private let coins: [WalletCoin] = [
        WalletCoin(id: "USDC", symbol: "USDC", name: "USD Coin", decimals: 18, networks: [], hasChart: false, balance: 100, price: 1, dayChange: nil),
        WalletCoin(id: "ETH", symbol: "ETH", name: "Ethereum", decimals: 18, networks: [], hasChart: true, balance: 0, price: 2000, dayChange: 0),
    ]

    private func say(_ kind: WalletActivity.Kind, _ status: WalletActivity.Status, arrived: Decimal? = nil, back: Decimal? = nil) -> String {
        WalletActivity(id: "1", kind: kind, date: .now - 60, status: status, arrived: arrived, back: back).story { id in coins.first { $0.id == id } }
    }

    @Test func aSwapSaysWhereTheMoneyIs() {
        let swap = WalletActivity.Kind.swap(paid: 10, from: "USDC", got: dec("0.00499"), to: "ETH")
        #expect(say(swap, .checking).hasPrefix("We're checking if your 10 USDC went."))
        #expect(say(swap, .moving).hasPrefix("Your 10 USDC is on its way."))
        #expect(say(swap, .done) == "0.00499 ETH is in your balance.")
        #expect(say(swap, .held).hasPrefix("Your 10 USDC left your balance and not all of it has arrived yet."))
        #expect(say(swap, .refunded, back: dec("9.999")).hasPrefix("Your 9.999 USDC came back to your balance."))
        #expect(say(swap, .neverLeft, back: 10) == "Your 10 USDC never left your balance. You can try again.")
        #expect(say(swap, .refunded, arrived: dec("0.003"), back: 4) == "4 USDC came back to your balance. The rest went through as 0.003 ETH.")
        #expect(say(swap, .neverLeft, arrived: dec("0.003"), back: 4) == "4 USDC never left your balance. The rest went through as 0.003 ETH.")
    }

    /// The answer to a yes takes some seconds on a good day too. "Checking if your money went" over each of them would frighten everybody.
    @Test func theFirstSecondsAfterAYesAreCalm() {
        let find: (String) -> WalletCoin? = { id in coins.first { $0.id == id } }
        func move(_ kind: WalletActivity.Kind, _ age: TimeInterval, _ status: WalletActivity.Status = .checking) -> WalletActivity { WalletActivity(id: "1", kind: kind, date: .now - age, status: status) }
        let swap = WalletActivity.Kind.swap(paid: 10, from: "USDC", got: 1, to: "ETH"), send = WalletActivity.Kind.sent(10, coin: "USDC", to: "a.near", network: WalletNetwork(.near))
        for kind in [swap, send] {
            let new = move(kind, 1), old = move(kind, 21)
            #expect(String(localized: new.headline) == "Approved" && new.place(find) == "Approved. Handing it over")
            #expect(new.story(find) == "You said yes, and NEAR Intents is taking it. That takes a few seconds.")
            #expect(new.steps(find).map(\.text).prefix(2) == ["Approved by you", "Handing it over"])
            #expect(String(localized: old.headline) == "Checking" && old.place(find) == "Checking whether it went")
            #expect(old.story(find).contains("Please wait before you try again."))
            #expect(old.steps(find)[1].text == "Still checking")
        }
        #expect(move(swap, 1, .done).wondersAt == nil)
        // Money that comes in has no yes of its own.
        #expect(!move(.received(nil, coin: "USDC"), 1).isNew)
    }

    @Test func aSendSaysWhereTheMoneyIs() {
        let send = WalletActivity.Kind.sent(10, coin: "USDC", to: "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", network: WalletNetwork(.base))
        #expect(say(send, .checking).contains("Please wait before you try again."))
        #expect(say(send, .done, arrived: dec("9.98")) == "9.98 USDC arrived at 0xb9Db...7a00.")
        #expect(say(send, .held).contains("left your balance and not all of it has reached 0xb9Db...7a00 yet"))
        #expect(say(send, .refunded, back: 10) == "Your 10 USDC came back to your balance. It did not reach 0xb9Db...7a00.")
        #expect(say(send, .refunded, arrived: 6, back: 4) == "4 USDC came back to your balance. The other 6 USDC reached 0xb9Db...7a00.")
    }

    @Test func aShortDepositSaysWhatToDo() {
        let words = say(.received(dec("0.1"), coin: "USDC"), .short(missing: dec("0.06"), until: .now))
        #expect(words.hasPrefix("0.1 USDC came, which is too little. Send 0.06 USDC more to the same address before"))
        #expect(say(.received(nil, coin: "USDC"), .moving).hasPrefix("Your USDC was seen on the network."))
        #expect(say(.received(25, coin: "USDC"), .moving).hasPrefix("Your 25 USDC was seen on the network."))
        #expect(say(.received(nil, coin: "USDC"), .held).contains("is not in your balance yet"))
    }

    @Test func nothingEverSaysFailedOrUsesJargon() {
        let problems: [WalletProblem] = [
            .offline, .faceIDRefused, .wrongPassword, .unknownWord("x"), .wordsDoNotMatch, .belowMinimum(1), .belowMinimum(nil), .notEnough(1), .quoteExpired,
            .noPrice, .noNetwork, .silent("NEAR Intents"), .paused(nil), .paused("TON"), .priceMoved, .tooCostly(dec("0.041")), .badAddress, .ownAddress, .coinAddress, .cannotSendThere, .stillChecking(until: .now), .notTrusted,
            .wrongClock, .keyTrouble, .notSaved, .alreadySent, .lastMayHaveGone, .wordsOfAnother, .needsFace,
        ]
        let swap = WalletActivity.Kind.swap(paid: 10, from: "USDC", got: 1, to: "ETH"), send = WalletActivity.Kind.sent(10, coin: "USDC", to: "a.near", network: WalletNetwork(.near))
        let states: [WalletActivity.Status] = [.checking, .moving, .done, .refunded, .held, .neverLeft, .short(missing: 1, until: .now)]
        let all = problems.map(\.sentence) + states.flatMap { [say(swap, $0), say(send, $0), say(.received(1, coin: "USDC"), $0), String(localized: $0.title)] }
        #expect(Set(problems.map(\.reason)).count == problems.count - 1)
        for words in all {
            #expect(!words.isEmpty)
            for banned in ["fail", "intent", "solver", "gas", "bps", "nonce", "slippage", "error", "\u{2013}", "\u{2014}"] {
                // NEAR Intents is a name, and the only place that word may stand in.
                #expect(!words.replacing("NEAR Intents", with: "").lowercased().contains(banned), "\(words)")
            }
        }
        #expect(WalletProblem.tooCostly(dec("0.041")).reason.contains("4.1%"))
        // Where an earlier move may have gone, the app never says that nothing moved.
        let careful = problems.filter { !$0.sentence.hasPrefix("Your money has not moved.") }
        #expect(careful.allSatisfy { [.alreadySent, .lastMayHaveGone].contains($0) || $0.sentence.hasPrefix("This one was not sent. Your last move") } && careful.count == 3)
    }

    /// The words and the button under them never contradict each other. One line for every problem there is: the switch has no default, so a new one
    /// doesn't build until it is in here.
    @Test func everyProblemHasTheButtonThatHelps() {
        let until = Date(timeIntervalSince1970: 1_800_000_000)
        let all: [WalletProblem] = [
            .offline, .faceIDRefused, .wrongPassword, .waitToTry(until: until), .easyPassword, .unknownWord("x"), .wordsDoNotMatch, .wordsOfAnother, .needsFace, .belowMinimum(1), .notEnough(1),
            .quoteExpired, .noPrice, .priceMoved, .tooCostly(dec("0.041")), .badAddress, .ownAddress, .coinAddress, .cannotSendThere, .stillChecking(until: until), .lastMayHaveGone, .notTrusted,
            .wrongClock, .keyTrouble, .notSaved, .alreadySent, .paused("TON"), .noNetwork, .silent("NEAR"),
        ]
        func place(_ problem: WalletProblem) -> Int {
            switch problem {
            case .offline: 0 case .faceIDRefused: 1 case .wrongPassword: 2 case .waitToTry: 3 case .easyPassword: 4 case .unknownWord: 5 case .wordsDoNotMatch: 6 case .wordsOfAnother: 7
            case .needsFace: 8 case .belowMinimum: 9 case .notEnough: 10 case .quoteExpired: 11 case .noPrice: 12 case .priceMoved: 13 case .tooCostly: 14 case .badAddress: 15
            case .ownAddress: 16 case .coinAddress: 17 case .cannotSendThere: 18 case .stillChecking: 19 case .lastMayHaveGone: 20 case .notTrusted: 21 case .wrongClock: 22 case .keyTrouble: 23 case .paused: 26
            case .notSaved: 24 case .alreadySent: 25 case .noNetwork: 27 case .silent: 28
            }
        }
        #expect(all.map(place) == Array(0..<29))
        for problem in all {
            let title = problem.wayOn.title, words = problem.reason
            switch problem {
            case .quoteExpired, .noPrice, .priceMoved: #expect(title == "Get a new price")
            case .stillChecking: #expect(title == "Wait until \(until.formatted(date: .omitted, time: .shortened))" && words.contains(title.dropFirst(5)), "The same time in both")
            case .tooCostly, .belowMinimum: #expect(title == "Try a bigger amount" && problem.wayOn.needsEdit)
            case .notEnough: #expect(title == "Try a smaller amount" && problem.wayOn.needsEdit)
            case .alreadySent, .lastMayHaveGone: #expect(title == "See activity" && words.contains("Look in Activity"))
            default: #expect(title == (problem.isAboutAddress ? "Check the address" : "Try again") && problem.wayOn.needsEdit == problem.isAboutAddress)
            }
        }
    }

    /// "See activity" on a swap, a send and a card. The page behind it must not come back over it.
    @Test func seeActivityLeavesTheMoveAndOpensTheTab() async {
        let model = WalletModel(service: Still(WalletSnapshot(coins: coins, readAt: .now)), startsOpen: true)
        await model.refresh()
        model.show(.swap("USDC"))
        model.seeActivity()
        #expect(model.tab == .activity && model.swap == nil && model.stage == .list)
        (model.tab, model.sheet) = (.agent, .send("USDC"))
        model.seeActivity()
        #expect(model.tab == .activity && model.sheet == nil)
    }

    /// Three ticks on things that are still happening read as if they weren't done.
    @Test func whatIsDoneIsSaidAsDone() {
        func steps(_ kind: WalletActivity.Kind, _ status: WalletActivity.Status) -> [String] {
            WalletActivity(id: "1", kind: kind, date: .now, status: status).steps { id in coins.first { $0.id == id } }.map(\.text)
        }
        let swap = WalletActivity.Kind.swap(paid: 10, from: "USDC", got: 1, to: "ETH"), send = WalletActivity.Kind.sent(10, coin: "USDC", to: "a.near", network: WalletNetwork(.base))
        #expect(steps(swap, .moving)[1] == "Swapping to ETH" && steps(swap, .done)[1] == "Swapped to ETH")
        #expect(steps(send, .moving).dropFirst() == ["Crossing to Base", "Arrives at a.near"] && steps(send, .done).dropFirst() == ["Crossed to Base", "Arrived at a.near"])
    }

    /// Under an open coin a swap says what it did to that coin, and money that came back has an amount and no sign.
    @Test func aRowSaysWhatItDidToTheCoinItStandsUnder() {
        let find: (WalletCoin.ID) -> WalletCoin? = { id in coins.first { $0.id == id } }
        let swap = WalletActivity(id: "1", kind: .swap(paid: 10, from: "USDC", got: dec("0.005"), to: "ETH"), date: .now, status: .done)
        #expect(swap.change(find) == "+0.005 ETH" && swap.change(find, of: "ETH") == "+0.005 ETH" && swap.change(find, of: "USDC") == "\u{2212}10 USDC")
        let back = WalletActivity(id: "2", kind: .sent(10, coin: "USDC", to: "a.near", network: WalletNetwork(.base)), date: .now, status: .refunded)
        #expect(back.change(find, of: "USDC") == nil && back.amount(find) == "10 USDC")
    }

    @Test func aRateIsANumberSomebodyCanRead() {
        #expect(rate(coins[1], 1, coins[0], 2490) == "1 ETH = 2,490 USDC" && rate(coins[0], 2000, coins[1], 1) == "1 ETH = 2,000 USDC")
        #expect(rate(coins[0], 0, coins[1], 0) == "0")
        #expect(dec("0.004").dollarsInLine == "under $0.01" && dec("0.004").dollarsAndCents == "Under $0.01" && dec("1.5").dollarsInLine == "$1.50")
    }

    /// Nobody is offered a swap of a coin they don't have.
    @Test func theFirstIdeasFitTheWallet() {
        #expect(Ideas.first(held: []).map(\.text) == ["How do I add money?", "What is Bitcoin worth today?", "What can you do?"])
        var dollar = coins[0]
        dollar.isDollar = true
        #expect(Ideas.first(held: [dollar, coins[1]]).last?.text == "Swap half my ETH to USDC")
        #expect(Ideas.first(held: [dollar]).last?.text == "Swap half my USDC to BTC")
    }

    // MARK: What Home still has to say

    /// A deposit that landed while nobody looked is told, once, and not again after it was seen. What was over before the
    /// app kept such a list is not brought up.
    @Test func whatEndedUnseenIsToldOnce() async throws {
        let defaults = try #require(UserDefaults(suiteName: "moves-test"))
        defaults.removePersistentDomain(forName: "moves-test")
        func move(_ id: String, _ status: WalletActivity.Status, _ age: TimeInterval) -> WalletActivity {
            WalletActivity(id: id, kind: .received(25, coin: "USDC"), date: .now.addingTimeInterval(-age), status: status)
        }
        let service = Still(WalletSnapshot(coins: [], readAt: .now))
        func model() -> WalletModel { WalletModel(service: service, startsOpen: true, defaults: defaults) }
        let first = model()
        service.moving = [move("new", .moving, -1), move("old", .done, 3600), move("stuck", .held, 7200)]
        await first.loadMoves()
        #expect(first.moves.map(\.id) == ["new", "stuck"], "Open ones always, old ends never")
        service.moving[0].status = .done
        let later = model()
        await later.loadMoves()
        #expect(later.move("new")?.status == .done, "It ended while the app was closed")
        later.sawTheEnd(of: service.moving[0])
        later.sawTheEnd(of: service.moving[2])
        #expect(later.moves.map(\.id) == ["stuck"], "Nothing that is still open can be put away")
        service.moving.append(move("away", .moving, -2))
        await later.loadMoves()
        later.putAway(try #require(later.move("away")))
        await later.loadMoves()
        #expect(later.move("away") == nil, "Swiped off while on its way")
        service.moving[3].status = .done
        await later.loadMoves()
        #expect(later.move("away")?.status == .done, "And back once, because it landed")
        later.putAway(service.moving[3])
        let last = model()
        await last.loadMoves()
        #expect(last.moves.map(\.id) == ["stuck"])
    }

    // MARK: The total

    /// A wallet that stands still. It keeps what it was asked about points, and how often it was told of an opening.
    final class Still: WalletService {
        var hasPoints = false, asked: [PointsAsk] = [], openings = 0
        func points(_ ask: PointsAsk) async throws(PointsProblem) -> PointsState {
            asked.append(ask)
            guard hasPoints else { throw .closed }
            return PointsState(dripped: 0)
        }
        func noteOpening() async { openings += 1 }
        let snapshot: WalletSnapshot
        init(_ snapshot: WalletSnapshot) { self.snapshot = snapshot }
        let hasWallet = true, isLeftover = false, isKeyBehind = false, lacksFace = false
        var lastSnapshot: WalletSnapshot? { snapshot }
        func create(password: String) async throws(WalletProblem) {}
        func restore(words: [String], password: String) async throws(WalletProblem) {}
        func unlock(_ approval: WalletApproval) async throws(WalletProblem) {}
        func backupWords(_ approval: WalletApproval) async throws(WalletProblem) -> [String] { [] }
        func trail(of activity: WalletActivity) async -> WalletTrail? { nil }
        func changePassword(to new: String, proof: WalletProof) async throws(WalletProblem) {}
        func turnOnFace(password: String) async throws(WalletProblem) {}
        var isUsed = false
        func hasHistory() async -> Bool { isUsed }
        func logOut(_ approval: WalletApproval) async throws(WalletProblem) {}
        func startOver() async throws(WalletProblem) {}
        func check(words: [String]) async throws(WalletProblem) {}
        func snapshot() async throws(WalletProblem) -> WalletSnapshot { snapshot }
        var closed: [Outage] = []
        func outages() async -> [Outage] { closed }
        func chart(coin: WalletCoin.ID, range: WalletChartRange) async throws(WalletProblem) -> [WalletPricePoint] { [] }
        func activity(coin: WalletCoin.ID) async throws(WalletProblem) -> [WalletActivity] { [] }
        var moving: [WalletActivity] = []
        func moves() async -> [WalletActivity] { moving }
        var looks = 0
        func catchUp() async -> Bool { looks += 1; return false }
        func updates(to activity: WalletActivity) -> AsyncStream<WalletActivity> { AsyncStream { $0.finish() } }
        func saw(_ activity: WalletActivity) async {}
        func arrivals(at deposit: WalletDeposit) -> AsyncStream<WalletActivity> { AsyncStream { $0.finish() } }
        func swapQuote(_ request: WalletSwapRequest) async throws(WalletProblem) -> WalletSwapQuote { throw .noPrice }
        func swap(_ quote: WalletSwapQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity { throw .noPrice }
        func networks(for address: String) -> [WalletNetwork] { [] }
        func sendQuote(_ request: WalletSendRequest) async throws(WalletProblem) -> WalletSendQuote { throw .noPrice }
        func send(_ quote: WalletSendQuote, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity { throw .noPrice }
        var receivable: [WalletCoin] { [] }
        func deposit(coin: WalletCoin.ID, network: WalletNetwork) async throws(WalletProblem) -> WalletDeposit { throw .noPrice }
        func bringIn(_ deposit: WalletDeposit, approval: WalletApproval) async throws(WalletProblem) -> WalletActivity { throw .noPrice }
    }

    /// Five minutes out of sight and the next look needs the face or the password again. A shorter one does not.
    @Test func theAppLocksAgainAfterFiveMinutesOutOfSight() async {
        let model = WalletModel(service: Still(WalletSnapshot(coins: coins, readAt: .now)), startsOpen: true), start = ContinuousClock.now
        await model.refresh()
        model.show(.swap("USDC"))
        model.sheet = .settings
        model.left(at: start)
        model.returned(at: start + .seconds(299))
        #expect(model.door == .open && model.sheet == .settings && model.swap != nil)
        // The time away starts over, and is counted from when it left, not from the last time anybody looked.
        model.left(at: start + .seconds(400))
        model.left(at: start + .seconds(600))
        model.returned(at: start + .seconds(700))
        #expect(model.door == .locked && model.sheet == nil && model.swap == nil && model.stage == .list)
        let fresh = WalletModel(service: Still(WalletSnapshot(coins: [], readAt: .now)), startsOpen: true)
        fresh.returned(at: start + .seconds(9999))
        #expect(fresh.door == .open)
    }

    /// A coin with no price is left out of the total by name, and a wallet of them has no total at all. Never $0.
    @Test func aMissingPriceIsNeverZeroDollars() async {
        func model(_ prices: [Decimal?]) async -> WalletModel {
            let held = zip(coins, prices).map { coin, price in
                var coin = coin
                (coin.balance, coin.price) = (10, price)
                return coin
            }
            let model = WalletModel(service: Still(WalletSnapshot(coins: held, readAt: .now)), startsOpen: true)
            await model.refresh()
            return model
        }
        let both = await model([1, 2000]), one = await model([nil, 2000]), none = await model([nil, nil])
        #expect(both.total == 20_010 && both.unpriced.isEmpty)
        #expect(one.total == 20_000 && one.unpriced.map(\.id) == ["USDC"])
        #expect(none.total == nil && none.unpriced.count == 2)
        let empty = WalletModel(service: Still(WalletSnapshot(coins: [], readAt: .now)), startsOpen: true)
        #expect(empty.total == nil)
        await empty.refresh()
        #expect(empty.total == 0)
    }
}
