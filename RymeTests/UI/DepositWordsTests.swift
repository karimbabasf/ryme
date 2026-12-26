import Foundation
import Testing
@testable import Ryme

@MainActor
struct DepositWordsTests {
    private static let end = Date(timeIntervalSince1970: 1_798_000_000)

    private func words(_ symbol: String, on place: Network, least: Decimal? = 2, life: WalletDeposit.Life = .once(until: end), memo: String? = nil, arrival: WalletActivity? = nil) throws -> DepositWords {
        let coin = try WalletCoin(#require(CoinTable.coin(symbol))), network = WalletNetwork(place)
        return DepositWords(deposit: WalletDeposit(coin: coin.id, network: network, address: "the-address", memo: memo, minimum: least, life: life), coin: coin, arrival: arrival)
    }

    @Test func theFirstSentenceHasTheLeastAndThatItWorksOnce() throws {
        #expect(try words("USDC", on: .base).rule == "Only send USDC on the Base network, at least 2 USDC. Anything else can be lost. This address works once, so don't save it.")
        #expect(try words("USDC", on: .base, least: nil).rule == "Only send USDC on the Base network. Anything else can be lost. This address works once, so don't save it.")
        // The wallet's own address may be saved.
        #expect(try words("NEAR", on: .near, least: nil, life: .permanent(waiting: 0)).rule == "Only send NEAR on the NEAR network. Anything else can be lost.")
    }

    /// From what each network can do, so a coin that learns to leave loses the line by itself.
    @Test func aCoinThatCannotLeaveSaysSo() throws {
        for coin in CoinTable.all {
            let network = try #require(coin.receiveNetworks.first), line = try words(coin.symbol, on: network).staysIn
            #expect((line == nil) == !coin.sendNetworks.isEmpty, "\(coin.symbol): \(line ?? "nothing")")
        }
        #expect(try words("XRP", on: .xrp).staysIn == "You can swap XRP here, but not send it out yet.")
    }

    @Test func whatIsSharedSaysWhatItIs() throws {
        let shared = try words("USDC", on: .base).shared, when = Self.end.formatted(.dateTime.weekday(.wide).hour().minute().timeZone())
        #expect(shared == "the-address\n\nOnly USDC on the Base network, at least 2 USDC. The address works once, until \(when).")
        #expect(try words("XLM", on: .stellar, memo: "77").shared.hasPrefix("the-address\nMemo: 77\nUse both. Without the memo the money is lost.\n\nOnly XLM on the Stellar network"))
        #expect(try words("NEAR", on: .near, least: nil, life: .permanent(waiting: 0)).shared == "the-address\n\nOnly NEAR on the NEAR network.")
    }

    @Test func afterTooLittleItAsksForWhatIsMissing() throws {
        let short = WalletActivity(id: "a", kind: .received(Decimal(string: "0.5"), coin: "USDC"), date: .now, status: .short(missing: Decimal(string: "1.5")!, until: Self.end))
        #expect(try words("USDC", on: .base, arrival: short).shared.contains("at least 1.5 USDC"))
    }

    /// Before the first read, or offline with nothing read before, Receive still has its list.
    @Test func everyCoinIsThereBeforeTheFirstRead() {
        let coins = CoinTable.all.map(WalletCoin.init)
        #expect(coins.count == CoinTable.all.count)
        #expect(coins.allSatisfy { !$0.networks.isEmpty && $0.isOffered && $0.balance == 0 && $0.price == nil })
    }
}
