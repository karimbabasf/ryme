import SwiftUI

/// The price line. It draws in once, then bends to each new range. Drag sideways to read a price.
struct PriceChart: View {
    let coin: WalletCoin
    let chart: ChartModel
    @Binding var scrub: WalletPricePoint?
    let retry: () async -> Void
    @State private var drawn = 0.0
    @State private var finger: Double?
    /// A finger was on it, so the line has long been drawn and its dot need not wait for it.
    @State private var wasRead = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var tint: Color { Theme.tint(for: chart.change(at: nil)) }

    var body: some View {
        ZStack {
            if chart.phase == .failed {
                Button { Task { await retry() } } label: {
                    Text("Can't load the chart. Tap to try again.")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
            } else if chart.phase == .ready {
                line
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onChange(of: chart.phase, initial: true) { _, phase in
            guard phase == .ready, drawn == 0 else { return }
            withAnimation(reduceMotion ? nil : Theme.draw) { drawn = 1 }
        }
        .onChange(of: chart.range) { scrub = nil }
    }

    private var line: some View {
        GeometryReader { geometry in
            let size = geometry.size
            let samples = ChartSamples(points: chart.points, least: coin.isDollar ? 0.004 : 0)
            let edge = Self.side + (size.width - Self.side * 2) * drawn + (drawn == 1 ? Self.side : 0)
            let stroke = ChartLine(samples: samples)
                .stroke(style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                .padding(.horizontal, Self.side)
                .padding(.vertical, 12)
            ZStack(alignment: .topLeading) {
                ChartLine(samples: samples, isFilled: true)
                    .fill(LinearGradient(colors: [tint.opacity(0.16), tint.opacity(0)], startPoint: .top, endPoint: .bottom))
                    .padding(.horizontal, Self.side)
                    // As the line has, or a pale gap opens between the two.
                    .padding(.vertical, 12)
                    .mask(alignment: .leading) { Rectangle().frame(width: finger ?? edge) }
                // Uncovered by the same edge as the tint under it.
                stroke
                    .foregroundStyle(scrub == nil ? tint : Theme.pressed)
                    .mask(alignment: .leading) { Rectangle().frame(width: edge) }
                if scrub != nil, let finger {
                    stroke
                        .foregroundStyle(tint)
                        .mask(alignment: .leading) { Rectangle().frame(width: finger) }
                    Rectangle()
                        .fill(Theme.faint)
                        .frame(width: 1.5)
                        .offset(x: finger - 0.75)
                    Circle()
                        .fill(Theme.ink)
                        .stroke(Theme.panel, lineWidth: 3)
                        .frame(width: 13, height: 13)
                        .position(x: finger, y: height(at: finger, in: size))
                } else if drawn == 1 {
                    Circle()
                        .fill(tint)
                        .frame(width: 10, height: 10)
                        .position(x: size.width - Self.side, y: height(at: size.width - Self.side, in: size))
                        .transition(.asymmetric(insertion: wasRead ? .quickFade : .lineEnd, removal: .identity))
                }
            }
            .contentShape(.rect)
            .gesture(SidewaysDrag { x in read(x, width: size.width) })
        }
        .sensoryFeedback(.selection, trigger: scrub == nil)
        // A tick every tenth of the way, like the notches of a dial.
        .sensoryFeedback(.selection, trigger: tick)
        .accessibilityElement()
        .accessibilityLabel("\(coin.name) price chart, \(chart.range.spoken.inAppLanguage)")
        .accessibilityValue(summary)
        .accessibilityAdjustableAction { direction in step(direction == .increment ? 8 : -8) }
        .accessibilityIdentifier("chart")
    }

    private var tick: Int { scrub.flatMap { chart.points.firstIndex(of: $0) }.map { $0 * 10 / max(1, chart.points.count) } ?? -1 }

    static let side = Theme.inset + 4

    private func height(at x: Double, in size: CGSize) -> Double {
        let heights = ChartSamples(points: chart.points, least: coin.isDollar ? 0.004 : 0).heights
        let spot = (x - Self.side) / (size.width - Self.side * 2) * Double(heights.count - 1)
        let left = min(max(Int(spot), 0), heights.count - 2)
        let level = heights[left] + (heights[left + 1] - heights[left]) * (spot - Double(left))
        return size.height - 12 - level * (size.height - 24)
    }

    private var summary: String {
        if let scrub { return "\(chart.label(for: scrub.date)), \(scrub.price.dollars)" }
        let prices = chart.points.map(\.price)
        guard let low = prices.min(), let high = prices.max(), let change = chart.change(at: nil) else { return "" }
        return String(localized: "\(change.signedPercent). Low \(low.dollars), high \(high.dollars)")
    }

    private func read(_ x: Double?, width: Double) {
        guard let x, chart.points.count > 1 else {
            scrub = nil
            finger = nil
            return
        }
        let span = width - Self.side * 2
        let share = min(max((x - Self.side) / span, 0), 1)
        finger = Self.side + share * span
        wasRead = true
        scrub = chart.points[Int((share * Double(chart.points.count - 1)).rounded())]
    }

    private func step(_ count: Int) {
        let last = chart.points.count - 1
        guard last > 0 else { return }
        let current = scrub.flatMap { chart.points.firstIndex(of: $0) } ?? last
        scrub = chart.points[min(max(current + count, 0), last)]
    }
}

/// A fixed number of heights from 0 to 1, so any two ranges can blend into each other.
struct ChartSamples: VectorArithmetic {
    static let count = 80
    var heights: [Double]

    /// `least` is the share of the price that the whole height stands for at the very least.
    init(points: [WalletPricePoint], least: Double = 0) {
        let prices = points.map(\.price.asDouble)
        guard var low = prices.min(), var high = prices.max(), high > low else {
            heights = Array(repeating: 0.5, count: Self.count)
            return
        }
        let missing = max(0, high * least - (high - low))
        (low, high) = (low - missing / 2, high + missing / 2)
        heights = (0..<Self.count).map { index in
            let spot = Double(index) / Double(Self.count - 1) * Double(prices.count - 1)
            let left = Int(spot)
            let right = min(left + 1, prices.count - 1)
            let price = prices[left] + (prices[right] - prices[left]) * (spot - Double(left))
            return (price - low) / (high - low)
        }
    }

    private init(heights: [Double]) { self.heights = heights }

    static var zero: Self { Self(heights: Array(repeating: 0, count: count)) }
    static func + (a: Self, b: Self) -> Self { Self(heights: zip(a.heights, b.heights).map(+)) }
    static func - (a: Self, b: Self) -> Self { Self(heights: zip(a.heights, b.heights).map(-)) }
    mutating func scale(by factor: Double) { heights = heights.map { $0 * factor } }
    var magnitudeSquared: Double { heights.reduce(0) { $0 + $1 * $1 } }
}

struct ChartLine: Shape {
    var samples: ChartSamples
    /// Closed along the bottom, for the tint under the line.
    var isFilled = false

    var animatableData: ChartSamples {
        get { samples }
        set { samples = newValue }
    }

    nonisolated func path(in rect: CGRect) -> Path {
        Path { path in
            path.addLines(samples.heights.enumerated().map { index, height in
                CGPoint(
                    x: rect.minX + rect.width * Double(index) / Double(samples.heights.count - 1),
                    y: rect.maxY - rect.height * height
                )
            })
            guard isFilled else { return }
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            path.closeSubpath()
        }
    }
}

/// Starts only when the finger moves sideways, so the list still scrolls from on top of the chart.
/// SwiftUI's own drag would hold the scroll.
private struct SidewaysDrag: UIGestureRecognizerRepresentable {
    let onMove: (Double?) -> Void

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        pan.name = BackSwipe.chart
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        switch pan.state {
        case .began, .changed: onMove(context.converter.localLocation.x)
        default: onMove(nil)
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard let pan = gesture as? UIPanGestureRecognizer else { return true }
            let speed = pan.velocity(in: pan.view)
            return abs(speed.x) > abs(speed.y)
        }
    }
}
