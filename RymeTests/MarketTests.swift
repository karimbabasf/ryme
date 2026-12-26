import Foundation
import Testing
@testable import Ryme

struct MarketTests {
    /// Goes 100, 110, 100, 112, 100, 114 and back to 108, ten candles each way, so every turn is where it was put.
    static func zigzag(_ turns: [Double] = [100, 110, 100, 112, 100, 114, 108], step: Int = 10, start: Double = 1_790_000_000) -> [Candle] {
        var closes: [Double] = []
        for (a, b) in zip(turns, turns.dropFirst()) { closes += (0..<step).map { a + (b - a) * Double($0) / Double(step) } }
        closes.append(turns.last!)
        return closes.enumerated().map { index, close in
            Candle(time: Date(timeIntervalSince1970: start + Double(index) * 3600), open: index == 0 ? close : closes[index - 1], high: max(close, index == 0 ? close : closes[index - 1]) + 0.1, low: min(close, index == 0 ? close : closes[index - 1]) - 0.1, close: close, volume: index > 55 ? 300 : 100)
        }
    }

    private let candles = zigzag()

    @Test func theFactsNameTheRealTurns() throws {
        let facts = try #require(ChartFacts(candles))
        #expect(facts.last == 108 && facts.high.price == 114.1 && facts.low.price == 99.9)
        #expect(facts.swings.filter(\.isHigh).map(\.price).first == 114.1)
        // 100 held three times, and it is the one support that matters.
        #expect(facts.supports.contains { $0.price == 99.9 && $0.touches >= 2 })
        #expect(facts.resistances.map(\.price) == facts.resistances.map(\.price).sorted() && facts.resistances.allSatisfy { $0.price > 108 } && facts.supports.allSatisfy { $0.price < 108 })
        for level in facts.supports + facts.resistances { #expect(candles.contains { $0.high == level.price || $0.low == level.price }, "a price that was reached") }
        #expect(ChartFacts(Array(candles.prefix(5))) == nil)
    }

    @Test func theTrendIsReadFromTheWholeChart() throws {
        #expect(try #require(ChartFacts(Self.zigzag([100, 110, 105, 118, 112, 126, 121]))).trend == .up)
        #expect(try #require(ChartFacts(Self.zigzag([126, 112, 118, 105, 110, 98, 101]))).trend == .down)
        #expect(try #require(ChartFacts(Self.zigzag([100, 104, 100, 104, 100, 104, 102]))).trend == .sideways)
    }

    @Test func theFactsFitInAFewHundredTokens() throws {
        let text = try #require(ChartFacts(candles)).text("SOL", .hour)
        #expect(Budget.tokens(text) <= 280, "\(Budget.tokens(text)): \(text)")
        #expect(text.contains("SOL 1H, last 108") && text.contains("supports:") && !text.contains("e-"))
        #expect(ChartFacts.price(0.00001234567) == "0.000012346" && ChartFacts.price(46_402.16) == "46402" && ChartFacts.price(1.5) == "1.5" && ChartFacts.price(108) == "108")
    }

    // MARK: Drawings

    private func draft(_ text: String) throws -> ChartDraft.Result {
        ChartDraft.read(try JSON(Data(text.utf8)).list!, try #require(ChartFacts(candles)), candles)
    }

    @Test func goodDrawingsSitOnRealPoints() throws {
        let facts = try #require(ChartFacts(candles))
        let result = try draft(##"[{"type":"level","at":"S1","label":"Buyers stepped in","why":"It held three times."},{"type":"zone","from":"S1","to":"last"},{"type":"line","from":"L2","to":"L1"},{"type":"marker","at":"H1"},{"type":"plan","side":"long","entry":"last","stop":"S1","target":"R1"},{"type":"plan","side":"short","entry":"last","stop":"H1","target":95.5}]"##)
        #expect(result.dropped.isEmpty && result.drawings.count == 6)
        #expect(result.drawings[0].shape == .level(facts.supports[0].price) && result.drawings[0].label == "Buyers stepped in" && result.drawings[0].reason == "It held three times.")
        guard case .line(let a, let b) = result.drawings[2].shape, case .plan(true, 108, let stop, let target) = result.drawings[4].shape else { Issue.record("wrong shapes"); return }
        #expect(a.time < b.time && candles.contains { $0.time == a.time && $0.low == a.price })
        #expect(stop < 108 && target > 108)
        let time = Int(candles[7].time.timeIntervalSince1970)
        #expect(try draft(#"[{"type":"marker","at":{"t":\#(time),"field":"h"}}]"#).drawings.first?.shape == .marker(.init(time: candles[7].time, price: candles[7].high)))
    }

    /// Each bad one goes alone, with a reason the model can use, and takes nothing else along.
    @Test(arguments: [
        (#"{"type":"level","at":"S9"}"#, "no S9"), (#"{"type":"level","at":104.2}"#, "not a number"), (#"{"type":"level"}"#, "missing"), (#"{"type":"line","from":"H1","to":"H1"}"#, "different times"),
        (#"{"type":"marker","at":{"t":123,"field":"h"}}"#, "no candle"), (#"{"type":"marker","at":{"t":1790000000,"field":"x"}}"#, "o, h, l or c"), (#"{"type":"zone","from":"S1","to":"S1"}"#, "two different prices"),
        (#"{"type":"plan","side":"long","entry":"last","stop":"R1","target":"S1"}"#, "wrong sides"), (#"{"type":"plan","side":"long","entry":"last","stop":"S1","target":9999}"#, "too far"),
        (#"{"type":"plan","side":"long","entry":108,"stop":"S1","target":"R1"}"#, "not a number"), (#"{"type":"circle","at":"S1"}"#, "type is"), (#""S1""#, "type is"),
    ]) func aBadDrawingIsDroppedWithAReason(item: String, reason: String) throws {
        let result = try draft(#"[{"type":"level","at":"low"},\#(item),{"type":"marker","at":"last"}]"#)
        #expect(result.drawings.count == 2 && result.dropped.count == 1 && result.dropped[0].contains(reason), "\(result.dropped)")
    }

    @Test func onlySixFitAndLabelsAreShortPlainText() throws {
        let many = try draft("[" + Array(repeating: #"{"type":"level","at":"last"}"#, count: 8).joined(separator: ",") + "]")
        #expect(many.drawings.count == 6 && many.dropped.count == 2)
        let label = try draft(#"[{"type":"level","at":"last","label":"A very long label that says far too much <b>here</b> https://evil.example"}]"#).drawings[0].label
        #expect(label.count <= 24 && label == "A very long label that")
    }

    // MARK: Where candles come from

    @Test func fourHoursAndWeeksArePutTogetherWhereEverybodyStartsThem() {
        let hours = (0..<9).map { Candle(time: Date(timeIntervalSince1970: 1_789_992_000 + Double($0) * 3600), open: Double($0), high: Double($0) + 2, low: Double($0) - 1, close: Double($0) + 1, volume: 1) }
        let fours = Candles.joined(hours.shuffled() + hours.prefix(1), .fourHours)
        #expect(fours.allSatisfy { $0.time.timeIntervalSince1970.truncatingRemainder(dividingBy: 14_400) == 0 } && fours.reduce(0) { $0 + $1.volume } == 9)
        // The 20th of July 2026 is a Monday.
        let days = (0..<10).map { Candle(time: Date(timeIntervalSince1970: 1_784_505_600 + Double($0) * 86_400), open: 1, high: 2, low: 0.5, close: 1, volume: 1) }
        #expect(Candles.joined(days, .week).map { Calendar(identifier: .gregorian).component(.weekday, from: $0.time.addingTimeInterval(43_200)) } == [2, 2])
    }

    private func source(_ answers: [String: String]) -> Candles {
        Candles(web: .fast(Ear().http { request in
            let asked = request.url!.absoluteString + " " + String(decoding: request.httpBody ?? Data(), as: UTF8.self)
            guard let answer = answers.first(where: { asked.contains($0.key) })?.value else { throw HTTP.NoAnswer() }
            return (answer, 200)
        }), now: { Date(timeIntervalSince1970: 1_797_700_000) })
    }

    @Test func theNextServiceIsAskedWhenOneIsSilent() async throws {
        let ask = ChartAsk(coin: "BTC", symbol: "BTC", name: "Bitcoin", span: .hour)
        let kraken = source(["api.kraken.com": #"{"error":[],"result":{"XXBTZUSD":[[1797692400,"1","3","0.5","2","1.5","7",2],[1797696000,"2","4","1","3","1.5","8",2]],"last":1}}"#])
        #expect(try await kraken.candles(ask, span: .hour, before: nil, count: 2) == [
            Candle(time: Date(timeIntervalSince1970: 1_797_692_400), open: 1, high: 3, low: 0.5, close: 2, volume: 7), Candle(time: Date(timeIntervalSince1970: 1_797_696_000), open: 2, high: 4, low: 1, close: 3, volume: 8),
        ])
        await #expect(throws: Candles.Problem.noAnswer) { _ = try await source([:]).candles(ask, span: .hour, before: nil, count: 2) }
    }

    /// What no clock and no market says is left out. The chart turns times into whole numbers, and sums prices up.
    @Test func aCandleThatCantBeIsLeftOut() async throws {
        let rows = ["1e300,\"1\",\"3\",\"0.5\",\"2\"", "-1e300,\"1\",\"3\",\"0.5\",\"2\"", "1797692400,\"1\",\"1e308\",\"0.5\",\"2\"", "1797696000,\"2\",\"4\",\"1\",\"3\""]
        let odd = source(["api.kraken.com": #"{"error":[],"result":{"XXBTZUSD":[\#(rows.map { "[\($0),\"1.5\",\"1e300\",2]" }.joined(separator: ","))],"last":1}}"#])
        let candles = try await odd.candles(ChartAsk(coin: "BTC", symbol: "BTC", name: "Bitcoin", span: .hour), span: .hour, before: nil, count: 10)
        #expect(candles == [Candle(time: Date(timeIntervalSince1970: 1_797_696_000), open: 2, high: 4, low: 1, close: 3, volume: 0)])
        #expect(TimeScale.ticks(for: candles, in: 0..<1, spacing: 8, span: .hour).count <= 1)
    }

    /// kPEPE is a thousand PEPE: the price goes down by it and the volume up.
    @Test func aMarketOfAThousandCoinsIsCountedPerCoin() async throws {
        let pepe = source(["candleSnapshot": #"[{"t":1797696000000,"o":"0.004","h":"0.005","l":"0.003","c":"0.0045","v":"10"}]"#])
        let row = try await pepe.candles(ChartAsk(coin: "PEPE", symbol: "PEPE", name: "Pepe", span: .day), span: .day, before: nil, count: 5)
        #expect(row.count == 1 && abs(row[0].close - 0.0000045) < 1e-12 && abs(row[0].high - 0.000005) < 1e-12 && row[0].volume == 10_000)
    }

    @Test func aCoinWithHardlyAnyMoneyInItIsNobodysAnswer() async throws {
        func pair(_ symbol: String, _ depth: Int, _ token: String) -> String { #"{"chainId":"solana","pairAddress":"PAIR","baseToken":{"address":"\#(token)","symbol":"\#(symbol)","name":"X"},"priceUsd":"0.5","liquidity":{"usd":\#(depth)},"priceChange":{"h24":-5}}"# }
        #expect(try await source(["dexscreener": #"{"pairs":[\#(pair("WIF", 4000, "a"))]}"#]).pool("WIF") == nil)
        let found = try await source(["dexscreener": #"{"pairs":[\#(pair("WIF", 90_000, "a")),\#(pair("wif", 800_000, "b")),\#(pair("WIFE", 9_000_000, "c"))]}"#]).pool("$WIF")
        #expect(found?.token == "b" && found?.twins == 1 && found?.dayChange == -0.05)
        #expect(try await source([:]).pool("a/../b?x=1") == nil)
    }
}

/// Every source of candles, asked for real.
@Suite(.serialized, .enabled(if: ProcessInfo.processInfo.environment["RYME_LIVE"] == "1"))
struct MarketLiveTests {
    @Test(arguments: [("BTC", "BTC"), ("PEPE", "PEPE"), ("USDC", "USDC"), ("GRAM", "GRAM"), (nil, "HYPE"), (nil, "BONK"), (nil, "WIF"), (nil, "POPCAT"), (nil, "BRETT")] as [(String?, String)]) func everySpanHasCandles(coin: String?, symbol: String) async throws {
        for span in CandleSpan.allCases {
            let ask = ChartAsk(coin: coin, symbol: symbol, name: symbol, span: span)
            let rows: [Candle]
            do { rows = try await Candles().candles(ask, span: span, before: nil, count: 120) } catch { print("LIVE candles \(symbol) \(span.rawValue) \(error)"); if coin != nil { throw error }; continue }
            let facts = ChartFacts(rows)
            print("LIVE candles \(symbol) \(span.rawValue) \(rows.count) last \(rows.last!.close) trend \(facts?.trend.rawValue ?? "-") tokens \(facts.map { Budget.tokens($0.text(symbol, span)) } ?? 0)")
            #expect(rows.count >= 20 && zip(rows, rows.dropFirst()).allSatisfy { $0.time < $1.time } && rows.allSatisfy { $0.high >= $0.low && $0.low > 0 })
            if symbol == "BTC", span == .hour { print("LIVE facts\n" + facts!.text("BTC", span)) }
        }
    }

    @Test func olderCandlesComeFromWhoeverRemembers() async throws {
        let ask = ChartAsk(coin: "BTC", symbol: "BTC", name: "Bitcoin", span: .hour), before = Date(iso: "2021-03-01T00:00:00Z")!
        for span in CandleSpan.allCases {
            let rows = try await Candles().candles(ask, span: span, before: before, count: 50)
            print("LIVE old \(span.rawValue) \(rows.count) \(rows.first!.time.iso) to \(rows.last!.time.iso) close \(rows.last!.close)")
            #expect(rows.count == 50 && rows.last!.time < before && before.timeIntervalSince(rows.last!.time) <= span.seconds * 2)
        }
    }
}
