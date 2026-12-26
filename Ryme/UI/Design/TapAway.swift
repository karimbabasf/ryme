import SwiftUI
import UIKit

extension View {
    /// A tap outside a text field puts the keyboard away, on every page of the window.
    func tapAwayFromKeyboard() -> some View { background(TapAway().frame(width: 0, height: 0)) }

    /// A tap on this one doesn't, while it is on. For what stands over the keyboard and works with it.
    func keepsKeyboard(_ isOn: Bool) -> some View { background { if isOn { KeepsKeyboard() } } }
}

private struct KeepsKeyboard: UIViewRepresentable {
    final class Place: UIView {}
    func makeUIView(context: Context) -> Place { Place() }
    func updateUIView(_ view: Place, context: Context) {}
}

/// One recognizer on the window. It lets every tap through to what is under it, and only asks the field that has the keyboard to give it up.
private struct TapAway: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> UIView { Holder(coordinator: context.coordinator) }
    func updateUIView(_ view: UIView, context: Context) {}

    private final class Holder: UIView {
        let coordinator: Coordinator
        init(coordinator: Coordinator) { self.coordinator = coordinator; super.init(frame: .zero) }
        required init?(coder: NSCoder) { nil }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, coordinator.tap.view !== window else { return }
            window.addGestureRecognizer(coordinator.tap)
        }
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        lazy var tap: UITapGestureRecognizer = {
            let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
            tap.cancelsTouchesInView = false
            tap.delegate = self
            return tap
        }()

        @objc private func tapped(_ tap: UITapGestureRecognizer) { tap.view?.endEditing(true) }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            // A tap in a field moves its cursor, and the seed phrase page keeps its keyboard: its twelve places are buttons over one hidden field.
            guard !Self.isInField(touch.view), let window = gesture.view as? UIWindow, !Self.keeps(touch, in: window) else { return false }
            return Self.typing(in: window)?.accessibilityIdentifier != "phrase"
        }

        func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

        /// What a finger touches in a field is one of the views inside it.
        private static func isInField(_ view: UIView?) -> Bool {
            sequence(first: view) { $0?.superview }.contains { $0 is UITextField || $0 is UITextView }
        }

        private static func keeps(_ touch: UITouch, in view: UIView) -> Bool {
            view is KeepsKeyboard.Place ? view.bounds.contains(touch.location(in: view)) : view.subviews.contains { keeps(touch, in: $0) }
        }

        /// The field that has the keyboard, if any.
        private static func typing(in view: UIView) -> UIView? {
            if view.isFirstResponder { return view }
            for sub in view.subviews { if let found = typing(in: sub) { return found } }
            return nil
        }
    }
}
