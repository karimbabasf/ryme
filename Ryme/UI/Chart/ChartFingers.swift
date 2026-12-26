// From CandleKit 0.2.0 by Lalana (MIT License), github.com/LalanaChami/CandleKit. Changed for Ryme: its own chart, no
// drawing by hand, and a name that the page's own swipe yields to. See Resources/Icon-Licenses.txt.
import SwiftUI

/// Every gesture of the chart. UIKit's own, because they can be told when to begin: a sideways drag is the chart's, an up
/// or down one is the chat's.
struct ChartFingers: UIViewRepresentable {
    let chart: CandleChart

    func makeCoordinator() -> Coordinator { Coordinator(chart) }

    func makeUIView(context: Context) -> UIView {
        let view = Pad()
        context.coordinator.add(to: view)
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { context.coordinator.chart = chart }

    /// Two fingers on it are a pinch. The page around it only scrolls with one.
    private final class Pad: UIView {
        override func didMoveToWindow() {
            super.didMoveToWindow()
            isAccessibilityElement = false
            var above = superview
            while let view = above {
                if let scroll = view as? UIScrollView { scroll.panGestureRecognizer.maximumNumberOfTouches = 1 }
                above = view.superview
            }
        }
    }

    @MainActor
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var chart: CandleChart
        private let pan = UIPanGestureRecognizer(), pinch = UIPinchGestureRecognizer(), hold = UILongPressGestureRecognizer(), tap = UITapGestureRecognizer()
        private let soft = UIImpactFeedbackGenerator(style: .light), hard = UIImpactFeedbackGenerator(style: .rigid), tick = UISelectionFeedbackGenerator()
        private var isAtZoomEnd = false

        init(_ chart: CandleChart) { self.chart = chart }

        func add(to view: UIView) {
            pan.name = BackSwipe.chart
            pan.addTarget(self, action: #selector(panned))
            pinch.addTarget(self, action: #selector(pinched))
            hold.addTarget(self, action: #selector(heldDown))
            // Shorter than this, a slow careful drag is taken for a hold.
            hold.minimumPressDuration = 0.25
            tap.addTarget(self, action: #selector(tappedTwice))
            tap.numberOfTapsRequired = 2
            for gesture in [pan, pinch, hold, tap] {
                gesture.delegate = self
                view.addGestureRecognizer(gesture)
            }
        }

        @objc private func panned() {
            Meter.frame.measure()
            switch pan.state {
            case .began:
                chart.grab()
                move()
            case .changed: move()
            case .ended: if pinch.state != .changed { chart.letGo(speed: pan.velocity(in: pan.view).x) }
            default: chart.letGo(speed: 0)
            }
        }

        private func move() {
            chart.drag(by: pan.translation(in: pan.view).x)
            pan.setTranslation(.zero, in: pan.view)
        }

        @objc private func pinched() {
            Meter.frame.measure()
            switch pinch.state {
            case .began:
                hard.prepare()
                isAtZoomEnd = false
                chart.grab()
            case .changed:
                guard pinch.numberOfTouches > 1 else { return }
                let goesOn = chart.zoom(by: pinch.scale, around: pinch.location(in: pinch.view).x)
                pinch.scale = 1
                if !goesOn, !isAtZoomEnd { hard.impactOccurred() }
                isAtZoomEnd = !goesOn
            case .ended, .cancelled: if pan.state != .changed { chart.letGo(speed: 0) }
            default: break
            }
        }

        @objc private func heldDown() {
            Meter.frame.measure()
            let place = hold.location(in: hold.view), before = chart.held?.candle
            switch hold.state {
            case .began:
                soft.impactOccurred()
                chart.hold(x: place.x, y: place.y)
            case .changed:
                chart.hold(x: place.x, y: place.y)
                if chart.held?.candle != before { tick.selectionChanged() }
            default: chart.release()
            }
        }

        @objc private func tappedTwice() {
            soft.impactOccurred()
            chart.reset()
        }

        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard gesture === pan else { return true }
            let speed = pan.velocity(in: pan.view)
            return abs(speed.x) > abs(speed.y)
        }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            [gesture, other].allSatisfy { $0 === pan || $0 === pinch }
        }
    }
}
