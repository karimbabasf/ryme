import Foundation
import Testing
import UIKit
import WalletCore
@testable import Ryme

/// Amounts between the engine's base units and the screens' Decimal, where one lost digit is lost money.
struct DecimalTests {
    /// Every width a balance can have, at every number of decimals a coin has.
    @Test(arguments: 0...24) func everyAmountSurvivesTheTripToTheScreenAndBack(decimals: Int) throws {
        var units: [UInt128] = [0, 1, 9, 10, .max, .max - 1, .max / 10, UInt128(UInt64.max), UInt128(UInt64.max) + 1]
        for _ in 0..<4000 { units.append(UInt128.random(in: 0 ... .max) >> Int.random(in: 0..<128)) }
        for power in 0...38 { units += [UInt128.powerOfTen(power)!, UInt128.powerOfTen(power)! - 1] }
        for units in units {
            let amount = Amount(units: units, decimals: decimals), shown = amount.decimal
            #expect(Amount(shown, decimals: decimals) == amount, "\(amount.text)")
            #expect("\(shown)" == amount.text)
        }
    }

    @Test func whatIsTypedIsCutAndNeverRoundedUp() {
        func cut(_ text: String, _ decimals: Int) -> String? { Amount(Decimal(string: text)!, decimals: decimals)?.text }
        #expect(cut("1.9999999", 6) == "1.999999")
        #expect(cut("0.0000009", 6) == "0")
        #expect(cut("120.500000000000000000000001", 24) == "120.500000000000000000000001")
        #expect(cut("-1", 6) == nil)
        #expect(Amount(Decimal.nan, decimals: 6) == nil)
        #expect(cut("1000000000000000000000000000000000000000", 0) == nil)
        #expect(cut("1000000000000000", 24) == nil)
    }

    /// The whole trip: the balance, as the field shows it, taken by Max, and back to units.
    @Test @MainActor func maxIsEveryLastUnit() {
        for (units, decimals) in [(3_141_592_653_589_793_238_462_643, 24), (1_250_400_000_000_000_001, 18), (5_263_117, 8), (1, 6), (1, 24)] as [(UInt128, Int)] {
            let balance = Amount(units: units, decimals: decimals).decimal, entry = AmountEntry(decimals: decimals, unit: "ETH")
            entry.take(percent: 100, of: balance)
            #expect(Amount(entry.amount, decimals: decimals)?.units == units)
        }
    }

    @Test func aPriceKeepsItsDigits() {
        for (price, text) in [(97_412.08, "97412.08"), (0.00001234, "0.00001234"), (1, "1"), (0.1, "0.1"), (3.133, "3.133")] {
            #expect("\(Decimal(price: price))" == text)
        }
    }
}

/// The screens' wallet on the pretend network: what is shown, what is signed, and what is said when something goes wrong.
@MainActor
struct LiveWalletTests {
    let net = PretendNetwork()
    let store = MemoryStore()
    let suite = freshSuite()
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    let base = WalletNetwork(.base)
    let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"

    private func vault() -> Vault { Vault(store: store, suite: suite) }

    /// The app starting: the same phone and files, nothing in memory.
    private func start() async throws -> LiveWallet { try await LiveWallet(net.wallet(vault(), folder: folder)) }

    /// Open, with these balances on screen.
    private func opened(_ holdings: [String: UInt128] = [PretendNetwork.usdcNear: 100_000_000]) async throws -> LiveWallet {
        _ = try await vault().restore(phrase: phrase, password: password)
        net.holdings = holdings
        let live = try await start()
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        return live
    }

    private func swap(_ pay: Decimal = 10, _ from: String = "USDC", _ to: String = "ETH") -> WalletSwapRequest {
        WalletSwapRequest(from: from, to: to, pay: pay, slippage: Decimal(5) / 1000)
    }

    private func send(_ amount: Decimal = 10, to address: String? = nil, on network: Ryme.Network = .base) -> WalletSendRequest {
        WalletSendRequest(coin: "USDC", network: WalletNetwork(network), address: address ?? friend, amount: amount)
    }

    private func balance(_ coin: String, _ live: LiveWallet) async throws -> Decimal? {
        try await live.snapshot().coins.first { $0.id == coin }?.balance
    }

    private var submits: Int { net.sent.filter { $0 == "submit-intent" }.count }
    private var signed: [JSON] { net.submitted.compactMap { $0["intents"]?.list?[0]["tokens"] } }
    private func dec(_ text: String) -> Decimal { Decimal(string: text)! }

    // MARK: The door

    @Test func aPhoneWithNothingOnItStartsWithCreate() async throws {
        let live = try await start()
        #expect(!live.hasWallet && live.lastSnapshot == nil)
        try await live.create(password: password)
        #expect(live.hasWallet && !live.isLeftover)
        let next = try await start()
        #expect(next.hasWallet && !next.isLeftover)
        try await next.unlock(.faceID)
    }

    /// Deleting the app leaves the key in the Keychain. Installing it again must lead to that wallet, not to a new one.
    @Test func aWalletFromAnEarlierInstallIsUnlockedAndNotMadeAgain() async throws {
        try await start().create(password: password)
        let place = try await start().deposit(coin: "NEAR", network: WalletNetwork(.near))
        let again = try await LiveWallet(net.wallet(Vault(store: store, suite: freshSuite())))
        #expect(again.hasWallet && again.isLeftover && again.lastSnapshot == nil)
        await #expect(throws: WalletProblem.keyTrouble) { try await again.create(password: password) }
        await #expect(throws: WalletProblem.wrongPassword) { try await again.unlock(.password("wrong horse")) }
        #expect(again.isLeftover)
        try await again.unlock(.password(password))
        #expect(!again.isLeftover)
        #expect(try await again.deposit(coin: "NEAR", network: WalletNetwork(.near)).address == place.address)
    }

    @Test func aPhoneThatCannotSayIsNotAnEmptyOne() async throws {
        try await start().create(password: password)
        store.phoneLocked = true
        await #expect(throws: WalletProblem.keyTrouble) { try await start() }
        store.phoneLocked = false
        #expect(try await start().hasWallet)
    }

    @Test func theTwelveWordsOpenTheSameAccountOnAnotherPhone() async throws {
        let live = try await start()
        try await live.create(password: password)
        await #expect(throws: WalletProblem.needsFace) { try await live.backupWords(.password(password)) }
        let words = try await live.backupWords(.faceID)
        #expect(words.count == 12)
        let other = try await LiveWallet(PretendNetwork().wallet(Vault(store: MemoryStore(), suite: freshSuite())))
        await #expect(throws: WalletProblem.unknownWord("ankor")) { try await other.restore(words: Array(words.dropLast()) + ["ankor"], password: password) }
        await #expect(throws: WalletProblem.wordsDoNotMatch) { try await other.restore(words: Array(repeating: "abandon", count: 12), password: password) }
        await #expect(throws: WalletProblem.wordsDoNotMatch) { try await other.restore(words: Array(words.dropLast()), password: password) }
        #expect(!other.hasWallet)
        try await other.restore(words: words, password: "another password")
        let near = WalletNetwork(.near)
        #expect(try await other.deposit(coin: "NEAR", network: near).address == live.deposit(coin: "NEAR", network: near).address)
    }

    // MARK: Ryme's fee

    /// The words beside the dollars are what this quote takes, also on the day 1Click takes another part of it. More than the app says ends the swap.
    @Test func theFeeIsNamedAsItIs() async throws {
        _ = try await opened([PretendNetwork.usdcNear: 60_000_000, PretendNetwork.usdcBase: 60_000_000])
        let live = try await LiveWallet(net.wallet(vault(), folder: folder, fee: Fee(account: "ryme.near")))
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        func echo(_ fee: Int) { net.bend = { $0.setting(["quoteRequest", "appFees"], to: [["recipient": "ryme.near", "fee": .number(String(fee))]]) } }
        // In one part and in two.
        for pay in [10, 100] as [Decimal] {
            for (fee, title) in [(25, "Ryme's fee, 0.25%"), (10, "Ryme's fee, 0.1%"), (1, "Ryme's fee, 0.01%")] {
                echo(fee)
                let quote = try await live.swapQuote(swap(pay))
                #expect(String(localized: quote.shareTitle) == title && quote.share == pay * Decimal(fee) / 10_000)
            }
            for fee in [26, 50] {
                echo(fee)
                await #expect(throws: WalletProblem.notTrusted) { try await live.swapQuote(swap(pay)) }
            }
        }
    }

    // MARK: Approvals

    @Test func whenTheFaceSaysNoThePasswordStillWorks() async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap())
        for refusal in [VaultError.cancelled, .faceUnavailable] {
            store.faceAnswer = refusal
            await #expect(throws: WalletProblem.faceIDRefused) { try await live.swap(quote, approval: .faceID) }
        }
        await #expect(throws: WalletProblem.wrongPassword) { try await live.swap(quote, approval: .password("wrong horse")) }
        #expect(submits == 0)
        #expect(try await live.swap(quote, approval: .password(password)).status == .moving)
        #expect(submits == 1)
    }

    /// A new face destroys the Face ID copy. The password opens the wallet, and only asking for it brings Face ID back.
    @Test func faceIDComesBackOnlyWhenAskedAfterTheFaceChanged() async throws {
        let live = try await opened()
        store.face = 2
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.unlock(.faceID) }
        try await live.unlock(.password(password))
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.unlock(.faceID) }
        try await live.turnOnFace(password: password)
        try await live.unlock(.faceID)
        #expect(store.locked == 3)
    }

    @Test func aWalletMadeWithoutFaceIDGetsItOnceThePhoneHasIt() async throws {
        store.canUseFace = false
        try await start().create(password: password)
        let live = try await start()
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.unlock(.faceID) }
        try await live.unlock(.password(password))
        #expect(store.locked == 2)
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.turnOnFace(password: password) }
        store.canUseFace = true
        try await live.unlock(.password(password))
        #expect(live.lacksFace && store.locked == 2)
        try await live.turnOnFace(password: password)
        try await live.unlock(.faceID)
    }

    @Test func aNewPasswordRetiresTheOldOne() async throws {
        let live = try await opened()
        try await live.changePassword(to: "a brand new one", proof: .faceID)
        await #expect(throws: WalletProblem.wrongPassword) { try await live.unlock(.password(password)) }
        try await live.unlock(.password("a brand new one"))
        let words = phrase.split(separator: " ").map(String.init)
        await #expect(throws: WalletProblem.wordsOfAnother) { try await live.changePassword(to: "another one", proof: .words(Array(repeating: "abandon", count: 11) + ["about"])) }
        try await live.changePassword(to: "another one", proof: .words(words))
        await #expect(throws: WalletProblem.wrongPassword) { try await live.unlock(.password("a brand new one")) }
        try await live.unlock(.password("another one"))
        // The faces on the phone changed: the way on is in Settings, and the words still work.
        store.face = 2
        await #expect(throws: WalletProblem.needsFace) { try await live.backupWords(.faceID) }
        #expect(live.lacksFace)
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.changePassword(to: "a fourth one", proof: .faceID) }
        try await live.changePassword(to: "a fourth one", proof: .words(words))
    }

    /// A coin without art would show a letter in its place.
    @Test func everyCoinHasItsIcon() {
        for coin in CoinTable.all { #expect(UIImage(named: "coin-\(coin.id.lowercased())") != nil, "\(coin.id)") }
    }

    // MARK: Numbers on screen

    @Test func theListIsWhatTheEngineRead() async throws {
        let live = try await opened([PretendNetwork.usdcNear: 7_000_000, PretendNetwork.usdcBase: 5_250_001, PretendNetwork.eth: 1_000_000_000_000_000_001])
        let snapshot = try await live.snapshot()
        #expect(snapshot.coins.count == 25 && Set(snapshot.coins.map(\.id)).count == 25)
        let usdc = try #require(snapshot.coins.first { $0.id == "USDC" }), eth = try #require(snapshot.coins.first { $0.id == "ETH" })
        #expect(usdc.balance == dec("12.250001") && usdc.price == 1 && usdc.dayChange?.rounded(4, .plain) == dec("0.001") && usdc.hasChart && usdc.isDollar && usdc.isOffered)
        #expect(eth.balance == dec("1.000000000000000001") && eth.price == 2000 && eth.dayChange == dec("0.25") && eth.hasChart)
        #expect(eth.networks.map(\.name) == ["Ethereum", "Base", "Arbitrum", "Optimism"])
        #expect(snapshot.coins.first { $0.id == "BTC" }?.networks.map(\.id) == ["btc"])
        #expect(live.lastSnapshot == snapshot)
    }

    /// Kraken only adds the chart and the day. Without it a dollar coin is worth what it was.
    @Test func dollarCoinsHaveADayAndAChart() async throws {
        net.silent = ["api.kraken.com"]
        let live = try await opened([PretendNetwork.usdcNear: 7_000_000])
        let usdc = try #require(try await live.snapshot().coins.first { $0.id == "USDC" })
        #expect(usdc.price == 1 && usdc.balance == 7 && usdc.dayChange == nil && usdc.hasChart)
        await #expect(throws: WalletProblem.offline) { try await live.chart(coin: "USDC", range: .day) }
        net.silent = []
        #expect(try await live.chart(coin: "USDC", range: .day).map(\.price) == [dec("1.0002"), dec("1.001")])
    }

    @Test func everyNetworkHasItsLogo() {
        for network in Network.allCases { #expect(UIImage(named: NetworkIcon.file(network.rawValue)) != nil, "\(network)") }
    }

    /// Held, but not one of the app's coins: its own name, and only a swap out of it.
    @Test func aStrangerShowsUnderItsOwnName() async throws {
        net.assets["nep141:usdc.gnosis"] = .init(symbol: "USDC", chain: "gnosis", decimals: 6, price: 1, contract: nil)
        let live = try await opened(["nep141:usdc.gnosis": 3_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000])
        let stranger = try #require(live.lastSnapshot?.coins.first { $0.id == "nep141:usdc.gnosis" })
        #expect(stranger.name == "USDC on gnosis" && stranger.balance == 3 && !stranger.isOffered && stranger.networks.isEmpty)
        let quote = try await live.swapQuote(swap(3, "nep141:usdc.gnosis"))
        _ = try await live.swap(quote, approval: .faceID)
        #expect(signed == [.object(["nep141:usdc.gnosis": "3000000"])])
        // Its move is its own, and not the app's USD Coin.
        #expect(try await live.activity(coin: "USDC").isEmpty)
        #expect(try await live.activity(coin: "nep141:usdc.gnosis").count == 1)
    }

    @Test func aFailedReadKeepsTheLastNumbersAndTheirAge() async throws {
        let live = try await opened(), good = try #require(live.lastSnapshot)
        net.now += 3600
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        await #expect(throws: WalletProblem.offline) { try await live.snapshot() }
        #expect(live.lastSnapshot == good)
        // Also the next time the app starts.
        let next = try await start()
        #expect(next.lastSnapshot?.coins == good.coins && next.lastSnapshot?.readAt == good.readAt)
        await #expect(throws: WalletProblem.offline) { try await next.snapshot() }
    }

    /// NEAR answered and the prices did not. USDC would count as nothing, so it is not a good read.
    @Test func aReadThatLostAPriceIsNotShownAsLessMoney() async throws {
        let good = try #require(try await opened([PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000]).lastSnapshot)
        net.silent = ["tokens"]
        let next = try await start()
        await #expect(throws: WalletProblem.offline) { try await next.snapshot() }
        #expect(next.lastSnapshot?.coins == good.coins)
        #expect(try await start().lastSnapshot?.coins == good.coins)
        // Hyperliquid silent: 1Click's list still has every price, and only the day's change is missing.
        net.silent = ["api.hyperliquid.xyz"]
        let eth = try #require(try await next.snapshot().coins.first { $0.id == "ETH" })
        #expect(eth.price == 2000 && eth.dayChange == nil)
    }

    /// Anybody can drop a worthless token into an account. With Hyperliquid silent, it must not stop the balance.
    @Test func aTokenNobodyListsDoesNotStopTheBalance() async throws {
        let live = try await opened([PretendNetwork.usdcNear: 100_000_000, "nep141:free-money.near": 5_000_000])
        #expect(live.lastSnapshot?.coins.contains { $0.id == "nep141:free-money.near" } == false)
        net.silent = ["api.hyperliquid.xyz"]
        net.holdings[PretendNetwork.usdcNear] = 70_000_000
        #expect(try await balance("USDC", live) == 70)
    }

    @Test func withNothingToFallBackOnAnAmountShowsWithoutAPrice() async throws {
        _ = try await vault().restore(phrase: phrase, password: password)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
        net.silent = ["tokens"]
        let usdc = try #require(try await start().snapshot().coins.first { $0.id == "USDC" })
        #expect(usdc.balance == 100 && usdc.price == nil && usdc.value == nil)
    }

    @Test func chartsComeForEveryRange() async throws {
        let live = try await opened()
        for range in WalletChartRange.allCases {
            let points = try await live.chart(coin: "ETH", range: range)
            #expect(points.map(\.price) == [dec("1999.5"), 2000] && points[0].date < points[1].date)
        }
        net.silent = ["api.hyperliquid.xyz"]
        await #expect(throws: WalletProblem.offline) { try await live.chart(coin: "ETH", range: .day) }
    }

    // MARK: What is approved is what is signed

    @Test func aSwapSignsTheNumbersOnScreen() async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap(dec("10.123456")))
        #expect(quote.request == swap(dec("10.123456")) && quote.get == dec("0.0050516045") && quote.minimum == dec("0.0050263464775"))
        #expect(try #require(quote.fee) > 0)
        let sent = try await live.swap(quote, approval: .faceID)
        #expect(signed == [.object([PretendNetwork.usdcNear: "10123456"])])
        #expect(sent.kind == .swap(paid: dec("10.123456"), from: "USDC", got: quote.get, to: "ETH"))
        let order = try #require(net.quotes[net.submitted[0]["intents"]!.list![0]["receiver_id"]!.text!]?["quote"])
        #expect(Amount(units: try #require(order["minAmountOut"]?.units), decimals: 18).decimal >= quote.minimum)

        var states: [WalletActivity.Status] = []
        for await next in live.updates(to: sent) {
            states.append(next.status)
            net.settle()
        }
        #expect(states.first == .moving && states.last == .done && !states.contains(.checking))
        #expect(try await balance("USDC", live) == dec("89.876544"))
        #expect(try await balance("ETH", live) == quote.get)
    }

    /// Max on a coin held in several places with different decimals, and on one with 24 of them.
    @Test func maxLeavesNothingBehind() async throws {
        let binance = "nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near"
        net.assets[binance] = .init(symbol: "USDC", chain: "bsc", decimals: 18, price: 1, contract: nil)
        let live = try await opened([
            PretendNetwork.usdcNear: 7_123_457, PretendNetwork.usdcBase: 5_000_001, binance: 3_000_000_000_000_000_007,
            PretendNetwork.near: 3_141_592_653_589_793_238_462_643,
        ])
        let usdc = try #require(live.lastSnapshot?.coins.first { $0.id == "USDC" })
        #expect(usdc.balance == dec("15.123458000000000007"))
        for coin in ["USDC", "NEAR"] {
            let shown = try #require(live.lastSnapshot?.coins.first { $0.id == coin }), entry = AmountEntry(decimals: shown.decimals, unit: shown.symbol)
            entry.take(percent: 100, of: shown.balance)
            let quote = try await live.swapQuote(swap(entry.amount, coin))
            #expect(quote.request.pay == shown.balance)
            _ = try await live.swap(quote, approval: .faceID)
        }
        #expect(net.holdings.values.allSatisfy { $0 == 0 })
        #expect(net.submitted.count == 4)
    }

    /// The balance grew after the number on screen was read. Only that number is spent.
    @Test func moneyThatArrivedSinceIsNotSpent() async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap(100))
        net.holdings[PretendNetwork.usdcNear] = 250_000_000
        _ = try await live.swap(quote, approval: .faceID)
        #expect(net.holdings[PretendNetwork.usdcNear] == 150_000_000)
    }

    @Test func aWorsePriceStopsShowsTheNewOneAndSignsNothing() async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap())
        net.loss = 0.02
        await #expect(throws: WalletProblem.priceMoved) { try await live.swap(quote, approval: .faceID) }
        #expect(submits == 0)
        #expect(try await live.activity(coin: "USDC").isEmpty)
        let next = try await live.swapQuote(swap())
        #expect(next.get < quote.minimum)
        #expect(try await live.swap(next, approval: .faceID).status == .moving)
        #expect(submits == 1)
    }

    @Test func aSendShowsTheAddressAndAmountThatAreSigned() async throws {
        let live = try await opened()
        let quote = try await live.sendQuote(send(dec("25.5"), to: "  \(friend)\n"))
        #expect(quote.request == send(dec("25.5")))
        #expect(quote.fee == dec("0.051") && quote.arrives == dec("25.449") && quote.minimum == dec("25.321755"))
        let sent = try await live.send(quote, approval: .faceID)
        #expect(sent.kind == .sent(dec("25.5"), coin: "USDC", to: friend, network: base))
        #expect(sent.status == .moving && sent.arrived == nil, "\(sent)")
        let order = try #require(net.quotes[net.submitted[0]["intents"]!.list![0]["receiver_id"]!.text!]?["quoteRequest"])
        #expect(order["recipient"] == .string(friend) && order["amount"] == "25500000")
        net.settle()
        var last = sent
        for await next in live.updates(to: sent) { last = next }
        #expect(last.status == .done && last.arrived == dec("25.449"), "\(last)")
    }

    // MARK: Never twice

    @Test func tappingTwiceSendsOnce() async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap())
        async let first = live.swap(quote, approval: .faceID)
        async let second = live.swap(quote, approval: .faceID)
        async let third = live.swap(quote, approval: .password(password))
        let ids = try await [first.id, second.id, third.id]
        #expect(Set(ids).count == 1 && submits == 1 && net.submitted.count == 1)
        #expect(try await live.swap(quote, approval: .faceID).id == ids[0])
        #expect(submits == 1 && net.holdings[PretendNetwork.usdcNear] == 90_000_000)
        #expect(try await live.activity(coin: "USDC").count == 1)

        let send = try await live.sendQuote(send())
        async let one = live.send(send, approval: .faceID)
        async let two = live.send(send, approval: .faceID)
        #expect(try await one.id == two.id && submits == 2)
    }

    /// The submit got no answer. Not the same button, nor a new price for the same thing, sends it again.
    @Test(arguments: [PretendNetwork.Submit.lost, .acceptedButSilent, .refused])
    func aRetryAfterALostAnswerSendsNothing(_ submit: PretendNetwork.Submit) async throws {
        let live = try await opened()
        let quote = try await live.swapQuote(swap())
        net.submit = submit
        net.silent = ["status"]
        let sent = try await live.swap(quote, approval: .faceID)
        #expect(sent.status == .checking && submits == 1)
        net.submit = .accepted
        #expect(try await live.swap(quote, approval: .faceID).id == sent.id)
        let again = try await live.swapQuote(swap())
        await #expect { try await live.swap(again, approval: .faceID) } throws: { if case .stillChecking? = $0 as? WalletProblem { true } else { false } }
        let elsewhere = try await live.sendQuote(send())
        await #expect { try await live.send(elsewhere, approval: .faceID) } throws: { if case .stillChecking? = $0 as? WalletProblem { true } else { false } }
        #expect(submits == 1)
    }

    /// The app dies with the transfer signed and handed over, and the answer on its way back.
    @Test func beingKilledBeforeTheAnswerSendsOnce() async throws {
        let first = try await opened()
        let quote = try await first.swapQuote(swap()), gate = Gate()
        net.slow["submit-intent"] = gate
        let doomed = Task { try await first.swap(quote, approval: .faceID) }
        await gate.arrival()

        let second = try await start()
        try await second.unlock(.faceID)
        let found = try await second.activity(coin: "USDC")
        #expect(found.count == 1 && found[0].status == .checking)
        #expect(found[0].kind == .swap(paid: 10, from: "USDC", got: quote.get, to: "ETH"))
        net.settle()
        var last = found[0]
        for await next in second.updates(to: found[0]) { last = next }
        #expect(last.status == .done)
        #expect(submits == 1 && net.submitted.count == 1)
        #expect(try await balance("USDC", second) == 90)
        await gate.open()
        _ = try await doomed.value
    }

    /// The app dies with the transfer signed and written down, and never handed over.
    @Test func beingKilledBeforeItWasSentLeavesTheMoneyAndSaysSo() async throws {
        let first = try await opened()
        net.submit = .lost
        _ = try await first.swap(try await first.swapQuote(swap()), approval: .faceID)
        net.submit = .accepted

        let second = try await start()
        _ = try await second.snapshot()
        #expect(try await second.activity(coin: "USDC").first?.status == .checking)
        await #expect { try await second.swap(try await second.swapQuote(swap()), approval: .faceID) } throws: { if case .stillChecking? = $0 as? WalletProblem { true } else { false } }
        net.now += 211
        let entry = try #require(try await second.activity(coin: "USDC").first)
        var last = entry
        for await next in second.updates(to: entry) { last = next }
        #expect(last.status == .neverLeft && last.back == 10)
        #expect(net.submitted.isEmpty)
        #expect(try await balance("USDC", second) == 100)
        _ = try await second.swap(try await second.swapQuote(swap()), approval: .faceID)
        #expect(net.submitted.count == 1)
    }

    // MARK: What it says

    @Test func nothingIsCalledFailedOnceItWasSent() async throws {
        for submit in [PretendNetwork.Submit.lost, .acceptedButSilent, .refused] {
            net.submit = submit
            let live = try await LiveWallet(net.wallet(Vault(store: MemoryStore(), suite: freshSuite())))
            try await live.restore(words: phrase.split(separator: " ").map(String.init), password: password)
            net.holdings = [PretendNetwork.usdcNear: 100_000_000]
            _ = try await live.snapshot()
            net.silent = ["status"]
            #expect(try await live.send(try await live.sendQuote(send()), approval: .faceID).status == .checking)
            net.silent = []
        }
    }

    @Test func everyRefusalSaysWhy() async throws {
        let live = try await opened()
        func refused(_ problem: WalletProblem, _ ask: () async throws -> Void) async { await #expect(throws: problem) { try await ask() } }
        await refused(.notEnough(100)) { _ = try await live.swapQuote(swap(101)) }
        await refused(.badAddress) { _ = try await live.sendQuote(send(to: "0xB9Dbe955A7384beFB90E42860B754a02102B7a00")) }
        await refused(.badAddress) { _ = try await live.sendQuote(send(to: "nobody-has-this.near", on: .near)) }
        await refused(.coinAddress) { _ = try await live.sendQuote(send(to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")) }
        await refused(.cannotSendThere) { _ = try await live.sendQuote(send(to: "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa", on: .xrp)) }
        net.depositAddresses = ["0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97"]
        let own = try await live.deposit(coin: "USDC", network: base)
        await refused(.ownAddress) { _ = try await live.sendQuote(send(to: own.address)) }
        net.loss = 0.04
        await #expect { _ = try await live.swapQuote(swap()) } throws: {
            guard case .tooCostly(let share)? = $0 as? WalletProblem else { return false }
            return abs(share - dec("0.04")) < dec("0.000001")
        }
        net.loss = 0.002
        net.refusal = "Amount is too low for bridge, try at least 301509"
        await refused(.belowMinimum(dec("0.301509"))) { _ = try await live.sendQuote(send(dec("0.2"))) }
        net.refusal = "Amount is too low for bridge, try at least soon"
        await refused(.belowMinimum(nil)) { _ = try await live.sendQuote(send(dec("0.2"))) }
        net.refusal = "No liquidity available"
        await refused(.noPrice) { _ = try await live.swapQuote(swap()) }
        net.refusal = nil
        net.tamper = { $0.setting(["quote", "amountOut"], to: "999999999999999999999") }
        await refused(.notTrusted) { _ = try await live.swapQuote(swap()) }
        net.tamper = { $0 }
        net.bend = { $0.setting(["timestamp"], to: "2020-01-01T00:00:00.000Z") }
        await refused(.wrongClock) { _ = try await live.swapQuote(swap()) }
        net.bend = { $0 }
        net.silent = ["1click.chaindefuser.com"]
        await refused(.silent("NEAR Intents")) { _ = try await live.swapQuote(swap()) }
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        await refused(.silent("NEAR")) { _ = try await live.swapQuote(swap()) }
        net.silent = []
        net.refusal = "Quoting for this pair is not available"
        await refused(.paused("Base")) { _ = try await live.sendQuote(send()) }
        // Every coin is inside NEAR Intents, so a swap knows of no network.
        await refused(.noPrice) { _ = try await live.swapQuote(swap()) }
        #expect(submits == 0)
    }

    /// Whoever has no network looks at the phone, and not at a service.
    @Test func aPhoneWithoutANetworkIsToldSo() {
        let silent = HTTP.NoAnswer(service: .intents)
        #expect(WalletProblem(silent, hasNoNetwork: true) == .noNetwork && WalletProblem(silent, hasNoNetwork: false) == .silent("NEAR Intents"))
        #expect(WalletProblem(HTTP.NoAnswer(), hasNoNetwork: false) == .offline && WalletProblem(NearRPC.Problem.unreadable, hasNoNetwork: true) == .noNetwork)
        #expect(WalletProblem(SpendProblem.noPrice, hasNoNetwork: true) == .noPrice)
    }

    @Test func aMoveThatCannotBeWrittenDownIsNotSent() async throws {
        _ = try await vault().restore(phrase: phrase, password: password)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o500])
        let live = try await start()
        _ = try await live.snapshot()
        await #expect(throws: WalletProblem.notSaved) { try await live.swap(try await live.swapQuote(swap()), approval: .faceID) }
        #expect(submits == 0)
    }

    @Test func aQuoteFromAnotherTimeIsAskedForAgain() async throws {
        let live = try await opened(), quote = try await live.swapQuote(swap()), next = try await start()
        _ = try await next.snapshot()
        await #expect(throws: WalletProblem.quoteExpired) { try await next.swap(quote, approval: .faceID) }
        #expect(submits == 0)
    }

    /// Every state the engine knows, and the words it becomes.
    @Test func everyStateHasItsOwnWord() throws {
        let now = net.now, ten = Amount(units: 10_000_000, decimals: 6), eth = Amount(units: 4_990_000_000_000_000, decimals: 18)
        func leg(_ state: Activity.State, out: Amount? = nil, received: Amount? = nil, refunded: Amount? = nil) -> Activity.Leg {
            .init(address: "a", out: out ?? ten, deadline: now, state: state, received: received, refunded: refunded)
        }
        func entry(_ kind: Activity.Kind, _ legs: [Activity.Leg], out: Amount? = nil) -> Activity {
            Activity(
                id: UUID(), account: "me", kind: kind, date: now, out: .init(symbol: "USDC", amount: out ?? ten),
                into: .init(symbol: kind == .swap ? "ETH" : "USDC", amount: kind == .swap ? eth : ten),
                network: kind == .swap ? nil : .base, recipient: kind == .send ? friend : nil, legs: legs
            )
        }
        func shown(_ kind: Activity.Kind, _ state: Activity.State) -> WalletActivity.Status? { WalletActivity(entry(kind, [leg(state)]))?.status }
        #expect(shown(.swap, .checking) == .checking && shown(.swap, .moving) == .moving && shown(.swap, .done) == .done)
        #expect(shown(.swap, .returned) == .refunded && shown(.swap, .held) == .held && shown(.swap, .neverLeft) == .neverLeft)
        // An address nobody has paid is not something that happened.
        #expect(WalletActivity(entry(.deposit, [leg(.waiting)])) == nil && WalletActivity(entry(.deposit, [leg(.expired)])) == nil)
        // On its way in, and nobody has said how much.
        #expect(WalletActivity(entry(.deposit, [leg(.moving)]))?.kind == .received(nil, coin: "USDC"))
        #expect(WalletActivity(entry(.deposit, [leg(.done)]))?.kind == .received(10, coin: "USDC"))
        let short = WalletActivity(entry(.deposit, [leg(.short, received: Amount(units: 4_000_000, decimals: 6))]))
        #expect(short?.status == .short(missing: 6, until: now) && short?.kind == .received(4, coin: "USDC"))
        // Two parts with two ends: the screen says how much came back.
        let half = Amount(units: 4_000_000, decimals: 6), rest = Amount(units: 6_000_000, decimals: 6)
        let mixed = WalletActivity(entry(.swap, [leg(.done, out: rest, received: eth), leg(.returned, out: half, refunded: half)]))
        #expect(mixed?.status == .refunded && mixed?.back == 4 && mixed?.arrived == dec("0.00499"))
        let dead = WalletActivity(entry(.swap, [leg(.done, out: rest, received: eth), leg(.neverLeft, out: half)]))
        #expect(dead?.status == .neverLeft && dead?.back == 4 && dead?.arrived == dec("0.00499"))
        let open = WalletActivity(entry(.swap, [leg(.done, out: rest, received: eth), leg(.moving, out: half)]))
        #expect(open?.status == .moving && open?.arrived == nil && open?.back == nil)
    }

    // MARK: Receiving

    @Test func aOneTimeAddressComesWithItsRules() async throws {
        let live = try await opened()
        let place = try await live.deposit(coin: "USDC", network: base)
        #expect(place.address == friend && place.memo == nil && place.minimum == dec("0.16") && place.came == nil)
        #expect(place.life == .once(until: net.now + 24 * 3600))
        net.report(place.address, "INCOMPLETE_DEPOSIT", ["depositedAmount": "100000"])
        let short = try await live.deposit(coin: "USDC", network: base)
        #expect(short.address == place.address && short.came == dec("0.1") && short.minimum == dec("0.06"))
    }

    /// On Stellar the memo is half of the address.
    @Test func aMemoIsNeverLeftOut() async throws {
        let live = try await opened(), stellar = WalletNetwork(.stellar)
        let place = try await live.deposit(coin: "XLM", network: stellar)
        #expect(place.memo == PretendNetwork.memo && place.address == NetworkTests.good.last?.1)
        net.memoIsMissing = true
        net.now += 23 * 3600
        await #expect(throws: WalletProblem.notTrusted) { try await live.deposit(coin: "XLM", network: stellar) }
    }

    @Test func moneyIsSeenComingIn() async throws {
        let live = try await opened()
        let place = try await live.deposit(coin: "USDC", network: base)
        #expect(try await live.activity(coin: "USDC").isEmpty)
        net.now += 3600
        net.report(place.address, "PROCESSING")
        var seen: [WalletActivity] = []
        for await next in live.arrivals(at: place) {
            seen.append(next)
            net.report(place.address, "SUCCESS", ["amountOut": "25000000", "depositedAmount": "25000000"])
        }
        #expect(seen.map(\.status) == [.moving, .done])
        #expect(seen.map(\.kind) == [.received(nil, coin: "USDC"), .received(25, coin: "USDC")])
        // It happened when the money came, not when the address was shown.
        #expect(try #require(seen.last).date >= net.now - 60)
        #expect(try await live.activity(coin: "USDC").map(\.status) == [.done])
    }

    @Test func nearIsBroughtInOnceHoweverOftenItIsTapped() async throws {
        let live = try await opened(), near = WalletNetwork(.near), account = WalletKey.sample.accountId
        let empty = try await live.deposit(coin: "NEAR", network: near)
        #expect(empty.address == account && empty.life == .permanent(waiting: 0) && empty.minimum == dec("0.17"))
        net.accounts[account] = Amount("3.15", decimals: 24)!.units
        #expect(try await live.snapshot().waitingNear == 3)
        let place = try await live.deposit(coin: "NEAR", network: near)
        #expect(place.life == .permanent(waiting: 3))
        async let one = live.bringIn(place, approval: .faceID)
        async let two = live.bringIn(place, approval: .faceID)
        let ids = try await [one.id, two.id]
        #expect(ids[0] == ids[1] && Set(net.broadcasts).count == 1)
        #expect(try await live.activity(coin: "NEAR").map(\.kind) == [.received(3, coin: "NEAR")])
        // Also after the sheet was closed and opened again, with nobody knowing yet.
        #expect(try await live.bringIn(place, approval: .faceID).id == ids[0])
        #expect(Set(net.broadcasts).count == 1)
    }

    /// Unpaid addresses are asked about every 10 seconds while fresh, and then once a minute. Money on its way is asked about on every one.
    @Test func unpaidAddressesAreNotAskedAboutAllTheTime() async throws {
        let live = try await opened()
        _ = try await live.deposit(coin: "USDC", network: base)
        func asked() -> Int { net.sent.filter { $0 == "status" }.count }
        let before = asked()
        for _ in 0..<8 {
            _ = try await live.snapshot()
            try await Task.sleep(for: .milliseconds(60))
        }
        #expect((1...3).contains(asked() - before))
        _ = try await live.swap(try await live.swapQuote(swap()), approval: .faceID)
        let sent = asked()
        for _ in 0..<4 {
            _ = try await live.snapshot()
            try await Task.sleep(for: .milliseconds(60))
        }
        #expect(asked() - sent >= 4)
    }

    /// A wallet that cannot see whether NEAR is waiting does not say there is none.
    @Test func waitingNearThatCannotBeReadIsNotZero() async throws {
        let live = try await opened()
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        #expect(try await live.snapshot().waitingNear == 3)
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        await #expect(throws: WalletProblem.offline) { try await live.deposit(coin: "NEAR", network: WalletNetwork(.near)) }
        #expect(live.lastSnapshot?.waitingNear == 3)
    }

    @Test func anAddressNarrowsTheNetworks() async throws {
        let live = try await opened()
        #expect(live.networks(for: friend).map(\.id) == ["eth", "base", "arb", "op", "pol", "avax", "bsc"])
        #expect(live.networks(for: "root.near").map(\.id) == ["near"])
        let ripple = live.networks(for: "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa")
        #expect(ripple.map(\.id) == ["xrp"] && ripple.allSatisfy { !$0.canSend })
        #expect(live.networks(for: "hello").isEmpty)
    }
}
