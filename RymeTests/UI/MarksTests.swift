import Foundation
import Testing
@testable import Ryme

/// The agent's marks, at the zoom they were made for and at every other one.
@MainActor
struct MarksTests {
    private let ask = ChartAsk(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour), plot = CGSize(width: 300, height: 160), tall = 19.0

    /// What the chart would work out for this timeframe and this zoom, with everything the sample agent draws.
    private func work(_ drawings: [ChartDrawing], _ span: CandleSpan, spacing: Double = 5, back: Double = 0) -> (Marks, (Date) -> Double, (Double) -> Double) {
        let candles = SampleCandles.series(ask, span, count: 300)
        var view = Viewport.latest(count: candles.count, spacing: spacing)
        view.rightEdge -= back
        let range = PriceScale.fitting(candles, in: view.visible(width: plot.width, count: candles.count), with: drawings.flatMap(\.prices))!, scale = PriceScale(range: range, height: plot.height)
        let last = candles.last!.time
        let x: (Date) -> Double = { view.x(atPosition: Double(candles.count - 1) + 0.5 + $0.timeIntervalSince(last) / span.seconds, width: plot.width) }
        return (Marks(drawings, plot: plot, newest: x(last), plansFrom: max(0, x(last) - spacing * 16), x: x, y: scale.y), x, scale.y)
    }

    @Test func onItsOwnTimeframeEverythingIsDrawnAsItIs() {
        let (marks, _, _) = work(SampleCandles.drawings(for: ask), .hour)
        #expect(marks.whole == [0, 1, 2, 4] && marks.dots.map(\.members) == [[3]])
    }

    /// The case that looked messy: three days of hourly marks are a thumb's width on a chart of days.
    @Test(arguments: [CandleSpan.fourHours, .day, .week]) func onALongerOneNothingIsTooSmallToRead(_ span: CandleSpan) {
        let drawings = SampleCandles.drawings(for: ask), (marks, x, y) = work(drawings, span)
        for index in marks.whole {
            switch drawings[index].shape {
            case .line(let a, let b): #expect(abs(x(a.time) - x(b.time)) >= Marks.shortest)
            case .plan(_, _, let stop, let target): #expect(abs(y(stop) - y(target)) >= Marks.flattest)
            default: break
            }
        }
        for (index, dot) in marks.dots.enumerated() {
            for other in marks.dots.dropFirst(index + 1) { #expect(abs(dot.x - other.x) >= Marks.apart || abs(dot.y - other.y) >= Marks.apart) }
        }
        if span != .fourHours { #expect(!marks.whole.contains(2), "a line of two days is not a line here") }
    }

    /// Six marks at every timeframe and zoom, on the card and on the full screen.
    @Test func noTwoNamesEverLieOverEachOther() {
        var drawings = SampleCandles.drawings(for: ask)
        drawings.append(ChartDrawing(id: UUID(), shape: .marker(.init(time: .now.addingTimeInterval(-7200), price: drawings[4].prices[0])), label: "Now"))
        for span in CandleSpan.allCases {
            for spacing in [2.0, 3, 5, 9, 24] {
                for back in [0.0, 30, 100] {
                    let (marks, x, y) = work(drawings, span, spacing: spacing, back: back)
                    var names = marks.whole.sorted().map { index -> Marks.Name in
                        if case .line(let a, _) = drawings[index].shape { return .init(members: [index], x: max(x(a.time), 0) + 8, y: y(a.price)) }
                        return .init(members: [index], x: 8, y: y(drawings[index].prices[0]))
                    }
                    names += marks.dots.map { .init(members: $0.members, x: $0.x - 12, y: $0.y - 18) }
                    for word in [0.0, 70] {
                        let placed = Marks.place(names, tall: tall, in: plot) { $0.members.count == 1 ? tall + word : 8 + 9 * Double($0.members.count) }
                        for (index, name) in placed.enumerated() {
                            #expect(name.box.minY >= 0 && name.box.maxY <= plot.height && name.box.minX >= 0 && name.box.maxX <= plot.width)
                            #expect(!placed.dropFirst(index + 1).contains { $0.box.intersects(name.box) }, "\(span.rawValue) at \(spacing)")
                        }
                        // Each number is there once.
                        #expect(placed.flatMap(\.members).sorted() == names.flatMap(\.members).sorted())
                    }
                }
            }
        }
    }

    /// A name goes up to three steps to leave the candles in sight, and gets a line back to its mark.
    @Test func aNameStepsOffTheCandles() {
        let name = Marks.Name(members: [0], x: 100, y: 80), candle = CGRect(x: 95, y: 70, width: 8, height: 30)
        func place(_ candles: [CGRect]) -> Marks.Placed { Marks.place([name], tall: tall, in: plot, avoiding: candles) { _ in tall }[0] }
        #expect(place([]).box.midY == 80 && place([]).far == nil)
        // Its candle ends 10 under the middle and 20 over it: one step down is still on it, one up is free.
        let up = place([CGRect(x: 95, y: 70, width: 8, height: 60)])
        #expect(up.box.midY == 80 - 21 && up.far == 80)
        let far = place([CGRect(x: 95, y: 50, width: 8, height: 60)])
        #expect(abs(far.box.midY - 80) == 42 && far.far == 80)
        // Candles from top to bottom: where it was, as without any.
        #expect(place([CGRect(x: 95, y: 0, width: 8, height: 160)]) == place([]))
        #expect(!place([candle]).box.intersects(candle))
        // A line back through the candles would cover them too, so it stays.
        #expect(place([CGRect(x: 95, y: 70, width: 20, height: 60), CGRect(x: 95, y: 40, width: 20, height: 28)]) == place([]))
        // Under a dot is as near as over it, and never on it.
        let dot = Marks.place([.init(members: [0], x: 100, y: 80, lift: 18)], tall: tall, in: plot, avoiding: [CGRect(x: 95, y: 40, width: 8, height: 60)]) { _ in tall }[0]
        #expect(dot.box.midY == 116 && dot.far == nil)
    }

    /// The same through every timeframe and zoom: no name lies on another, also while they dodge candles.
    @Test func dodgingCandlesNeverPutsTwoNamesOnOneSpot() {
        let drawings = SampleCandles.drawings(for: ask)
        for span in CandleSpan.allCases {
            let (marks, x, y) = work(drawings, span)
            let names = marks.whole.sorted().map { Marks.Name(members: [$0], x: 8, y: y(drawings[$0].prices[0])) } + marks.dots.map { Marks.Name(members: $0.members, x: $0.x - 12, y: $0.y - 18, lift: 18) }
            let candles = SampleCandles.series(ask, span, count: 60).map { CGRect(x: x($0.time) - 3, y: y($0.high), width: 6, height: y($0.low) - y($0.high)) }
            let placed = Marks.place(names, tall: tall, in: plot, avoiding: candles) { $0.members.count == 1 ? tall : 8 + 9 * Double($0.members.count) }
            for (index, one) in placed.enumerated() { #expect(!placed.dropFirst(index + 1).contains { $0.box.intersects(one.box) }) }
            #expect(placed.flatMap(\.members).sorted() == names.flatMap(\.members).sorted())
        }
    }

    @Test func whatIsOutOfSightHasNoName() {
        let far = [
            ChartDrawing(id: UUID(), shape: .level(1), label: "Far below"), ChartDrawing(id: UUID(), shape: .marker(.init(time: .now.addingTimeInterval(-400 * 86_400), price: 97_000)), label: "Last year"),
            ChartDrawing(id: UUID(), shape: .zone(1, 2), label: "Also far below"),
        ]
        let (marks, _, _) = work(far, .hour)
        #expect(marks.whole.isEmpty && marks.dots.isEmpty)
    }
}
