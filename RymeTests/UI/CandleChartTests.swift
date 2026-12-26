import Foundation
import Testing
@testable import Ryme

@MainActor
struct CandleChartTests {
    private let width = 300.0

    @Test func thePlaceUnderTheFingersStaysThere() {
        var view = Viewport.latest(count: 300)
        let before = view.position(atX: 90, width: width)
        view.zoom(by: 2.3, around: 90, width: width)
        #expect(abs(view.position(atX: 90, width: width) - before) < 1e-9)
        #expect(abs(view.spacing - 11.5) < 1e-9)
        view.zoom(by: 100, around: 90, width: width)
        #expect(view.spacing == 24)
        view.zoom(by: 0.001, around: 90, width: width)
        #expect(view.spacing == 2)
    }

    @Test func aboutSixtyCandlesShowAtFirst() {
        let view = Viewport.latest(count: 300), seen = view.visible(width: width, count: 300)
        #expect(seen.count == 56 && seen.upperBound == 300)
        #expect(view.candle(atX: 299, width: width, count: 300) == 299)
        #expect(view.candle(atX: -5000, width: width, count: 300) == 0)
        #expect(view.candle(atX: 5, width: width, count: 0) == nil)
    }

    @Test func pricesAreRound() {
        #expect(PriceScale.ticks(in: 94_120...98_300, about: 4).values == [94_000, 96_000, 98_000].filter { $0 >= 94_120 })
        #expect(PriceScale.digits(forPrice: 97_412) == 2 && PriceScale.digits(forPrice: 0.1432) == 4 && PriceScale.digits(forPrice: 0.00001234) == 8)
        // Nothing moved, and it still has a height.
        let still = [Candle(time: .now, open: 1, high: 1, low: 1, close: 1, volume: 0)]
        #expect(PriceScale.fitting(still, in: 0..<1)! == 0.99...1.01)
    }

    @Test func aMarkFarAwayDoesNotFlattenTheCandles() {
        let candles = SampleCandles.series(.init(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), .hour, count: 60)
        let range = PriceScale.fitting(candles, in: 0..<60)!
        #expect(PriceScale.fitting(candles, in: 0..<60, with: [1]) == range)
        #expect(PriceScale.fitting(candles, in: 0..<60, with: [range.upperBound * 1.001])!.upperBound > range.upperBound)
    }

    @Test func timesStayWithTheirCandleWhenOlderOnesComeInFront() {
        let ask = ChartAsk(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), all = SampleCandles.series(ask, .hour, count: 400)
        let late = Array(all.suffix(100))
        let a = TimeScale.ticks(for: late, in: 20..<100, spacing: 5, span: .hour).map(\.date), b = TimeScale.ticks(for: all, in: 320..<400, spacing: 5, span: .hour).map(\.date)
        #expect(a == b && a.count > 2)
    }

    @Test func olderCandlesComeInWithoutAJump() async throws {
        let source = Shelf(), chart = CandleChart(.init(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), source: source)
        chart.fits(width)
        let running = Task { await chart.keepFresh() }
        defer { running.cancel() }
        try await until { chart.candles.count == 300 }
        chart.grab()
        for _ in 0..<60 { chart.drag(by: 20) }
        let middle = chart.view.candle(atX: 150, width: width, count: chart.candles.count)!, time = chart.candles[middle].time
        try await until { chart.candles.count == 600 }
        #expect(chart.candles[chart.view.candle(atX: 150, width: width, count: 600)!].time == time)
        #expect(zip(chart.candles, chart.candles.dropFirst()).allSatisfy { $0.time < $1.time })
    }

    @Test func aChartThatCantLoadSaysSoAndAnOldOneStays() async throws {
        let source = Shelf(), chart = CandleChart(.init(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), source: source)
        source.isSilent = true
        var running = Task { await chart.keepFresh() }
        try await until { chart.phase == .failed }
        running.cancel()
        source.isSilent = false
        running = Task { await chart.keepFresh() }
        try await until { chart.phase == .live }
        running.cancel()
        source.isSilent = true
        running = Task { await chart.keepFresh() }
        try await until { if case .old = chart.phase { true } else { false } }
        #expect(chart.candles.count == 300)
        chart.pick(.day)
        running.cancel()
        running = Task { await chart.keepFresh() }
        // Never the candles of one timeframe under the name of another.
        try await until { chart.phase == .failed }
        #expect(chart.candles.isEmpty)
        running.cancel()
    }

    @Test func drawingsReplaceEachOther() {
        let chart = CandleChart(.init(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), source: nil), one = ChartDrawing(id: UUID(), shape: .level(1), label: "One")
        chart.draw([one])
        #expect(chart.drawings == [one])
        chart.draw([])
        #expect(chart.drawings.isEmpty)
    }

    private func until(_ isTrue: () -> Bool) async throws {
        for _ in 0..<300 where !isTrue() { try await Task.sleep(for: .milliseconds(10)) }
        #expect(isTrue())
    }
}

private final class Shelf: CandleSource, @unchecked Sendable {
    nonisolated(unsafe) var isSilent = false

    func candles(_ ask: ChartAsk, span: CandleSpan, before: Date?, count: Int) async throws -> [Candle] {
        if isSilent { throw SampleCandles.Silent() }
        return SampleCandles.series(ask, span, before: before, count: count)
    }
}
