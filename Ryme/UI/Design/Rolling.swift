import SwiftUI

extension View {
    /// Digits roll to a new value. Under Reduce Motion they fade.
    func rolling(_ value: Decimal, isStill: Bool = false) -> some View {
        modifier(Rolling(value: value, isStill: isStill))
    }
}

extension AnyTransition {
    /// For the half of a swap that should get out of the way of the half that travels.
    static var quickFade: AnyTransition { .opacity.animation(.easeOut(duration: 0.1)) }
    /// For words and cards that take each other's place: the old ones are gone before the new ones come.
    static var cards: AnyTransition { .asymmetric(insertion: .lateFade, removal: .opacity.animation(.easeOut(duration: 0.06))) }
    /// For what arrives once the moving parts have passed.
    static var lateFade: AnyTransition { .opacity.animation(.easeOut(duration: 0.16).delay(0.2)) }
    /// For pages and words that trade places with nothing else on the move: the old ones go and the new ones come right
    /// behind them. Two that fade at the same time show through each other.
    static var trade: AnyTransition { .asymmetric(insertion: .opacity.animation(.easeOut(duration: 0.18).delay(0.05)), removal: .quickFade) }
    /// For the dot at the end of a line that draws itself with `Theme.draw`.
    static var lineEnd: AnyTransition { .opacity.animation(.easeOut(duration: 0.15).delay(0.55)) }
    /// For a check, a dot or a sign that lands on its place. Under Reduce Motion it only fades.
    @MainActor static var sign: AnyTransition { UIAccessibility.isReduceMotionEnabled ? .opacity : .scale(scale: 0.4).combined(with: .opacity) }
}

/// Comes up into its place, one after the other. The first time only.
struct Enters: ViewModifier {
    let order: Int
    /// Off where the whole page comes in at once.
    var isOn = true
    @State private var hasCome = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        let isHere = hasCome || !isOn
        content
            .opacity(isHere ? 1 : 0)
            .offset(y: isHere || reduceMotion ? 0 : 16)
            .onAppear { withAnimation(Theme.follow(order)) { hasCome = true } }
    }
}

private struct Rolling: ViewModifier {
    let value: Decimal
    let isStill: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content
            .contentTransition(isStill ? .identity : reduceMotion ? .opacity : .numericText(value: value.asDouble))
            .animation(reduceMotion ? Theme.fade : Theme.spring, value: value)
    }
}
