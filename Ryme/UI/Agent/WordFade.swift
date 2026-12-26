import SwiftUI

/// Words come in one after the other, each in 240 ms, by opacity alone. One clock runs for the whole paragraph, so a new
/// word never restarts the one before it, and nothing but this paragraph is drawn again.
struct WordFade: TextRenderer {
    struct Birth: Equatable {
        /// The first letter that came with it, counted in the shown text.
        let start: Int
        let at: Double
    }

    static let length = 0.24

    var clock: Double
    let births: [Birth]

    var animatableData: Double {
        get { clock }
        set { clock = newValue }
    }

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        guard let oldest = births.first, let base = layout.first?.first?.characterIndices.first else {
            for line in layout { context.draw(line) }
            return
        }
        for line in layout {
            if let last = line.last?.characterIndices.last, base.distance(to: last) < oldest.start {
                context.draw(line)
                continue
            }
            for run in line {
                for letters in run {
                    guard let index = letters.characterIndices.first else { continue }
                    let offset = base.distance(to: index)
                    var copy = context
                    copy.opacity = opacity(at: offset)
                    copy.draw(letters)
                }
            }
        }
    }

    func opacity(at offset: Int) -> Double {
        guard let birth = births.last(where: { $0.start <= offset }) else { return 1 }
        let share = min(1, max(0, (clock - birth.at) / Self.length))
        return 1 - (1 - share) * (1 - share)
    }
}
