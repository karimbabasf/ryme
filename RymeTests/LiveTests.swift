import Foundation
import Testing
import WalletCore
@testable import Ryme

/// The real 1Click, NEAR, Hyperliquid and Kraken, asked only questions: dry quotes and reads, for accounts nobody holds. Off
/// unless asked for, because it needs a network and takes minutes:
///
///   TEST_RUNNER_RYME_LIVE=1 xcodebuild test -project Ryme.xcodeproj -scheme Ryme -destination '...' -only-testing:RymeTests/LiveTests
@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1"))
struct LiveTests {
    let oneClick = OneClick()
    let account: String

    init() throws { account = try WalletKey.random().accountId }

    /// About this many dollars of an asset, in its own units.
    private func worth(_ dollars: Double, _ id: String, _ tokens: [String: Token]) throws -> UInt128 {
        let token = try #require(tokens[id], "\(id)"), price = try #require(token.price, "\(id) has no price")
        return try #require(Amount(String(format: "%.12f", dollars / price), decimals: token.decimals)).units
    }

    private func listed() async throws -> [String: Token] { Dictionary(uniqueKeysWithValues: try await oneClick.tokens().map { ($0.id, $0) }) }

    private func ask(_ origin: String, _ destination: String, _ units: UInt128, to: String? = nil) async throws -> Quote {
        try await Task.sleep(for: .milliseconds(150))
        return try await oneClick.quote(QuoteRequest(
            dry: true, origin: origin, destination: destination, units: units, slippage: 50, recipient: to ?? account, to: to == nil ? .balance : .destination,
            refundTo: account, deadline: Date() + 600
        ))
    }

    @Test func everyAssetInTheTableIsListedAsTheTableSays() async throws {
        let tokens = try await listed()
        for coin in CoinTable.all {
            for asset in coin.assets {
                let token = try #require(tokens[asset.id], "\(coin.symbol) \(asset.id) is gone")
                #expect(token.decimals == asset.decimals && token.blockchain == asset.network.rawValue, "\(asset.id)")
                #expect(!token.symbol.uppercased().contains("DEPRECATED"), "\(asset.id)")
            }
        }
    }

    @Test func everyCoinHasAPriceAndEveryChartHasPoints() async throws {
        let sheet = try await Ryme.Wallet(.init(vault: emptyWallet(), store: .init(file: scratch()), sheet: scratch())).balances()
        #expect(sheet.coins.count == 25 && sheet.coins.allSatisfy { $0.price != nil && $0.amount?.isZero == true })
        let prices = Hyperliquid()
        for coin in CoinTable.all where coin.market != nil {
            #expect(try await prices.chart(coin, .day).count > 60, "\(coin.symbol)")
            try await Task.sleep(for: .milliseconds(150))
        }
        for span in ChartSpan.allCases { #expect(try await prices.chart(#require(CoinTable.coin("ETH")), span).count >= 55, "\(span)") }
        // The dollar coins come from Kraken, which wants a second between asks.
        for pair in CoinTable.all.compactMap(\.dollarPair) {
            for span in ChartSpan.allCases {
                #expect(try await Kraken().chart(pair, span).count >= 55, "\(pair) \(span)")
                try await Task.sleep(for: .seconds(1))
            }
            let change = try #require(await Kraken().markets([pair])[pair]?.change, "\(pair)")
            #expect(abs(change) < 0.02, "\(pair)")
        }
    }

    /// $50 each way. Every quote's signature is checked against the key in the app on the way in.
    @Test func everyCoinCanBeBoughtAndSoldWithinTheLimit() async throws {
        let tokens = try await listed(), usdc = try #require(CoinTable.coin("USDC")).receives
        for coin in CoinTable.all where coin.symbol != "USDC" {
            for (from, into) in [(usdc, coin.receives), (coin.receives, usdc)] {
                let quote = try await ask(from, into, worth(50, from, tokens))
                let loss = try #require(Offer.loss([quote]), "\(coin.symbol)")
                print("LIVE swap \(from == usdc ? "buy" : "sell") \(coin.symbol) loses \(String(format: "%.2f%%", loss * 100))")
                #expect(loss <= Offer.mostLoss, "\(coin.symbol)")
            }
        }
    }

    /// 1Click keeps half of what is asked for. Its docs say an app without a key keeps it all, so this shows which is true today.
    @Test func rymeGetsItsShareAndNobodyElsePaysMore() async throws {
        let tokens = try await listed(), fee = Fee(account: String(repeating: "b", count: 64))
        let usdc = try #require(CoinTable.coin("USDC")).receives
        for symbol in ["BTC", "ETH", "SOL", "NEAR", "USDT"] {
            let into = try #require(CoinTable.coin(symbol)).receives
            var request = QuoteRequest(
                dry: true, origin: usdc, destination: into, units: try worth(100, usdc, tokens), slippage: 50, recipient: account, refundTo: account, deadline: Date() + 600
            )
            let without = try await oneClick.quote(request)
            request.fee = fee
            let with = try await oneClick.quote(request)
            let costs = (1 - Double(with.unitsOut) / Double(without.unitsOut)) * 10_000
            print("LIVE fee \(symbol): Ryme gets \(with.share) of \(fee.asked), the swap costs \(String(format: "%.1f", costs)) more")
            #expect(with.share == fee.share && costs < 60, "\(symbol)")
            try await Task.sleep(for: .milliseconds(300))
        }
    }

    @Test func everyNetworkTakesADeposit() async throws {
        for coin in CoinTable.all {
            for asset in coin.assets where asset.isOffered && asset.id != NearDeposit.asset {
                let least = try await Deposit.least(asset.decimals) { units in
                    try await Task.sleep(for: .milliseconds(150))
                    _ = try await oneClick.quote(Deposit.request(asset, units, account: account, ends: Date() + 86_400, dry: true))
                }
                print("LIVE deposit \(coin.symbol) on \(asset.network.rawValue) from \(Amount(units: least, decimals: asset.decimals).text)")
            }
        }
    }

    @Test func everySendableNetworkTakesASend() async throws {
        let tokens = try await listed()
        for coin in CoinTable.all {
            for network in coin.sendNetworks {
                let asset = try #require(coin.asset(on: network)), isEVM = [.eth, .base, .arb, .op, .pol, .avax, .bsc].contains(network)
                let to = network == .near ? "root.near" : try #require(NetworkTests.good.first { $0.0 == (isEVM ? .base : network) }).1
                let quote = try await ask(asset.id, asset.id, worth(50, asset.id, tokens), to: to)
                let loss = try #require(Offer.loss([quote]))
                print("LIVE send \(coin.symbol) on \(network.rawValue) loses \(String(format: "%.2f%%", loss * 100))")
                #expect(loss <= Offer.mostLoss, "\(coin.symbol) on \(network)")
            }
        }
    }

    /// Finished swaps of strangers, named in Gem's public test data.
    @Test func finishedSwapsReadTheWayTheAppExpects() async throws {
        let done = try await oneClick.status(of: "0x5d4A8B7d32f42C6a1aFC0a55867ad17C2278e86C", memo: nil)
        #expect(done.stage == .done && done.unitsOut == 101_438_912)
        #expect(Ryme.Network.ltc.page(try #require(done.payout))?.host() == "blockchair.com")
        #expect(done.settlements.count == 2 && done.origins.count == 1 && done.payouts == [done.payout!])
        #expect(done.settlements.allSatisfy { Ryme.Network.near.page($0) != nil })
        let back = try await oneClick.status(of: "TTn2J8KGDdfjj27d8bAuKgB3Z4hvbyZbdD", memo: nil)
        #expect(back.stage == .refunded && back.refunded == 42_979_289 && back.deposited == 43_269_289)
        #expect(try await oneClick.status(of: String(repeating: "b", count: 64), memo: nil).stage == .waiting)
    }

    @Test func nearAnswersWhatTheProofsNeed() async throws {
        let ledger = Ledger(), salt = try await ledger.salt(), block = try await ledger.rpc.finalBlock()
        #expect(abs(block.time.timeIntervalSinceNow) < 30)
        #expect(try await ledger.accepts(salt: salt, at: block.hash))
        #expect(try await ledger.accepts(salt: Data([0xE1, 0x10, 0xF3, 0x17]), at: block.hash) == false)
        #expect(try await ledger.hasRun(Nonce.fresh(salt: salt, deadline: Date() + 60), for: account, at: block.hash) == false)
        #expect(try await ledger.rpc.account("root.near") != nil)
        #expect(try await ledger.rpc.account("no-such-account-xyz-123.near") == nil)
        #expect(try await NearDeposit.waiting(ledger.rpc, account) == nil)
    }

    /// The plan's numbers: a quote in under 1 s and the balance in under 1.5 s, at p95.
    @Test func itIsFastEnough() async throws {
        let usdc = try #require(CoinTable.coin("USDC")).receives, clock = ContinuousClock()
        let wallet = Ryme.Wallet(.init(vault: try await emptyWallet(), store: .init(file: scratch()), sheet: scratch()))
        var quotes: [Duration] = [], balances: [Duration] = []
        for _ in 0..<20 {
            quotes.append(try await clock.measure { _ = try await ask(usdc, "nep141:eth.omft.near", 50_000_000) } - .milliseconds(150))
            balances.append(try await clock.measure { _ = try await wallet.balances() })
        }
        print("LIVE quote p50 \(quotes.sorted()[10]) p95 \(quotes.sorted()[18]), balance p50 \(balances.sorted()[10]) p95 \(balances.sorted()[18])")
        #expect(quotes.sorted()[18] < .seconds(1))
        #expect(balances.sorted()[18] < .seconds(1.5))
    }

    private func scratch() -> URL { .temporaryDirectory.appending(path: UUID().uuidString).appending(path: "file.json") }

    private func emptyWallet() async throws -> Vault {
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.create(password: password)
        return vault
    }
}
