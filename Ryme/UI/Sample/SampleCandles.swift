#if DEBUG
import Foundation

/// Made-up candles that are the same every time, and go back as far as anybody pans.
struct SampleCandles: CandleSource {
    enum Mood: String { case good, slow, none, old }

    let mood: Mood
    let isFast: Bool
    /// When `old` stops answering.
    private let start = Date.now

    init(mood: Mood, isFast: Bool) { (self.mood, self.isFast) = (mood, isFast) }

    struct Silent: Error {}

    func candles(_ ask: ChartAsk, span: CandleSpan, before: Date?, count: Int) async throws -> [Candle] {
        try await Task.sleep(for: .seconds(mood == .slow ? 30 : isFast ? 0.05 : 0.5))
        if mood == .none || (mood == .old && Date.now.timeIntervalSince(start) > 6) { throw Silent() }
        return Self.series(ask, span, before: before, count: count)
    }

    static func series(_ ask: ChartAsk, _ span: CandleSpan, before: Date? = nil, count: Int, now: Date = .now) -> [Candle] {
        let price = SampleData.coins.first { $0.id == ask.coin }?.price?.asDouble ?? 1
        let current = Int(now.timeIntervalSinceReferenceDate / span.seconds)
        let end = before.map { Int(($0.timeIntervalSinceReferenceDate / span.seconds).rounded()) - 1 } ?? current
        // As old as Bitcoin on the weekly chart, and no older.
        let first = max(end - count + 1, current - 1400)
        guard first <= end else { return [] }
        let size = sqrt(span.seconds / 3600) * 0.0042
        func height(_ index: Int) -> Double {
            let t = Double(index - current)
            return sin(t / 47) * 5 + sin(t / 19 + 1) * 2.6 + sin(t / 7.3) * 1.1 + noise(index) * 0.9 - (sin(1) * 2.6 + noise(current) * 0.9)
        }
        return (first...end).map { index in
            let open = price * (1 + size * height(index - 1)), close = price * (1 + size * height(index))
            let top = max(open, close) * (1 + size * 0.5 * abs(noise(index &* 7))), bottom = min(open, close) * (1 - size * 0.5 * abs(noise(index &* 13)))
            return Candle(time: Date(timeIntervalSinceReferenceDate: Double(index) * span.seconds), open: open, high: top, low: bottom, close: close, volume: 80 + 60 * abs(noise(index &* 3)))
        }
    }

    /// Between -1 and 1, and always the same for the same number.
    private static func noise(_ index: Int) -> Double {
        var state = UInt64(bitPattern: Int64(index)) &* 0x9E37_79B9_7F4A_7C15
        state ^= state >> 30
        state = state &* 0xBF58_476D_1CE4_E5B9
        state ^= state >> 27
        return Double(state >> 33) / Double(UInt64(1) << 30) - 1
    }

    /// One of each kind, at real highs and lows.
    static func drawings(for ask: ChartAsk) -> [ChartDrawing] {
        let candles = series(ask, ask.span, count: 60)
        guard let low = candles.min(by: { $0.low < $1.low }), let high = candles.dropLast(14).max(by: { $0.high < $1.high }), let last = candles.last else { return [] }
        let later = candles.suffix(24).min { $0.low < $1.low } ?? last
        let size = high.high - low.low
        return [
            ChartDrawing(id: UUID(), shape: .zone(low.low, low.low + size * 0.14), label: "Buyers stepped in", reason: "It turned around here twice in three days."),
            ChartDrawing(id: UUID(), shape: .level(high.high), label: "Last top", reason: "Sellers have been waiting at this price."),
            ChartDrawing(id: UUID(), shape: .line(.init(time: low.time, price: low.low), .init(time: later.time, price: later.low)), label: "Higher lows", reason: "Every dip since ended higher than the one before."),
            ChartDrawing(id: UUID(), shape: .marker(.init(time: high.time, price: high.high)), label: "Rejected", reason: "A long wick: it got there and was sold at once."),
            ChartDrawing(id: UUID(), shape: .plan(isLong: true, entry: last.close, stop: last.close - size * 0.25, target: last.close + size * 0.5), label: "Two to one", reason: "Risks one part to win two. Out at the red line, whatever happens."),
        ]
    }
}
#endif
