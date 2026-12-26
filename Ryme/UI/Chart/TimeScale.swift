// From CandleKit 0.2.0 by Lalana (MIT License), github.com/LalanaChami/CandleKit. Changed for Ryme: not public, only what
// this chart uses, and the labels in our own words. See Resources/Icon-Licenses.txt.
import Foundation

/// Where the times under the chart go, and how much of a date each one says.
enum TimeScale {
    enum Unit: Int, Comparable {
        case time, day, month, year
        static func < (a: Unit, b: Unit) -> Bool { a.rawValue < b.rawValue }
    }

    struct Tick: Equatable {
        let candle: Int
        let date: Date
        let unit: Unit

        var text: String {
            switch unit {
            case .time: date.formatted(.dateTime.hour().minute())
            case .day: date.formatted(.dateTime.day().month(.abbreviated))
            case .month: date.formatted(.dateTime.month(.abbreviated))
            case .year: date.formatted(.dateTime.year())
            }
        }
    }

    private static let steps = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 72, 96]

    /// The smallest even number of candles that keeps two labels this far apart.
    static func stride(spacing: Double, apart: Double) -> Int {
        guard spacing > 0, apart.isFinite else { return 1 }
        let needed = apart / spacing
        var factor = 1
        while factor < 1_000_000 {
            for step in steps where Double(step * factor) >= needed { return step * factor }
            factor *= 10
        }
        return factor
    }

    /// They sit on whole multiples of the stride, counted from a fixed moment, so they stay with their candle while it is
    /// dragged and when older ones come in front. One that starts a new day, month or year says that instead.
    static func ticks(for candles: [Candle], in visible: Range<Int>, spacing: Double, span: CandleSpan, apart: Double = 84, calendar: Calendar = .current) -> [Tick] {
        let visible = visible.clamped(to: 0..<candles.count)
        guard let first = visible.first else { return [] }
        let every = stride(spacing: spacing, apart: apart)
        func place(_ index: Int) -> Int { Int((candles[index].time.timeIntervalSinceReferenceDate / span.seconds).rounded()) }
        let base: Unit = span.seconds < 86_400 ? .time : .day
        let start = first + (every - place(first) % every) % every
        return Swift.stride(from: start, to: visible.upperBound, by: every).map { index in
            let date = candles[index].time
            let unit = index >= every ? max(base, changed(from: candles[index - every].time, to: date, calendar)) : base
            return Tick(candle: index, date: date, unit: unit)
        }
    }

    static func changed(from before: Date, to after: Date, _ calendar: Calendar) -> Unit {
        let old = calendar.dateComponents([.year, .month, .day], from: before), new = calendar.dateComponents([.year, .month, .day], from: after)
        if old.year != new.year { return .year }
        if old.month != new.month { return .month }
        return old.day != new.day ? .day : .time
    }
}
