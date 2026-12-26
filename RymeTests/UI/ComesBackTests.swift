import Foundation
import Testing
@testable import Ryme

/// What passes without anybody's doing is asked about by itself, and never after a yes.
@MainActor
struct ComesBackTests {
    private let net = PretendNetwork()

    private func page() async throws -> (LiveWallet, SwapModel) {
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
        net.now = Date()
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        let live = try await LiveWallet(net.wallet(vault))
        let swap = SwapModel(from: try #require(try await live.snapshot().coins.first { $0.id == "USDC" }), to: "ETH")
        swap.entry.type("10")
        return (live, swap)
    }

    private func until(_ seconds: Double, _ isTrue: () -> Bool) async throws {
        for _ in 0..<Int(seconds * 50) where !isTrue() { try await Task.sleep(for: .milliseconds(20)) }
    }

    private var asked: Int { net.sent.filter { $0 == "quote" }.count }

    @Test func aSilentServiceIsAskedAgainAndThePriceComesByItself() async throws {
        let (live, swap) = try await page()
        net.silent = ["quote"]
        let price = Task { await swap.keepQuoted(balance: 100, service: live) }
        defer { price.cancel() }
        try await until(3) { swap.problem != nil }
        #expect(swap.problem == .silent("NEAR Intents") && !swap.isQuoting && !swap.hasTried)
        net.silent = []
        try await until(8) { swap.isReady }
        #expect(swap.isReady && swap.problem == nil)
    }

    /// The status page says so before the next quiet question would.
    @Test func thePriceComesAtOnceWhenNearIntentsIsOpenAgain() async throws {
        let (live, swap) = try await page()
        net.refusal = "Quoting for this pair is not available"
        let price = Task { await swap.keepQuoted(balance: 100, service: live) }
        defer { price.cancel() }
        try await until(3) { swap.problem != nil }
        #expect(swap.problem == .noPrice)
        #expect(swap.problem?.explained(by: Outage(of: .everything, way: .both, since: nil)) == .paused(nil))
        #expect(WalletProblem.offline.explained(by: Outage(of: .everything, way: .both, since: nil)) == .offline)
        net.refusal = nil
        try await Task.sleep(for: .milliseconds(200))
        swap.wake()
        try await until(3) { swap.isReady }
        #expect(swap.isReady && swap.problem == nil)
    }

    @Test func anAnswerToAYesStaysUntilSomebodyTapsOnOrWantsSomethingElse() async throws {
        let (live, swap) = try await page()
        let price = Task { await swap.keepQuoted(balance: 100, service: live) }
        try await until(3) { swap.isReady }
        net.silent = ["quote"]
        #expect(await swap.submit(.faceID, service: live) == .silent("NEAR Intents"))
        net.silent = []
        let before = asked
        try await Task.sleep(for: .seconds(6))
        #expect(swap.problem == .silent("NEAR Intents") && swap.hasTried && asked == before)
        price.cancel()
        // Another amount is another question.
        swap.entry.type("20")
        let next = Task { await swap.keepQuoted(balance: 100, service: live) }
        try await until(3) { swap.isReady }
        #expect(swap.isReady && swap.problem == nil && !swap.hasTried)
        next.cancel()
    }

    /// The price somebody has said yes to stays on the page until that yes is over.
    @Test func noNewPriceTakesThePlaceOfTheOneThatIsBeingApproved() async throws {
        let sample = SampleWallet(arguments: ["-sample", "full", "-short-prices"]), swap = SwapModel(from: try #require(SampleData.coins.first { $0.id == "usdc" }), to: "eth")
        swap.entry.type("20")
        let price = Task { await swap.keepQuoted(balance: 800, service: sample) }
        defer { price.cancel() }
        try await until(3) { swap.isReady }
        try await Task.sleep(for: .milliseconds(600))
        let seen = try #require(swap.quote?.id), yes = Task { await swap.submit(.faceID, service: sample) }
        try await until(1) { swap.approving.isUnderWay }
        while swap.approving.isUnderWay {
            #expect(swap.quote?.id == seen)
            try await Task.sleep(for: .milliseconds(40))
        }
        #expect(await yes.value == nil && swap.tracked != nil)
    }

    /// The same words stand there while the next answer is on its way, or the card would jump with every key.
    @Test func whatIsWrongStaysUntilTheNextAnswerAndWhatWasWrongWithTheAmountDoesNot() async throws {
        let (live, swap) = try await page()
        net.refusal = "No liquidity available"
        let first = Task { await swap.keepQuoted(balance: 100, service: live) }
        try await until(3) { swap.problem != nil }
        first.cancel()
        let gate = Gate()
        net.slow["quote"] = gate
        swap.entry.type("20")
        let second = Task { await swap.keepQuoted(balance: 100, service: live) }
        await gate.arrival()
        #expect(swap.isQuoting && swap.problem == .noPrice)
        await gate.open()
        second.cancel()
        swap.entry.type("200")
        await swap.keepQuoted(balance: 100, service: live)
        #expect(swap.problem == .notEnough(100))
        swap.entry.type("20")
        let third = Task { await swap.keepQuoted(balance: 100, service: live) }
        try await until(1) { swap.isQuoting }
        #expect(swap.problem == nil)
        third.cancel()
    }
}

/// A coin is found by the name somebody remembers.
struct OldNameTests {
    private func coin(_ symbol: String) throws -> WalletCoin { WalletCoin(try #require(CoinTable.coin(symbol))) }

    @Test(arguments: [("GRAM", ["ton", "Toncoin", "TONCOIN", "gram", "tön"]), ("XRP", ["ripple"]), ("XLM", ["lumens"]), ("BNB", ["binance"]), ("USDC", ["dollar"]), ("BTC", ["xbt"])])
    func isFoundByWhatItWasCalled(symbol: String, names: [String]) throws {
        let coin = try coin(symbol)
        for name in names { #expect(coin.isCalled(name), "\(name)") }
        #expect(!coin.isCalled("monero"))
        let move = WalletActivity(id: "1", kind: .swap(paid: 1, from: "NEAR", got: 1, to: symbol), date: .now, status: .done)
        for name in names { #expect(move.matches(" \(name) ") { $0 == symbol ? coin : nil }, "\(name)") }
    }

    @Test func theOldNameStandsUnderTheNewOne() throws {
        #expect(try coin("GRAM").knownAs == "Formerly TON" && coin("ETH").knownAs == "Ethereum")
        #expect(try coin("GRAM").withOldName("You have 3 GRAM") == "Formerly TON \u{B7} You have 3 GRAM" && coin("ETH").withOldName("x") == "x")
    }
}
