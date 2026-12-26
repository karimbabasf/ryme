import SwiftUI

/// The palette. White ground, one grey step for a card, white again for a control on it, and one yellow for the
/// thing to do next.
enum Theme {
    static let ground = Color.white
    static let panel = Color(hex: 0xF4F4F5)
    /// A control on a card.
    static let top = Color.white
    static let well = Color(hex: 0xE9E9EC)
    static let pressed = Color(hex: 0xE4E4E7)
    static let accent = Color(hex: 0xFFD93D)
    static let accentPressed = Color(hex: 0xF5CB24)

    static let ink = Color(hex: 0x0B0B0C)
    static let dim = Color(hex: 0x66666D)
    /// For what is off or still to come. Never for something a person has to read.
    static let faint = Color(hex: 0x9A9AA1)
    static let up = Color(hex: 0x12804A)
    static let down = Color(hex: 0xD0281C)

    static let radius = 20.0
    static let buttonRadius = 18.0
    static let innerRadius = 12.0
    static let sheetRadius = 36.0
    static let margin = 20.0
    static let gap = 8.0
    static let inset = 16.0
    static let barHeight = 72.0
    /// The last ordinary text size. A row that has to keep an amount and its coin, or two buttons, in one line grows this
    /// far and no further: "0.0526..." in larger letters is nobody's amount.
    static let largestAmount = DynamicTypeSize.xxxLarge

    /// The one spring: no bounce, and a new tap retargets it mid-flight. Under Reduce Motion things change
    /// place at once, and only opacity animates.
    @MainActor static var spring: Animation? {
        UIAccessibility.isReduceMotionEnabled ? nil : .spring(duration: 0.38, bounce: 0)
    }
    static let fade = Animation.easeOut(duration: 0.18)

    // Every other timing in the app, so that none is made up where it is used. The transitions are in Rolling.swift.

    /// Under a finger.
    static let press = Animation.easeOut(duration: 0.15)
    /// How long the last button of logging out has to be held, in seconds.
    static let hold = 2.0
    /// What comes in one after the other, 80 ms apart.
    @MainActor static func follow(_ order: Int) -> Animation { (spring ?? fade).delay(0.08 + Double(order) * 0.08) }
    /// The one small bounce: the yellow circle of money that has arrived.
    static let land = Animation.spring(duration: 0.5, bounce: 0.3)
    /// Its tick, and a line that draws itself.
    static let tick = Animation.easeOut(duration: 0.32).delay(0.18)
    static let draw = Animation.easeOut(duration: 0.7)
    /// The front and the back edge of the puck in the tab bar.
    static let front = Animation.spring(duration: 0.26, bounce: 0)
    static let back = Animation.spring(duration: 0.42, bounce: 0)
    /// The cubes: one turn around the circle, and the fall into place.
    static let cubeTurn = Animation.spring(duration: 0.62, bounce: 0.18)
    static let cubeFall = Animation.spring(duration: 0.5, bounce: 0.32)
    /// A step that only the network can finish, so it slows down and never gets there.
    static let wait = Animation.easeOut(duration: 25)

    static func tint(for change: Decimal?) -> Color {
        guard let change, change != 0 else { return dim }
        return change > 0 ? up : down
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}
