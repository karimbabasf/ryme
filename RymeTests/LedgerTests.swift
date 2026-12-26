import Foundation
import Testing
@testable import Ryme

struct LedgerTests {
    let net = PretendNetwork()
    var ledger: Ledger { Ledger(rpc: NearRPC(http: net.http)) }

    private func ledger(answering result: JSON) -> Ledger {
        Ledger(rpc: NearRPC(http: HTTP { _ in ((["jsonrpc": "2.0", "id": "1", "result": result] as JSON).data, 200) }))
    }
    private func bytes(_ value: JSON) -> JSON { ["result": .array(value.data.map { .number(String($0)) })] }

    @Test func everyPageIsRead() async throws {
        for index in 0..<620 { net.holdings["nep141:token-\(index).near"] = UInt128(index + 1) }
        let held = try await ledger.holdings(of: "a")
        #expect(held.count == 620 && held["nep141:token-619.near"] == 620)
        #expect(net.requests.count == 4)
    }

    @Test func anEmptyAccountIsAnAnswer() async throws { #expect(try await ledger.holdings(of: "a").isEmpty) }

    /// Anything that is not a whole, readable answer throws. None of these may look like an empty balance.
    @Test func aBrokenAnswerIsNeverAnEmptyBalance() async {
        let broken: [JSON] = [
            [:], ["result": "x"], ["error": "wasm execution failed", "result": []], bytes(.null), bytes(["x": 1]), bytes([["token": "a"]]), ["result": [300]], ["result": [123]],
        ]
        for answer in broken { await #expect(throws: (any Error).self, "\(answer.stableText)") { try await ledger(answering: answer).holdings(of: "a") } }
        await #expect(throws: NearRPC.Problem.unreadable) { try await ledger(answering: bytes(["5"])).balances(of: "a", ["x", "y"]) }
        await #expect(throws: NearRPC.Problem.unreadable) { try await ledger(answering: bytes(["5", "-1"])).balances(of: "a", ["x", "y"]) }
        await #expect(throws: NearRPC.Problem.unreadable) { try await ledger(answering: bytes("25281")).salt() }
        await #expect(throws: NearRPC.Problem.unreadable) { try await ledger(answering: bytes("false")).accepts(salt: Data([1, 2, 3, 4]), at: "x") }
    }

    @Test func aBusyServiceIsAskedAgainAndAnErrorIsNot() async throws {
        final class Count: @unchecked Sendable { var asked = 0 }
        let busy = Count(), broken = Count()
        let patient = NearRPC(http: HTTP { _ in
            busy.asked += 1
            return busy.asked < 3 ? (Data(), 429) : ((["jsonrpc": "2.0", "id": "1", "result": ["amount": "7"]] as JSON).data, 200)
        })
        #expect(try await patient.account("a")?.balance == 7 && busy.asked == 3)
        let refused = NearRPC(http: HTTP { _ in
            broken.asked += 1
            return ((["jsonrpc": "2.0", "id": "1", "error": ["cause": ["name": "NO_CONTRACT_CODE"]]] as JSON).data, 200)
        })
        await #expect(throws: NearRPC.Problem.refused("NO_CONTRACT_CODE")) { try await refused.view("a", "b") }
        #expect(broken.asked == 1)
    }
}

struct BalanceTests {
    private let market = ["ETH": Market(price: 2000, dayAgo: 1600), "kPEPE": Market(price: 0.01, dayAgo: 0.02)]

    @Test func oneRowPerCoinAndStrangersUnderTheirOwnName() throws {
        let tokens = [
            Token(id: "nep141:usdt.tether-token.near", symbol: "USDT", decimals: 6, blockchain: "near", contract: nil, price: 1),
            Token(id: "nep141:fake-usdc.near", symbol: "USDC", decimals: 6, blockchain: "near", contract: nil, price: 1),
        ]
        let rows = CoinBalance.rows([
            "nep141:eth.omft.near": 1_000_000_000_000_000_000, "nep141:base.omft.near": 500_000_000_000_000_000, "nep141:usdt.tether-token.near": 7_000_000,
            "nep141:fake-usdc.near": 9_000_000_000, "nep141:unheard-of.near": 5, "nep141:eth-0x6982508145454ce325ddbe47a25d4ec3d2311933.omft.near": 1_000_000_000_000_000_000_000,
        ], tokens: tokens, markets: market)
        #expect(rows.prefix(5).map(\.id) == ["nep141:fake-usdc.near", "ETH", "USDT", "PEPE", "nep141:unheard-of.near"])
        #expect(rows[0].coin == nil && rows[0].name == "USDC on NEAR")
        #expect(rows[1].amount?.text == "1.5" && rows[1].dollars == 3000 && rows[1].parts.count == 2 && rows[1].change == 0.25)
        #expect(rows[3].price == 0.00001 && rows[3].change == -0.5)
        #expect(rows[4].amount == nil && rows[4].price == nil)
        #expect(rows.count == 5 + 22 && rows.dropFirst(5).allSatisfy { $0.amount?.isZero == true && $0.parts.isEmpty })
    }

    @Test func aTotalThatDoesNotFitIsNoTotal() {
        #expect(CoinBalance.total([Amount(units: .max, decimals: 6), Amount(units: 1, decimals: 6)], 6) == nil)
        #expect(CoinBalance.total([Amount(units: .max, decimals: 6)], 18) == nil)
        #expect(CoinBalance.total([], 6) == .zero(6))
    }

    @Test func theLastGoodReadSurvivesTheRoundTrip() throws {
        let sheet = BalanceSheet(account: "a", coins: CoinBalance.rows(["nep141:eth.omft.near": .max], tokens: [], markets: market), read: Date(timeIntervalSince1970: 1_797_665_415), hasList: true, hasMarkets: true)
        #expect(try JSONDecoder().decode(BalanceSheet.self, from: JSONEncoder().encode(sheet)) == sheet)
    }
}

struct PriceTests {
    @Test func marketsAndCharts() async throws {
        let net = PretendNetwork(), prices = Hyperliquid(http: net.http), markets = try await prices.markets()
        #expect(markets["ETH"] == Market(price: 2000, dayAgo: 1600) && markets["ETH"]?.change == 0.25)
        #expect(markets["TON"] == nil)
        let pepe = try #require(CoinTable.coin("PEPE")), usdc = try #require(CoinTable.coin("USDC"))
        #expect(try await prices.chart(pepe, .day).map(\.price) == [1.9995, 2])
        #expect(try await prices.chart(usdc, .day).isEmpty)
        #expect(Market(price: 1, dayAgo: 0).change == nil)
    }

    @Test func aBrokenAnswerIsNoDollarChart() async {
        for (body, status) in [("{}", 500), ("{}", 200), (#"{"error":["EQuery:Unknown asset pair"]}"#, 200), (#"{"result":{"last":1,"X":[]}}"#, 200), (#"{"result":{"X":[[1,"1","1","1","0"]]}}"#, 200)] {
            let kraken = Kraken(http: HTTP { _ in (Data(body.utf8), status) })
            await #expect(throws: (any Error).self, "\(body)") { try await kraken.chart("USDCUSD", .day) }
            #expect(await kraken.markets(["USDCUSD"]).isEmpty)
        }
    }

    /// The balance waits for this, so neither a slow answer nor a mad one may get in its way.
    @Test func krakenNeverHoldsTheBalanceUpOrBendsIt() async {
        let slow = Kraken(http: HTTP { _ in try await Task.sleep(for: .seconds(60)); return (Data(), 200) }), start = ContinuousClock.now
        #expect(await slow.markets(["USDCUSD", "USDTUSD"], patience: .milliseconds(200)).isEmpty)
        #expect(start.duration(to: .now) < .seconds(5))
        let mad = Kraken(http: HTTP { _ in (Data(#"{"result":{"X":[[1,"1.0","1","1","1","1","1",1],[2,"1","1","1","0.00001","1","1",1]]}}"#.utf8), 200) })
        #expect(await mad.markets(["USDCUSD"]).isEmpty)
    }

    @Test func aBrokenAnswerIsNotAFlatChart() async throws {
        let eth = try #require(CoinTable.coin("ETH"))
        for (body, status) in [("null", 500), ("null", 200), ("[{\"t\":1}]", 200), ("[{\"t\":1,\"c\":\"0\"}]", 200), ("{", 200)] {
            await #expect(throws: (any Error).self, "\(body)") { try await Hyperliquid(http: HTTP { _ in (Data(body.utf8), status) }).chart(eth, .day) }
        }
    }
}

struct ActivityStoreTests {
    private let file = URL.temporaryDirectory.appending(path: UUID().uuidString).appending(path: "activity.json")

    private func entry(_ account: String = "a", _ state: Activity.State = .checking) -> Activity {
        let money = Activity.Money(symbol: "USDC", amount: Amount(units: .max, decimals: 6))
        return Activity(id: UUID(), account: account, kind: .swap, date: Date(timeIntervalSince1970: 1_797_665_415), out: money, into: money,
                        legs: [.init(address: "x", out: money.amount, deadline: Date(timeIntervalSince1970: 1_797_665_595), state: state)])
    }

    @Test func newestFirstPerAccountAndStillThereAfterARestart() async throws {
        let store = ActivityStore(file: file), first = entry(), second = entry(), other = entry("b")
        for one in [first, second, other] { try await store.add(one) }
        #expect(try await store.all("a") == [second, first])
        #expect(try await ActivityStore(file: file).all("a") == [second, first])
        #expect(try await store.change(UUID()) { $0.legs = [] } == nil)
    }

    /// Two answers to the same question, the slow one last. What was learned meanwhile is not undone.
    @Test func aSlowAnswerCannotWriteOverANewerOne() async throws {
        let store = ActivityStore(file: file), asked = entry()
        try await store.add(asked)
        func learn(_ state: Activity.State) async throws -> Activity? {
            try await store.change(asked.id) { if $0.legs[0] == asked.legs[0] { $0.legs[0].state = state } }
        }
        #expect(try await learn(.done)?.state == .done)
        #expect(try await learn(.moving)?.state == .done)
    }

    /// The file may name addresses that still take money, so a damaged one is kept.
    @Test func aDamagedFileIsSetAsideAndNotWrittenOver() async throws {
        try Data("[{".utf8).savePrivately(to: file)
        let store = ActivityStore(file: file)
        #expect(try await store.all("a").isEmpty)
        try await store.add(entry())
        let names = try FileManager.default.contentsOfDirectory(atPath: file.deletingLastPathComponent().path)
        #expect(names.count == 2 && names.contains { $0.contains("damaged") })
    }

    @Test func theLeastFinishedLegSpeaksForAllOfThem() {
        var two = entry("a", .done)
        for (state, says) in [(Activity.State.held, Activity.State.held), (.checking, .checking), (.returned, .returned), (.done, .done)] {
            two.legs = [entry("a", .done).legs[0], entry("a", state).legs[0]]
            #expect(two.state == says)
        }
    }
}
