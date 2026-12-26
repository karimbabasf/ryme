import SwiftUI

extension EnvironmentValues {
    /// On a card in the chat, where the one button has to be smaller. Set with `cardButtons()`.
    @Entry var isOnCard = false
}

extension View {
    /// Makes every full-size button in here 44 tall, also one inside a part that brings its own style.
    func cardButtons() -> some View { environment(\.isOnCard, true) }
}

/// Every button in the app: one flat fill, a darker fill and a small press while held.
struct FlatButtonStyle: ButtonStyle {
    var fill = Theme.accent
    var held = Theme.accentPressed
    var off = Theme.panel
    var height = 56.0
    var radius = Theme.buttonRadius
    var size = 17.0
    var weight = Geist.Weight.semibold
    var tint = Theme.ink
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isOnCard) private var isOnCard

    func makeBody(configuration: Configuration) -> some View {
        let size = isOnCard ? min(size, 15) : size, height = isOnCard ? min(height, 44) : height
        let radius = isOnCard ? min(radius, Theme.innerRadius) : radius, off = isOnCard ? Theme.well : off
        // In a place of its own, so that words can change on a button that stays. Without it each has its own background.
        ZStack { configuration.label }
            .geist(size, weight)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            // Off, it still says what is missing.
            .foregroundStyle(isEnabled ? tint : Theme.dim)
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: height)
            .background(isEnabled ? (configuration.isPressed ? held : fill) : off, in: .rect(cornerRadius: radius))
            .contentShape(.rect(cornerRadius: radius))
            .scaleEffect(configuration.isPressed && !reduceMotion ? 0.97 : 1)
            .animation(Theme.press, value: configuration.isPressed)
            .animation(Theme.fade, value: isEnabled)
            .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.6), trigger: configuration.isPressed) { _, now in now }
    }
}

extension ButtonStyle where Self == FlatButtonStyle {
    /// The one thing to do next.
    static var primary: FlatButtonStyle { FlatButtonStyle() }
    static var secondary: FlatButtonStyle { FlatButtonStyle(fill: Theme.panel, held: Theme.pressed) }
    /// A way out under a primary button.
    static var bare: FlatButtonStyle { FlatButtonStyle(fill: .clear, held: Theme.panel, off: .clear) }
    /// White, on a card.
    static var inCard: FlatButtonStyle {
        FlatButtonStyle(fill: Theme.top, held: Theme.pressed, off: Theme.well, height: 44, radius: Theme.innerRadius, size: 15, weight: .medium)
    }
}

/// The words of a button, or a spinner while it works.
struct WorkingLabel: View {
    let isWorking: Bool
    let text: Text

    var body: some View { if isWorking { Spinner().transition(.trade) } else { text.transition(.trade) } }
}

/// Press feedback for rows and icons that draw their own background.
struct PressStyle: ButtonStyle {
    var scale = 0.96
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !reduceMotion ? scale : 1)
            .opacity(configuration.isPressed ? 0.8 : 1)
            .animation(Theme.press, value: configuration.isPressed)
    }
}

struct CircleButton: View {
    let title: LocalizedStringResource
    let icon: Icon.Name
    var fill = Theme.panel
    var size = 40.0
    var tint = Theme.ink
    let action: () -> Void
    @State private var taps = 0

    var body: some View {
        Button {
            taps += 1
            action()
        } label: {
            Icon(icon, size: size * 0.5)
                .foregroundStyle(tint)
                .frame(width: size, height: size)
                .background(fill, in: .circle)
                .frame(width: max(size, 44), height: max(size, 44))
                .contentShape(.circle)
        }
        .buttonStyle(PressStyle())
        .padding(-max(0, (44 - size) / 2))
        .accessibilityLabel(Text(title))
        .sensoryFeedback(.impact(flexibility: .soft, intensity: 0.5), trigger: taps)
    }
}

struct ButtonLabel: View {
    let title: LocalizedStringResource
    let icon: Icon.Name
    var iconSize = 20.0

    var body: some View {
        HStack(spacing: 10) {
            Icon(icon, size: iconSize)
            Text(title)
        }
    }
}
