import SwiftUI

/// Geist. Figures keep their own widths, as in the design. Big amounts are tabular: with the tight spacing of 40 and up, Geist pulls the decimal point of "7.1" into the 1 until nobody sees it. The size is animatable, so text can grow in place.
struct Geist: ViewModifier, Animatable {
    enum Weight: String {
        case regular = "Geist-Regular", medium = "Geist-Medium", semibold = "Geist-SemiBold"

        var bolder: Weight { self == .regular ? .medium : .semibold }
    }

    var size: Double
    let weight: Weight
    let style: Font.TextStyle
    let isTabular: Bool
    @Environment(\.legibilityWeight) private var legibilityWeight

    init(size: Double, weight: Weight, style: Font.TextStyle, isTabular: Bool) {
        self.size = size
        self.weight = weight
        self.style = style
        self.isTabular = isTabular
    }

    nonisolated var animatableData: Double {
        get { size }
        set { size = newValue }
    }

    func body(content: Content) -> some View {
        let face = legibilityWeight == .bold ? weight.bolder : weight
        let font = Font.custom(face.rawValue, size: size, relativeTo: style)
        content
            .font(isTabular ? font.monospacedDigit() : font)
            .tracking(size >= 40 ? size * -0.04 : size >= 20 ? size * -0.02 : 0)
    }
}

extension View {
    func geist(_ size: Double, _ weight: Geist.Weight = .regular, isTabular: Bool = false) -> some View {
        let style: Font.TextStyle = switch size {
        case 28...: .largeTitle
        case 20..<28: .title3
        case 16..<20: .body
        default: .subheadline
        }
        return modifier(Geist(size: size, weight: weight, style: style, isTabular: isTabular))
    }

    /// For wallet addresses only.
    func geistMono(_ size: Double) -> some View {
        font(.custom("GeistMono-Regular", size: size, relativeTo: .subheadline))
    }
}
