import SwiftUI

/// One question per page: where you are, the question, and the answer under the thumb.
struct StepPage<Content: View, Footer: View>: View {
    let title: LocalizedStringResource
    var note: LocalizedStringResource?
    /// Which of how many.
    var step: (Int, Int)?
    let back: () -> Void
    @ViewBuilder let content: Content
    @ViewBuilder let footer: Footer

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        CircleButton(title: "Back", icon: .back, action: back)
                            .accessibilityIdentifier("back")
                        Spacer()
                        if let step { StepDots(step: step.0, count: step.1) }
                    }
                    .frame(height: Theme.barHeight)
                    Text(title)
                        .geist(32, .semibold)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if let note {
                        Text(note)
                            .geist(17)
                            .foregroundStyle(Theme.dim)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 8)
                    }
                    content
                        .padding(.top, 22)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Theme.margin)
                .padding(.bottom, 16)
            }
            // No anchor: it moves as far as it has to, and not at all for what is in sight.
            .environment(\.reveal) { scroll.scrollTo($0) }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            footer
                .padding(.horizontal, Theme.margin)
                .padding(.top, 8)
                .padding(.bottom, 4)
                .background(Theme.ground)
        }
    }
}

/// The dash for this step is the long one.
private struct StepDots: View {
    let step: Int
    let count: Int

    var body: some View {
        HStack(spacing: 6) {
            ForEach(1...count, id: \.self) { index in
                Capsule()
                    .fill(index <= step ? Theme.ink : Theme.pressed)
                    .frame(width: index == step ? 28 : 12, height: 6)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Step \(step) of \(count)")
    }
}
