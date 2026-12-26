import SwiftUI

/// Pull to the right to leave, from anywhere on what it is attached to. It follows the finger and can be let go of.
/// A chart keeps its own sideways drag, and so does anything that scrolls sideways, such as code in the chat.
/// With `bothWays` it also goes to the left, for a card that is swiped away.
struct BackSwipe: UIGestureRecognizerRepresentable {
    static let chart = "chart"
    /// Far enough to leave when let go of here.
    static let enough = 90.0

    var isOn = true
    var bothWays = false
    let onMove: (Double) -> Void
    /// True when it should leave.
    let onEnd: (Bool) -> Void

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        // Two fingers are a pinch.
        pan.maximumNumberOfTouches = 1
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let x = pan.translation(in: pan.view?.window).x, speed = pan.velocity(in: pan.view?.window).x
        let moved = bothWays ? x : max(0, x), far = abs(moved)
        switch pan.state {
        case .began, .changed: onMove(moved)
        case .ended: onEnd(far > Self.enough || (far > 24 && abs(speed) > 600 && (speed > 0) == (moved > 0)))
        default: onEnd(false)
        }
    }

    func updateUIGestureRecognizer(_ pan: UIPanGestureRecognizer, context: Context) {
        pan.isEnabled = isOn
        context.coordinator.bothWays = bothWays
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator() }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var bothWays = false

        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            guard let pan = gesture as? UIPanGestureRecognizer else { return true }
            let speed = pan.velocity(in: pan.view)
            return (bothWays ? abs(speed.x) : speed.x) > abs(speed.y) * 1.2
        }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
            if other.name == BackSwipe.chart { return true }
            guard let scroll = other.view as? UIScrollView, other === scroll.panGestureRecognizer else { return false }
            return scroll.contentSize.width > scroll.bounds.width + 1
        }
    }
}
