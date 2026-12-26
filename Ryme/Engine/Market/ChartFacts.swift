import Foundation

/// What can be said about a chart without looking at it: where it turned, where it was held up, which way it leans. Every
/// point has a name, and the model draws by name, so nothing it draws can sit at a price that never was.
struct ChartFacts: Equatable, Sendable {
    enum Trend: String, Sendable { case up, down, sideways }

    struct Level: Equatable, Sendable {
        let id: String, price: Double, touches: Int, time: Date
    }

    struct Swing: Equatable, Sendable {
        let id: String, time: Date, price: Double, isHigh: Bool
    }

    let last: Double
    let lastTime: Date
    /// From the first candle to the last.
    let change: Double
    let high: ChartDrawing.Spot, low: ChartDrawing.Spot
    let trend: Trend
    /// The usual size of one candle, as a share of the price.
    let swing: Double
    /// The last few candles against the usual volume.
    let volume: Double?
    /// The nearest first.
    let supports: [Level], resistances: [Level]
    /// The newest first: H1 is the last high, L1 the last low.
    let swings: [Swing]

    /// Nil with fewer candles than a pattern needs.
    init?(_ candles: [Candle]) {
        guard candles.count >= 12, let first = candles.first, let end = candles.last else { return nil }
        last = end.close
        lastTime = end.time
        change = end.close / first.open - 1
        let top = candles.max { $0.high < $1.high }!, bottom = candles.min { $0.low < $1.low }!
        high = .init(time: top.time, price: top.high)
        low = .init(time: bottom.time, price: bottom.low)
        let ranges = zip(candles, candles.dropFirst()).map { before, candle in max(candle.high, before.close) - min(candle.low, before.close) }
        let usual = ranges.suffix(60).reduce(0, +) / Double(min(60, ranges.count))
        swing = usual / end.close

        let turns = Self.turns(candles, reach: max(2, min(5, candles.count / 24)))
        var highs = 0, lows = 0
        swings = turns.reversed().compactMap { turn in
            if turn.isHigh { highs += 1 } else { lows += 1 }
            let count = turn.isHigh ? highs : lows
            return count > 4 ? nil : Swing(id: (turn.isHigh ? "H" : "L") + String(count), time: candles[turn.index].time, price: turn.price, isHigh: turn.isHigh)
        }
        let levels = Self.levels(turns, candles, width: max(usual * 0.75, end.close * 0.0005))
        func named(_ letter: String, _ rows: [(price: Double, touches: Int, time: Date)]) -> [Level] {
            rows.prefix(3).enumerated().map { Level(id: letter + String($0.offset + 1), price: $0.element.price, touches: $0.element.touches, time: $0.element.time) }
        }
        let gap = usual * 0.15
        supports = named("S", levels.filter { $0.price < end.close - gap }.sorted { $0.price > $1.price })
        resistances = named("R", levels.filter { $0.price > end.close + gap }.sorted { $0.price < $1.price })
        trend = Self.trend(candles, turns, usual)

        let volumes = candles.dropLast().map(\.volume), recent = volumes.suffix(5), before = volumes.dropLast(5).suffix(60).sorted()
        volume = before.count < 20 || before[before.count / 2] <= 0 ? nil : recent.reduce(0, +) / Double(recent.count) / before[before.count / 2]
    }

    private struct Turn { let index: Int, price: Double, isHigh: Bool }

    /// Candles that stick out above or below everything near them.
    private static func turns(_ candles: [Candle], reach: Int) -> [Turn] {
        var found: [Turn] = []
        for index in reach..<(candles.count - reach) {
            let near = (index - reach...index + reach).filter { $0 != index }
            // The first of two equal ones counts, so a flat top is one top.
            if near.allSatisfy({ candles[$0].high < candles[index].high || ($0 > index && candles[$0].high == candles[index].high) }) { found.append(Turn(index: index, price: candles[index].high, isHigh: true)) }
            if near.allSatisfy({ candles[$0].low > candles[index].low || ($0 > index && candles[$0].low == candles[index].low) }) { found.append(Turn(index: index, price: candles[index].low, isHigh: false)) }
        }
        return found
    }

    /// Turns at nearly the same price are one level, and the more there are the more it counts.
    private static func levels(_ turns: [Turn], _ candles: [Candle], width: Double) -> [(price: Double, touches: Int, time: Date)] {
        var groups: [[Turn]] = []
        for turn in turns.sorted(by: { $0.price < $1.price }) {
            if let group = groups.last, turn.price - group[0].price <= width { groups[groups.count - 1].append(turn) } else { groups.append([turn]) }
        }
        let ranked = groups.map { group in
            // A price that was really reached, and not an average of several.
            let middle = group[group.count / 2], latest = group.map(\.index).max()!
            return (row: (price: middle.price, touches: group.count, time: candles[latest].time), weight: Double(group.count) + Double(latest) / Double(candles.count))
        }
        return ranked.sorted { $0.weight > $1.weight }.prefix(8).map(\.row)
    }

    private static func trend(_ candles: [Candle], _ turns: [Turn], _ usual: Double) -> Trend {
        func average(_ length: Int) -> Double {
            let part = candles.suffix(length).map(\.close)
            return part.reduce(0, +) / Double(part.count)
        }
        let short = average(min(20, candles.count / 3)), long = average(min(50, candles.count * 2 / 3)), gap = short - long
        let highs = turns.filter(\.isHigh).suffix(2).map(\.price), lows = turns.filter { !$0.isHigh }.suffix(2).map(\.price)
        let climbs = (highs.count == 2 && highs[1] > highs[0] ? 1 : 0) + (lows.count == 2 && lows[1] > lows[0] ? 1 : 0)
        let falls = (highs.count == 2 && highs[1] < highs[0] ? 1 : 0) + (lows.count == 2 && lows[1] < lows[0] ? 1 : 0)
        if gap > usual * 0.5, climbs >= falls { return .up }
        if gap < -usual * 0.5, falls >= climbs { return .down }
        return .sideways
    }

    // MARK: For the model

    /// About 250 tokens. Never the candles themselves.
    func text(_ name: String, _ span: CandleSpan, drawn: [ChartDrawing] = []) -> String {
        let english = Locale(identifier: "en_US_POSIX"), calendar = Calendar(identifier: .gregorian)
        let day = Date.VerbatimFormatStyle(format: "\(day: .defaultDigits) \(month: .abbreviated)", locale: english, timeZone: .gmt, calendar: calendar)
        let clock = Date.VerbatimFormatStyle(format: "\(day: .defaultDigits) \(month: .abbreviated) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits)", locale: english, timeZone: .gmt, calendar: calendar)
        func at(_ time: Date) -> String { time.formatted(span.seconds < 86_400 ? clock : day) }
        func price(_ value: Double) -> String { Self.price(value) }
        func share(_ value: Double) -> String { String(format: "%+.1f%%", value * 100) }
        var lines = [
            "\(name) \(span.rawValue), last \(price(last)) at \(at(lastTime)) UTC, \(share(change)) over the chart",
            "high \(price(high.price)) (\(at(high.time))), low \(price(low.price)) (\(at(low.time))), trend \(trend.rawValue), usual candle \(String(format: "%.1f%%", swing * 100))"
                + (volume.map { ", volume \(String(format: "%.1f", $0))x usual" } ?? ""),
        ]
        func list(_ rows: [Level]) -> String { rows.map { "\($0.id) \(price($0.price)) x\($0.touches)" }.joined(separator: ", ") }
        if !supports.isEmpty { lines.append("supports: " + list(supports)) }
        if !resistances.isEmpty { lines.append("resistances: " + list(resistances)) }
        if !swings.isEmpty { lines.append("turns: " + swings.map { "\($0.id) \(price($0.price)) \(at($0.time))" }.joined(separator: ", ")) }
        if !drawn.isEmpty { lines.append("drawn now: " + drawn.map(\.label).joined(separator: ", ")) }
        return lines.joined(separator: "\n")
    }

    /// Five digits that mean something, for any size of price.
    static func price(_ value: Double) -> String {
        guard value > 0 else { return "0" }
        let places = max(0, min(12, 4 - Int(floor(log10(value)))))
        var text = String(format: "%.\(places)f", value)
        if text.contains(".") { while text.hasSuffix("0") { text.removeLast() }; if text.hasSuffix(".") { text.removeLast() } }
        return text
    }

    /// The point a name stands for.
    func spot(_ name: String) -> ChartDrawing.Spot? {
        switch name.uppercased() {
        case "LAST": return .init(time: lastTime, price: last)
        case "HIGH": return high
        case "LOW": return low
        case let id:
            if let level = (supports + resistances).first(where: { $0.id == id }) { return .init(time: level.time, price: level.price) }
            return swings.first { $0.id == id }.map { .init(time: $0.time, price: $0.price) }
        }
    }
}

/// Turns what the model wants to draw into drawings, or says why not. One bad line does not spoil the others.
enum ChartDraft {
    static let most = 6

    struct Result: Equatable, Sendable {
        var drawings: [ChartDrawing] = []
        /// Short reasons for the model, such as "line 2: there is no S4 on this chart".
        var dropped: [String] = []
    }

    private struct Refusal: Error { let reason: String }

    static func read(_ items: [JSON], _ facts: ChartFacts, _ candles: [Candle]) -> Result {
        var result = Result()
        for (index, item) in items.enumerated() {
            do throws(Refusal) {
                guard result.drawings.count < most else { throw Refusal(reason: "only \(most) drawings fit") }
                let shape = try shape(item, facts, candles)
                result.drawings.append(ChartDrawing(id: UUID(), shape: shape, label: label(item["label"]?.text, shape), reason: line(item["why"]?.text ?? item["reason"]?.text, 90) ?? ""))
            } catch { result.dropped.append("\(item["type"]?.text.flatMap { line($0, 12) } ?? "item") \(index + 1): \(error.reason)") }
        }
        return result
    }

    private static func shape(_ item: JSON, _ facts: ChartFacts, _ candles: [Candle]) throws(Refusal) -> ChartDrawing.Shape {
        func spot(_ field: String) throws(Refusal) -> ChartDrawing.Spot {
            switch item[field] {
            case .string(let name)?:
                guard let found = facts.spot(name) else { throw Refusal(reason: "there is no \(line(name, 12) ?? "such point") on this chart") }
                return found
            case .object(let fields)?:
                // A candle by its time, and one of its four prices.
                guard let text = fields["t"], let seconds = text.double ?? text.text.flatMap(Date.init(iso:))?.timeIntervalSince1970 else { throw Refusal(reason: "\(field) needs a time") }
                guard let candle = candles.first(where: { abs($0.time.timeIntervalSince1970 - seconds) < 1 }) else { throw Refusal(reason: "no candle starts at that time") }
                let price: Double? = switch fields["field"]?.text { case "o": candle.open; case "h": candle.high; case "l": candle.low; case "c", nil: candle.close; default: nil }
                guard let price else { throw Refusal(reason: "field is o, h, l or c") }
                return .init(time: candle.time, price: price)
            case nil: throw Refusal(reason: "\(field) is missing")
            default: throw Refusal(reason: "\(field) has to be a named point, not a number")
            }
        }
        switch item["type"]?.text {
        case "level": return .level(try spot("at").price)
        case "zone":
            let (a, b) = (try spot("from").price, try spot("to").price)
            guard a != b else { throw Refusal(reason: "a zone needs two different prices") }
            return .zone(min(a, b), max(a, b))
        case "line":
            let (a, b) = (try spot("from"), try spot("to"))
            guard a.time != b.time else { throw Refusal(reason: "a line needs two different times") }
            return a.time < b.time ? .line(a, b) : .line(b, a)
        case "marker": return .marker(try spot("at"))
        case "plan":
            let isLong = item["side"]?.text != "short", entry = try spot("entry").price, stop = try spot("stop").price
            let target: Double
            // The one price that may be new: where somebody hopes it goes. Not further than one chart's height past its edge.
            if case .number? = item["target"], let wish = item["target"]?.double {
                let height = facts.high.price - facts.low.price
                guard wish > 0, wish <= facts.high.price + height, wish >= facts.low.price - height else { throw Refusal(reason: "the target is too far off this chart") }
                target = wish
            } else { target = try spot("target").price }
            guard isLong ? stop < entry && target > entry : stop > entry && target < entry else { throw Refusal(reason: "stop and target are on the wrong sides of the entry") }
            return .plan(isLong: isLong, entry: entry, stop: stop, target: target)
        default: throw Refusal(reason: "type is level, zone, line, marker or plan")
        }
    }

    private static func label(_ text: String?, _ shape: ChartDrawing.Shape) -> String {
        if let text = line(text, 24) { return text }
        return switch shape {
        case .level: String(localized: "Level")
        case .zone: String(localized: "Zone")
        case .line: String(localized: "Trend line")
        case .marker: String(localized: "Turn")
        case .plan(let isLong, _, _, _): isLong ? String(localized: "Buy plan") : String(localized: "Sell plan")
        }
    }

    /// Cut at a word, so a label never ends halfway through one.
    private static func line(_ text: String?, _ most: Int) -> String? {
        guard let whole = Foreign.line(text, most: 400) else { return nil }
        guard whole.count > most else { return whole }
        var kept = ""
        for word in whole.split(separator: " ") {
            if kept.count + word.count + 1 > most { break }
            kept += kept.isEmpty ? String(word) : " " + word
        }
        return kept.isEmpty ? String(whole.prefix(most)) : kept
    }
}
