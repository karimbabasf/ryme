// From CandleKit 0.2.0 by Lalana (MIT License), github.com/LalanaChami/CandleKit. Changed for Ryme: not public, only what
// this chart uses. See Resources/Icon-Licenses.txt.
import Foundation

/// The part of the candles that is in sight. Candle `i` takes the place from `i` to `i + 1`, so a night or a weekend
/// without trades leaves no hole.
struct Viewport: Equatable, Sendable {
    /// The place at the right edge. Between two whole numbers while it is dragged.
    var rightEdge: Double
    /// How wide one candle is, in points.
    var spacing: Double

    static let zoom = 2.0...24.0
    /// About 60 candles on a phone.
    static let usual = 5.0
    /// Empty places after the newest candle.
    static let ahead = 4.0

    static func latest(count: Int, spacing: Double = usual) -> Viewport { Viewport(rightEdge: Double(count) + ahead, spacing: spacing) }

    func leftEdge(width: Double) -> Double { rightEdge - width / spacing }
    func position(atX x: Double, width: Double) -> Double { rightEdge - (width - x) / spacing }
    func x(atPosition position: Double, width: Double) -> Double { width - (rightEdge - position) * spacing }
    func center(of candle: Int, width: Double) -> Double { x(atPosition: Double(candle) + 0.5, width: width) }

    /// The candle under a finger. Nil without any.
    func candle(atX x: Double, width: Double, count: Int) -> Int? {
        let raw = position(atX: x, width: width).rounded(.down)
        guard count > 0, raw.isFinite else { return nil }
        return Int(min(max(raw, 0), Double(count - 1)))
    }

    /// Every candle that is at least partly in sight.
    func visible(width: Double, count: Int) -> Range<Int> {
        guard count > 0, spacing > 0, width > 0, rightEdge.isFinite else { return 0..<0 }
        let lower = Int(min(max(leftEdge(width: width).rounded(.down), 0), Double(count)))
        let upper = Int(min(max(rightEdge.rounded(.up), 0), Double(count)))
        return lower..<max(lower, upper)
    }

    /// To the right shows older candles.
    mutating func pan(by points: Double) {
        guard spacing > 0, points.isFinite else { return }
        rightEdge -= points / spacing
    }

    /// The place under the fingers stays under them.
    mutating func zoom(by scale: Double, around x: Double, width: Double) {
        guard scale.isFinite, scale > 0, spacing > 0 else { return }
        let anchor = position(atX: x, width: width)
        let next = min(max(spacing * scale, Self.zoom.lowerBound), Self.zoom.upperBound)
        rightEdge = anchor + (width - x) / next
        spacing = next
    }

    /// How far the right edge may go: half a page past the newest, and half a page before the oldest.
    func limits(count: Int, width: Double) -> ClosedRange<Double> {
        let half = width / spacing / 2, latest = Double(count)
        return min(latest, half)...max(latest + Self.ahead, latest + half / 2)
    }

    func clamped(count: Int, width: Double) -> Viewport {
        guard width > 0 else { return self }
        let limits = limits(count: count, width: width)
        return Viewport(rightEdge: min(max(rightEdge, limits.lowerBound), limits.upperBound), spacing: spacing)
    }
}
