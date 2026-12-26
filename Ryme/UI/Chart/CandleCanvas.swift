import SwiftUI

/// Draws what is in sight and nothing else: candles, what the agent drew, prices on the right and times below.
/// It is the only view that is drawn again while a finger moves.
struct CandleCanvas: View {
    let chart: CandleChart
    /// What it lies on, behind the words on the chart.
    let ground: Color
    /// On a card, more than three names would hide the candles. Then the numbers are enough, and "Why" has the names.
    var isBig = false
    @Environment(\.dynamicTypeSize) private var typeSize

    nonisolated static let times = 22.0

    var body: some View {
        let candles = chart.candles, view = chart.view, prices = chart.prices, held = chart.held, drawings = chart.drawings, reveal = chart.reveal, span = chart.shown, axis = chart.axis
        // Off the timeframe they were made on, the marks stand close together, and their names would cover the candles.
        let isElsewhere = span != chart.ask.span
        // The prices have so much room and no more.
        let scale = typeSize.isAccessibilitySize ? 1.2 : 1
        Canvas { context, size in
            let plot = CGSize(width: size.width - axis, height: size.height - Self.times)
            guard plot.width > 0, plot.height > 0, !candles.isEmpty else { return }
            let pen = Pen(candles: candles, view: view, scale: PriceScale(range: prices, height: plot.height), plot: plot, axis: axis, ground: ground, size: 11 * scale)
            var inside = context
            inside.clip(to: Path(CGRect(origin: .zero, size: plot)))
            let drawn = Array(drawings.prefix(6)), marks = pen.marks(drawn), whole = marks.whole.sorted()
            for index in whole { pen.fill(drawn[index], reveal, in: &inside) }
            pen.candles(in: &inside)
            var names: [Marks.Name] = []
            for index in whole { names.append(pen.line(drawn[index], index, reveal, in: &inside)) }
            for dot in marks.dots { names.append(pen.dot(dot, reveal, in: &inside)) }
            pen.prices(in: &context)
            pen.times(in: &context, span: span)
            // Under the names, or the line of the price runs through their numbers.
            let isHeld = held.map { $0.candle < candles.count } ?? false
            if !isHeld { pen.last(in: &context) }
            pen.write(names, past: marks.dots.map { CGRect(x: $0.x - 4, y: $0.y - 4, width: 8, height: 8) }, drawn, reveal, areShort: isElsewhere || (!isBig && drawings.count > 3), in: &inside)
            if let held, isHeld { pen.cross(held, in: &context) }
        }
    }
}

private struct Pen {
    let candles: [Candle]
    let view: Viewport
    let scale: PriceScale
    let plot: CGSize
    let axis: Double
    let ground: Color
    let size: Double

    private static let up = Theme.up, down = Theme.down

    private func x(_ candle: Int) -> Double { view.center(of: candle, width: plot.width) }

    /// A time anywhere on the chart, between two candles or past the last one.
    private func x(_ date: Date) -> Double {
        guard let first = candles.first, let last = candles.last else { return 0 }
        guard candles.count > 1, date > first.time, date < last.time else {
            let step = candles.count > 1 ? (last.time.timeIntervalSince(first.time)) / Double(candles.count - 1) : 1
            let anchor = date <= first.time ? (0, first.time) : (candles.count - 1, last.time)
            return view.x(atPosition: Double(anchor.0) + 0.5 + date.timeIntervalSince(anchor.1) / max(step, 1), width: plot.width)
        }
        var low = 0, high = candles.count - 1
        while high - low > 1 {
            let middle = (low + high) / 2
            if candles[middle].time <= date { low = middle } else { high = middle }
        }
        let part = date.timeIntervalSince(candles[low].time) / max(1, candles[high].time.timeIntervalSince(candles[low].time))
        return view.x(atPosition: Double(low) + 0.5 + part, width: plot.width)
    }

    // MARK: Candles

    /// Two colors, so two shapes and two lines, however many candles there are.
    func candles(in context: inout GraphicsContext) {
        var bodies = (up: Path(), down: Path()), wicks = (up: Path(), down: Path())
        let width = max(1, min(view.spacing * 0.7, view.spacing - 1)), corner = min(1.5, width / 4)
        for index in view.visible(width: plot.width, count: candles.count) {
            let candle = candles[index], x = x(index), isUp = candle.close >= candle.open
            let top = scale.y(max(candle.open, candle.close)), bottom = scale.y(min(candle.open, candle.close))
            let body = CGRect(x: x - width / 2, y: top, width: width, height: max(1, bottom - top))
            var wick = Path()
            wick.move(to: CGPoint(x: x, y: scale.y(candle.high)))
            wick.addLine(to: CGPoint(x: x, y: scale.y(candle.low)))
            if isUp {
                bodies.up.addRoundedRect(in: body, cornerSize: CGSize(width: corner, height: corner))
                wicks.up.addPath(wick)
            } else {
                bodies.down.addRoundedRect(in: body, cornerSize: CGSize(width: corner, height: corner))
                wicks.down.addPath(wick)
            }
        }
        context.stroke(wicks.up, with: .color(Self.up), lineWidth: 1)
        context.stroke(wicks.down, with: .color(Self.down), lineWidth: 1)
        context.fill(bodies.up, with: .color(Self.up))
        context.fill(bodies.down, with: .color(Self.down))
    }

    /// Where the candles in sight are, from high to low, with a little air.
    private var boxes: [CGRect] {
        let width = max(1, min(view.spacing * 0.7, view.spacing - 1))
        return view.visible(width: plot.width, count: candles.count).map { index in
            let top = scale.y(candles[index].high), bottom = scale.y(candles[index].low)
            return CGRect(x: x(index) - width / 2 - 2, y: top - 2, width: width + 4, height: bottom - top + 4)
        }
    }

    // MARK: What the agent drew

    func marks(_ drawings: [ChartDrawing]) -> Marks { Marks(drawings, plot: plot, newest: x(candles.count - 1), plansFrom: planStart, x: x, y: scale.y) }

    func fill(_ drawing: ChartDrawing, _ reveal: Double, in context: inout GraphicsContext) {
        func band(_ a: Double, _ b: Double, from x: Double = 0, _ color: Color, _ strength: Double) {
            let top = scale.y(max(a, b)), bottom = scale.y(min(a, b))
            context.fill(Path(CGRect(x: x, y: top, width: plot.width - x, height: max(1, bottom - top))), with: .color(color.opacity(strength * reveal)))
        }
        switch drawing.shape {
        case .zone(let a, let b): band(a, b, Theme.ink, 0.08)
        case .plan(_, let entry, let stop, let target):
            let start = planStart
            guard start < plot.width else { return }
            band(entry, target, from: start, Self.up, 0.14)
            band(entry, stop, from: start, Self.down, 0.14)
        case .level, .line, .marker: break
        }
    }

    /// A plan belongs to now: it starts a little before the newest candle, and leaves with it.
    private var planStart: Double { max(0, x(candles.count - 1) - view.spacing * 16) }

    /// Lines draw themselves from left to right. Gives back where the name goes.
    func line(_ drawing: ChartDrawing, _ index: Int, _ reveal: Double, in context: inout GraphicsContext) -> Marks.Name {
        let share = 1 - pow(1 - reveal, 3)
        func name(_ x: Double, _ y: Double) -> Marks.Name { .init(members: [index], x: x, y: y) }
        func rule(_ price: Double, from start: Double = 0, _ color: Color = Theme.ink) {
            var path = Path()
            path.move(to: CGPoint(x: start, y: scale.y(price)))
            path.addLine(to: CGPoint(x: start + (plot.width - start) * share, y: scale.y(price)))
            context.stroke(path, with: .color(color), lineWidth: 1.25)
        }
        switch drawing.shape {
        case .level(let price):
            rule(price)
            return name(8, scale.y(price))
        case .zone(let a, let b):
            return name(8, (min(max(scale.y(a), 0), plot.height) + min(max(scale.y(b), 0), plot.height)) / 2)
        case .line(let a, let b):
            let start = CGPoint(x: x(a.time), y: scale.y(a.price)), end = CGPoint(x: x(b.time), y: scale.y(b.price))
            var path = Path()
            path.move(to: start)
            path.addLine(to: CGPoint(x: start.x + (end.x - start.x) * share, y: start.y + (end.y - start.y) * share))
            context.stroke(path, with: .color(Theme.ink), style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
            // At the start of the line, or at the edge while that is out of sight.
            let left = start.x <= end.x ? start : end, right = start.x <= end.x ? end : start
            let place = max(left.x, 0), part = right.x > left.x ? min(1, max(0, (place - left.x) / (right.x - left.x))) : 0
            return name(place + 8, left.y + (right.y - left.y) * part)
        case .plan(_, let entry, let stop, let target):
            let start = planStart
            rule(entry, from: start)
            rule(target, from: start, Self.up)
            rule(stop, from: start, Self.down)
            return name(start + 8, scale.y(entry))
        case .marker(let spot): return name(x(spot.time), scale.y(spot.price))
        }
    }

    /// A marker, or what is too small here to be more than one.
    func dot(_ dot: Marks.Dot, _ reveal: Double, in context: inout GraphicsContext) -> Marks.Name {
        context.fill(Path(ellipseIn: CGRect(x: dot.x - 4, y: dot.y - 4, width: 8, height: 8)), with: .color(Theme.ink.opacity(1 - pow(1 - reveal, 3))))
        return .init(members: dot.members, x: dot.x - 12, y: dot.y - 18, lift: 18)
    }

    /// The number is the one under "Why". A name for several marks has only their numbers.
    func write(_ names: [Marks.Name], past dots: [CGRect], _ drawings: [ChartDrawing], _ reveal: Double, areShort: Bool, in context: inout GraphicsContext) {
        var copy = context
        copy.opacity = 1 - pow(1 - reveal, 3)
        func words(_ members: [Int]) -> GraphicsContext.ResolvedText? {
            guard members.count == 1, !areShort, !drawings[members[0]].label.isEmpty else { return nil }
            return copy.resolve(Text(verbatim: drawings[members[0]].label).font(.custom(Geist.Weight.medium.rawValue, fixedSize: size)).foregroundStyle(Theme.ink))
        }
        func numbers(_ members: [Int]) -> GraphicsContext.ResolvedText {
            copy.resolve(Text(verbatim: members.map { "\($0 + 1)" }.joined(separator: ", ")).font(.custom(Geist.Weight.semibold.rawValue, fixedSize: size - 1)).foregroundStyle(Theme.ground))
        }
        let round = size + 4, tall = round + 4, most = CGSize(width: plot.width, height: 40)
        func sign(_ members: [Int]) -> Double { members.count == 1 ? round : numbers(members).measure(in: most).width + 10 }
        guard !names.isEmpty else { return }
        for name in Marks.place(names, tall: tall, in: plot, avoiding: boxes + dots, wide: { sign($0.members) + 4 + (words($0.members).map { $0.measure(in: most).width + 8 } ?? 0) }) {
            if let far = name.far {
                var path = Path()
                path.move(to: CGPoint(x: name.box.minX + 2 + round / 2, y: name.box.midY))
                path.addLine(to: CGPoint(x: name.box.minX + 2 + round / 2, y: far))
                copy.stroke(path, with: .color(Theme.ink), lineWidth: 1)
            }
            copy.fill(Path(roundedRect: name.box, cornerRadius: tall / 2), with: .color(ground))
            let dot = CGRect(x: name.box.minX + 2, y: name.box.minY + 2, width: sign(name.members), height: round)
            copy.fill(Path(roundedRect: dot, cornerRadius: round / 2), with: .color(Theme.ink))
            copy.draw(numbers(name.members), at: CGPoint(x: dot.midX, y: dot.midY))
            if let words = words(name.members) { copy.draw(words, at: CGPoint(x: dot.maxX + 5, y: name.box.midY), anchor: .leading) }
        }
    }

    // MARK: Around the plot

    func prices(in context: inout GraphicsContext) {
        let ticks = PriceScale.ticks(in: scale.range, about: max(2, Int(plot.height / 36)))
        let now = candles.last.map { min(max(scale.y($0.close), size), plot.height - size) } ?? -100
        for value in ticks.values {
            let y = scale.y(value)
            // Not half under the price of now.
            guard y > size / 2, y < plot.height - size / 2, abs(y - now) > size * 1.5 else { continue }
            context.draw(small(value.formatted(.number.precision(.fractionLength(ticks.digits))), Theme.dim), at: CGPoint(x: plot.width + 8, y: y), anchor: .leading)
        }
    }

    func times(in context: inout GraphicsContext, span: CandleSpan) {
        for tick in TimeScale.ticks(for: candles, in: view.visible(width: plot.width, count: candles.count), spacing: view.spacing, span: span) {
            let x = x(tick.candle)
            guard x > 20, x < plot.width - 8 else { continue }
            context.draw(small(tick.text, tick.unit == .time ? Theme.dim : Theme.ink), at: CGPoint(x: x, y: plot.height + CandleCanvas.times / 2 + 2))
        }
    }

    /// The price now, at its height on the right.
    func last(in context: inout GraphicsContext) {
        guard let last = candles.last else { return }
        let y = min(max(scale.y(last.close), size), plot.height - size)
        var path = Path()
        path.move(to: CGPoint(x: max(0, x(candles.count - 1)), y: scale.y(last.close)))
        path.addLine(to: CGPoint(x: plot.width, y: scale.y(last.close)))
        var inside = context
        inside.clip(to: Path(CGRect(origin: .zero, size: plot)))
        inside.stroke(path, with: .color(Theme.faint), lineWidth: 1)
        tag(price(last.close), at: CGPoint(x: plot.width + 4, y: y), last.close >= last.open ? Self.up : Self.down, in: &context)
    }

    func cross(_ held: CandleChart.Held, in context: inout GraphicsContext) {
        let candle = candles[held.candle], x = x(held.candle), y = held.y < 0 ? scale.y(candle.close) : min(max(held.y, 0), plot.height)
        var path = Path()
        path.move(to: CGPoint(x: x, y: 0))
        path.addLine(to: CGPoint(x: x, y: plot.height))
        path.move(to: CGPoint(x: 0, y: y))
        path.addLine(to: CGPoint(x: plot.width, y: y))
        context.stroke(path, with: .color(Theme.faint), lineWidth: 1)
        context.fill(Path(ellipseIn: CGRect(x: x - 4, y: scale.y(candle.close) - 4, width: 8, height: 8)), with: .color(Theme.ink))
        tag(price(scale.price(atY: y)), at: CGPoint(x: plot.width + 4, y: min(max(y, size), plot.height - size)), Theme.ink, in: &context)
    }

    private func tag(_ text: String, at point: CGPoint, _ color: Color, in context: inout GraphicsContext) {
        let words = context.resolve(small(text, Theme.ground, .medium)), width = min(words.measure(in: CGSize(width: 200, height: 40)).width, axis - 10)
        context.fill(Path(roundedRect: CGRect(x: point.x, y: point.y - size * 0.8, width: width + 8, height: size * 1.6), cornerRadius: 5), with: .color(color))
        context.draw(words, in: CGRect(x: point.x + 4, y: point.y - size * 0.65, width: width + 1, height: size * 1.4))
    }

    /// As many decimals as the axis has, and two more to tell the price from its neighbours.
    private func price(_ value: Double) -> String {
        let digits = PriceScale.ticks(in: scale.range, about: max(2, Int(plot.height / 36))).digits
        return value.formatted(.number.precision(.fractionLength(min(digits + (digits < 2 && abs(value) < 10_000 ? 1 : 0), 10))))
    }

    private func small(_ text: String, _ color: Color, _ weight: Geist.Weight = .regular) -> Text {
        Text(verbatim: text).font(.custom(weight.rawValue, fixedSize: size).monospacedDigit()).foregroundStyle(color)
    }
}
