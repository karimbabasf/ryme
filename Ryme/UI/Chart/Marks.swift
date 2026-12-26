import Foundation

/// What of the agent's drawings still makes sense at this zoom. They were made on one timeframe. On a longer one a line of
/// three hours is a few points wide and every mark of a day lies on one spot. What is too small to be read is left as a
/// dot, dots on one spot become one, and names that would cover each other become one name with all their numbers. So
/// nothing goes missing without a trace: "Why" has the same numbers, all of them.
struct Marks {
    struct Dot: Equatable {
        var x: Double, y: Double
        /// Places in the list of drawings, which are the numbers under "Why" less one.
        var members: [Int]
    }

    struct Name: Equatable {
        var members: [Int]
        /// Where its mark is.
        var x: Double, y: Double
        /// How far over its mark it stands. A line has its name on it, a dot under it.
        var lift = 0.0
    }

    struct Placed: Equatable {
        var members: [Int]
        var box: CGRect
        /// The height of its mark, for a name that stands off it. One step is enough to look lost.
        var far: Double?
    }

    /// The least width of a line, and the least height of a plan, that still reads as one.
    static let shortest = 36.0, flattest = 28.0
    /// Two dots nearer than this are one.
    static let apart = 16.0

    /// Drawn as they are: the levels, zones, lines and plans that are big enough.
    private(set) var whole: Set<Int> = []
    private(set) var dots: [Dot] = []

    /// `newest` is where the newest candle is, and `plansFrom` where a plan begins, a little before it.
    init(_ drawings: [ChartDrawing], plot: CGSize, newest: Double, plansFrom: Double, x: (Date) -> Double, y: (Double) -> Double) {
        func add(_ index: Int, _ x: Double, _ y: Double) {
            guard x > -4, x < plot.width + 4, y > -4, y < plot.height + 4 else { return }
            if let near = dots.firstIndex(where: { abs($0.x - x) < Self.apart && abs($0.y - y) < Self.apart }) { dots[near].members.append(index) } else { dots.append(Dot(x: x, y: y, members: [index])) }
        }
        for (index, drawing) in drawings.enumerated() {
            switch drawing.shape {
            case .level(let price):
                if 0...plot.height ~= y(price) { whole.insert(index) }
            case .zone(let a, let b):
                if y(min(a, b)) >= 0, y(max(a, b)) <= plot.height { whole.insert(index) }
            case .plan(_, let entry, let stop, let target):
                let top = min(y(stop), y(target)), bottom = max(y(stop), y(target))
                guard plansFrom < plot.width, bottom >= 0, top <= plot.height else { continue }
                if bottom - top >= Self.flattest { whole.insert(index) } else { add(index, min(newest, plot.width), y(entry)) }
            case .line(let a, let b):
                let (start, end) = (x(a.time), x(b.time))
                guard max(start, end) > 0, min(start, end) < plot.width else { continue }
                if abs(end - start) >= Self.shortest { whole.insert(index) } else { add(index, (start + end) / 2, (y(a.price) + y(b.price)) / 2) }
            case .marker(let spot): add(index, x(spot.time), y(spot.price))
            }
        }
    }

    /// Every name beside its mark, or up to three steps up or down until it covers none of `avoiding`, which is the candles and the
    /// dots. With no such place it goes where it covers no other name, and joins the one in its way when that doesn't help. No two
    /// ever lie over each other.
    static func place(_ names: [Name], tall: Double, in plot: CGSize, avoiding candles: [CGRect] = [], wide: (Name) -> Double) -> [Placed] {
        var placed: [Placed] = []
        let step = tall + 2
        func isClear(_ box: CGRect) -> Bool { !candles.contains { $0.intersects(box) } }
        /// From a name that stands off its mark back to it.
        func way(_ name: Name, _ box: CGRect) -> CGRect? {
            let mark = name.y + name.lift
            guard name.members.count == 1, abs(box.midY - mark) > max(tall / 2, name.lift) + 2 else { return nil }
            return CGRect(x: box.minX + tall / 2 - 0.5, y: min(mark, box.maxY), width: 1, height: abs(mark - (mark > box.midY ? box.maxY : box.minY)))
        }
        func put(_ name: Name, _ box: CGRect) {
            // No line through the candles either.
            placed.append(Placed(members: name.members, box: box, far: way(name, box).flatMap { isClear($0) ? name.y + name.lift : nil }))
        }
        for name in names {
            func box(_ name: Name, moved: Double = 0) -> CGRect {
                let width = min(wide(name), plot.width - 4)
                return CGRect(x: min(max(name.x, 2), max(2, plot.width - width - 2)), y: min(max(name.y - tall / 2, 0), plot.height - tall) + moved, width: width, height: tall)
            }
            func isFree(_ box: CGRect) -> Bool { box.minY >= 0 && box.maxY <= plot.height && !placed.contains { $0.box.intersects(box) } }
            // Under a dot is as near as over it. One step down would be on it.
            let down = name.lift > 0 ? name.lift * 2 : step
            let close = [0, down, -step], free = (close + [down + step, -2 * step, down + 2 * step, -3 * step]).map { box(name, moved: $0) }.filter(isFree)
            if let spot = free.first(where: { isClear($0) && way(name, $0).map(isClear) != false }) ?? close.map({ box(name, moved: $0) }).first(where: isFree) {
                put(name, spot)
                continue
            }
            // Into the one it would cover, and that into the next, until nothing is covered.
            var joined = name, home = box(name)
            while let index = placed.firstIndex(where: { $0.box.intersects(home) }) {
                let other = placed.remove(at: index)
                joined = Name(members: (other.members + joined.members).sorted(), x: min(other.box.minX, joined.x), y: other.box.midY)
                home = box(joined)
            }
            put(joined, home)
        }
        return placed
    }
}
