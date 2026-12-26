import SwiftUI

/// One chart: its candles for every timeframe, what part of them is in sight, and what is drawn over them. The card and
/// the full screen show the same one, so a pan or a zoom in one is there in the other.
@MainActor
@Observable
final class CandleChart {
    enum Phase: Equatable { case loading, live, old(since: Date), failed }

    let ask: ChartAsk
    /// The one that is picked. `shown` is the one the candles are of, until the others have come.
    private(set) var span: CandleSpan
    private(set) var shown: CandleSpan
    private(set) var phase = Phase.loading
    private(set) var candles: [Candle] = []
    /// Room for the prices on the right. A coin worth a thousandth of a cent needs more.
    private(set) var axis = 56.0
    private var attempt = 0
    private(set) var drawings: [ChartDrawing]
    /// The candle under a finger that is held.
    private(set) var held: Held?
    /// From when to when, as of the last time it stood still. For those who can't see it.
    private(set) var seen: ClosedRange<Date>?
    /// The full screen has it. The card under it stands still meanwhile.
    var isFull = false

    struct Held: Equatable { var candle: Int, y: Double }

    // MARK: What changes with every frame. Only the canvas reads these.

    private(set) var view = Viewport.latest(count: 0)
    private(set) var prices = 0.0...1.0
    /// From nothing to 1 while new drawings come in.
    private(set) var reveal = 1.0

    @ObservationIgnored private(set) var width = 300.0
    @ObservationIgnored private let source: (any CandleSource)?
    @ObservationIgnored private var series: [CandleSpan: Series] = [:]
    @ObservationIgnored private var isLoadingOlder = false
    @ObservationIgnored private var noOlderBefore = Date.distantPast
    @ObservationIgnored private var motion = Motion.none
    @ObservationIgnored private var link: FrameLink?

    private struct Series {
        var candles: [Candle] = []
        var readAt = Date.distantPast
        /// Nothing older to get.
        var isWhole = false
    }

    private enum Motion {
        case none, dragged
        /// Let go of while it moved, in points a second.
        case flung(Double)
        /// Back to where it may be, or back to the newest. `speed` is in places and points a second.
        case settling(to: Viewport, edgeSpeed: Double, zoomSpeed: Double)
    }

    init(_ ask: ChartAsk, source: (any CandleSource)?) {
        (self.ask, span, shown, drawings, self.source) = (ask, ask.span, ask.span, ask.drawings, source)
    }

    // MARK: Candles

    static let first = 300, more = 300

    var last: Candle? { candles.last }

    struct Run: Equatable { let span: CandleSpan, attempt: Int }
    var run: Run { Run(span: span, attempt: attempt) }

    /// Runs while the chart is in sight, and again for every new `run`.
    func keepFresh() async {
        guard let source else { return phase = .failed }
        let span = span
        while !Task.isCancelled {
            await load(span, from: source)
            // The newest candle is still open. On a long one a minute changes little.
            try? await Task.sleep(for: .seconds(phase == .live ? span == .quarter ? 10 : 20 : 5))
        }
    }

    private func load(_ span: CandleSpan, from source: any CandleSource) async {
        let known = series[span]?.candles ?? []
        // Enough to close a gap after the app was away.
        let missed = known.last.map { max(2, Int(Date.now.timeIntervalSince($0.time) / span.seconds) + 2) } ?? Self.first
        let fresh = try? await source.candles(ask, span: span, before: nil, count: min(missed, Self.first))
        guard !Task.isCancelled, span == self.span else { return }
        guard let fresh, let start = fresh.first?.time else {
            let readAt = series[span]?.readAt ?? .distantPast
            if known.isEmpty { candles = [] }
            phase = known.isEmpty ? .failed : .old(since: readAt)
            return
        }
        // A gap too long to close in one go: start over.
        let kept = missed > Self.first ? [] : known.prefix { $0.time < start }
        series[span, default: Series()].candles = kept + fresh
        series[span]?.readAt = .now
        show(series[span]?.candles ?? [], isFirst: known.isEmpty)
    }

    private func show(_ now: [Candle], isFirst: Bool) {
        let atEnd = view.rightEdge >= Double(candles.count), added = now.count - candles.count
        (candles, shown) = (now, span)
        let room = now.last.map { PriceScale.digits(forPrice: $0.close) > 5 ? 76.0 : 56 } ?? 56
        if room != axis { axis = room }
        if phase != .live { phase = .live }
        if isFirst {
            view = .latest(count: now.count, spacing: view.spacing)
            fit(atOnce: true)
        } else if added != 0, atEnd {
            // A new candle pushes the others on, unless somebody is looking further back.
            view.rightEdge += Double(added)
            fit()
        } else {
            fit()
        }
    }

    func pick(_ next: CandleSpan) {
        guard next != span else { return }
        span = next
        held = nil
        stopMoving()
        let known = series[next]?.candles ?? []
        // What was there stays, dimmed, until the other one has come.
        if known.isEmpty { phase = .loading } else {
            (candles, shown, phase) = (known, next, .live)
            view = .latest(count: known.count)
            fit(atOnce: true)
        }
    }

    func retry() {
        phase = .loading
        attempt += 1
    }

    private func loadOlder() {
        guard let source, !isLoadingOlder, shown == span, noOlderBefore < .now, series[span]?.isWhole == false, let oldest = candles.first?.time, view.leftEdge(width: width) < 60 else { return }
        isLoadingOlder = true
        let span = span
        Task {
            let older = try? await source.candles(ask, span: span, before: oldest, count: Self.more)
            isLoadingOlder = false
            // Not again with every frame when nobody answers.
            guard let older else { return noOlderBefore = .now.addingTimeInterval(4) }
            let before = older.filter { $0.time < oldest }
            series[span]?.isWhole = before.isEmpty
            series[span]?.candles.insert(contentsOf: before, at: 0)
            guard span == self.span, !before.isEmpty else { return }
            // They come in on the left, and what is in sight stays where it is.
            candles.insert(contentsOf: before, at: 0)
            view.rightEdge += Double(before.count)
            held?.candle += before.count
            if case .settling(var target, let edge, let zoom) = motion {
                target.rightEdge += Double(before.count)
                motion = .settling(to: target, edgeSpeed: edge, zoomSpeed: zoom)
            }
            fit()
        }
    }

    // MARK: Drawings

    /// The whole set, so an empty one wipes the chart clean.
    func draw(_ next: [ChartDrawing]) {
        guard next != drawings else { return }
        drawings = next
        reveal = UIAccessibility.isReduceMotionEnabled ? 1 : 0
        fit()
        wake()
    }

    // MARK: Fingers

    func fits(_ width: Double) {
        guard width > 0, width != self.width else { return }
        let isAtEnd = view.rightEdge >= Double(candles.count)
        self.width = width
        if !isAtEnd { view = view.clamped(count: candles.count, width: width) }
        fit(atOnce: true)
    }

    func grab() {
        motion = .dragged
        held = nil
    }

    func drag(by points: Double) {
        let limits = view.limits(count: candles.count, width: width)
        let over = max(view.rightEdge - limits.upperBound, limits.lowerBound - view.rightEdge, 0) * view.spacing
        // Past the end it gets harder to pull.
        view.pan(by: points * pow(1 - min(over / (width * 0.5), 0.95), 2))
        changed()
    }

    private func stand() {
        let range = view.visible(width: width, count: candles.count)
        guard let first = range.first, let last = range.last else { return seen = nil }
        let now = candles[first].time...candles[last].time
        if seen != now { seen = now }
    }

    func letGo(speed: Double) {
        if view != view.clamped(count: candles.count, width: width) { return settle(to: view.clamped(count: candles.count, width: width)) }
        guard abs(speed) > 80 else {
            motion = .none
            return stand()
        }
        motion = .flung(speed)
        wake()
    }

    /// Returns false at either end of the zoom.
    func zoom(by scale: Double, around x: Double) -> Bool {
        motion = .dragged
        view.zoom(by: scale, around: min(x, width), width: width)
        view = view.clamped(count: candles.count, width: width)
        changed()
        return view.spacing > Viewport.zoom.lowerBound && view.spacing < Viewport.zoom.upperBound
    }

    /// Back to the newest candle and the usual size.
    func reset() { settle(to: .latest(count: candles.count)) }

    func hold(x: Double, y: Double) {
        stopMoving()
        guard let candle = view.candle(atX: x, width: width, count: candles.count) else { return }
        let next = Held(candle: candle, y: y)
        if held != next { held = next }
    }

    func release() { held = nil }

    /// For VoiceOver: one candle on or back.
    func step(_ count: Int) {
        let now = held?.candle ?? candles.count - 1
        guard !candles.isEmpty else { return }
        held = Held(candle: min(max(now + count, 0), candles.count - 1), y: -1)
    }

    // MARK: Frames

    private func changed() {
        fit()
        loadOlder()
    }

    private var marks: [Double] { drawings.flatMap(\.prices) }
    private var target: ClosedRange<Double>? { PriceScale.fitting(candles, in: view.visible(width: width, count: candles.count), with: marks) }

    /// The prices follow what is in sight. Softly, or a tall candle at the edge makes the whole chart jump.
    private func fit(atOnce: Bool = false) {
        guard let target, target != prices else { return }
        if atOnce || UIAccessibility.isReduceMotionEnabled {
            prices = target
            stand()
        } else {
            wake()
        }
    }

    private func settle(to target: Viewport) {
        guard !UIAccessibility.isReduceMotionEnabled else {
            (view, motion) = (target, .none)
            changed()
            return stand()
        }
        motion = .settling(to: target, edgeSpeed: 0, zoomSpeed: 0)
        wake()
    }

    private func stopMoving() { motion = .none }

    private func wake() {
        guard link == nil else { return }
        link = FrameLink { [weak self] seconds in self?.frame(seconds) ?? false }
    }

    /// Moves everything that moves by itself. False once nothing does.
    private func frame(_ seconds: Double) -> Bool {
        var isMoving = false
        switch motion {
        case .none, .dragged: break
        case .flung(var speed):
            // As a scroll view slows down.
            speed *= pow(0.998, seconds * 1000)
            view.pan(by: speed * seconds)
            let home = view.clamped(count: candles.count, width: width)
            if home != view {
                motion = .settling(to: home, edgeSpeed: -speed / view.spacing, zoomSpeed: 0)
            } else {
                motion = abs(speed) > 10 ? .flung(speed) : .none
            }
            loadOlder()
            isMoving = true
        case .settling(let target, let edgeSpeed, let zoomSpeed):
            let edge = Self.spring(view.rightEdge, to: target.rightEdge, edgeSpeed, seconds), zoom = Self.spring(view.spacing, to: target.spacing, zoomSpeed, seconds)
            view = Viewport(rightEdge: edge.value, spacing: zoom.value)
            let isThere = abs(edge.value - target.rightEdge) * view.spacing < 0.3 && abs(zoom.value - target.spacing) < 0.01
            if isThere { view = target }
            motion = isThere ? .none : .settling(to: target, edgeSpeed: edge.speed, zoomSpeed: zoom.speed)
            isMoving = true
        }
        if let target, target != prices {
            let share = 1 - exp(-seconds / 0.06), size = target.upperBound - target.lowerBound
            let low = prices.lowerBound + (target.lowerBound - prices.lowerBound) * share, high = prices.upperBound + (target.upperBound - prices.upperBound) * share
            let isThere = abs(low - target.lowerBound) + abs(high - target.upperBound) < size * 0.001
            prices = isThere || low >= high ? target : low...high
            isMoving = true
        }
        if reveal < 1 {
            reveal = min(1, reveal + seconds / 0.45)
            isMoving = true
        }
        if !isMoving {
            link = nil
            stand()
        }
        return isMoving
    }

    /// The app's one spring, 0.38 s and no bounce, worked out exactly for one frame.
    private static func spring(_ value: Double, to target: Double, _ speed: Double, _ seconds: Double) -> (value: Double, speed: Double) {
        let stiff = 2 * Double.pi / 0.38, away = value - target, push = speed + stiff * away, fade = exp(-stiff * seconds)
        return (target + (away + push * seconds) * fade, (speed - stiff * push * seconds) * fade)
    }
}

extension ChartDrawing {
    var prices: [Double] {
        switch shape {
        case .level(let price): [price]
        case .zone(let a, let b): [a, b]
        case .line(let a, let b): [a.price, b.price]
        case .marker(let spot): [spot.price]
        case .plan(_, let entry, let stop, let target): [entry, stop, target]
        }
    }
}

/// Calls back with every frame of the screen, up to 120 a second, until told that nothing moves.
@MainActor
private final class FrameLink: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval?
    private let onFrame: (Double) -> Bool

    init(onFrame: @escaping (Double) -> Bool) {
        self.onFrame = onFrame
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(step))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func step(_ link: CADisplayLink) {
        // To the moment this frame will be seen, or the chart lags one frame behind.
        Meter.frame.measure()
        let now = link.targetTimestamp, seconds = min(max(now - (last ?? link.timestamp), 0), 1 / 30)
        last = now
        if !onFrame(seconds) {
            link.invalidate()
            self.link = nil
        }
    }
}
