// From CandleKit 0.2.0 by Lalana (MIT License), github.com/LalanaChami/CandleKit. Changed for Ryme: not public, only what
// this chart uses. See Resources/Icon-Licenses.txt.
import Foundation

/// Prices from bottom to top, over a height in points.
struct PriceScale: Equatable {
    var range: ClosedRange<Double>
    let height: Double

    func y(_ price: Double) -> Double {
        let size = range.upperBound - range.lowerBound
        return size > 0 ? height - (price - range.lowerBound) / size * height : height / 2
    }

    func price(atY y: Double) -> Double {
        range.lowerBound + (height > 0 ? (height - y) / height : 0) * (range.upperBound - range.lowerBound)
    }

    /// From the lowest low to the highest high in sight, with some air. Marks that are near come into it too. One far
    /// away does not, or it would press the candles flat.
    static func fitting(_ candles: [Candle], in visible: Range<Int>, with marks: [Double] = [], air: Double = 0.08) -> ClosedRange<Double>? {
        let visible = visible.clamped(to: 0..<candles.count)
        var low = Double.infinity, high = -Double.infinity
        for index in visible {
            low = min(low, candles[index].low)
            high = max(high, candles[index].high)
        }
        guard low.isFinite, high.isFinite else { return nil }
        let size = high - low
        for mark in marks where mark > low - size && mark < high + size {
            low = min(low, mark)
            high = max(high, mark)
        }
        // A coin that stands still is a line in the middle, and not a storm.
        let extra = high > low ? max((high - low) * air, high * 0.0002) : max(abs(high) * 0.01, .leastNonzeroMagnitude)
        return (low - extra)...(high + extra)
    }

    /// Round prices at steps of 1, 2 or 5, and the decimals it takes to tell two of them apart.
    static func ticks(in range: ClosedRange<Double>, about count: Int) -> (values: [Double], digits: Int) {
        let size = range.upperBound - range.lowerBound
        guard size > 0, size.isFinite, count > 0 else { return ([], 0) }
        let step = niceStep(size / Double(count))
        let first = (range.lowerBound / step).rounded(.up), last = (range.upperBound / step).rounded(.down)
        guard first <= last, last - first < 1000 else { return ([], 0) }
        return (stride(from: first, through: last, by: 1).map { $0 * step }, digits(for: step))
    }

    static func niceStep(_ rough: Double) -> Double {
        let size = pow(10, log10(rough).rounded(.down)), rest = rough / size
        return (rest <= 1 ? 1 : rest <= 2 ? 2 : rest <= 5 ? 5 : 10) * size
    }

    static func digits(for step: Double) -> Int {
        guard step > 0, step.isFinite else { return 0 }
        // The bit extra takes care of logarithms such as -0.9999999999999999.
        return min(12, max(0, Int(-(log10(step) + 1e-9).rounded(.down))))
    }

    /// Cents from a dollar up, and four digits that mean something below it.
    static func digits(forPrice price: Double) -> Int {
        let size = abs(price)
        guard size.isFinite, size > 0, size < 1 else { return 2 }
        return min(12, Int(-log10(size).rounded(.down)) + 3)
    }
}
