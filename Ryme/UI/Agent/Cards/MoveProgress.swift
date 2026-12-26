import SwiftUI

/// What was approved, on its way. The same words and the same three steps as on Home, and the same popup behind it.
struct MoveProgress: View {
    let move: WalletActivity
    let wallet: WalletModel
    /// Back to the form, once the money is back.
    let again: (() -> Void)?
    @State private var popup: WalletActivity?

    var body: some View {
        AsTimePasses(moment: move.wondersAt) { card }
    }

    @ViewBuilder private var card: some View {
        let steps = move.steps(wallet.lookUp)
        CardBox(spacing: 12) {
            Button { popup = move } label: {
                HStack(spacing: 12) {
                    MoveIcon(kind: move.kind, size: 36, ground: Theme.panel)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(title)
                            .geist(Talk.text, .medium)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                        Text(move.place(wallet.lookUp))
                            .geist(Talk.small)
                            .foregroundStyle(Theme.dim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .contentTransition(.opacity)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    glyph
                }
                .contentShape(.rect)
            }
            .buttonStyle(PressStyle(scale: 0.98))
            .accessibilityElement(children: .combine)
            .accessibilityHint("Shows the details")
            .accessibilityIdentifier("move-progress")
            if !move.status.isOver, !steps.isEmpty { StepBar(steps: steps).transition(.opacity) }
            if move.status.isBack || move.status == .held {
                CardNote(text: move.story(wallet.lookUp), tint: Theme.ink).accessibilityIdentifier("move-story")
            }
            if move.status == .held { SupportButton(move: move) }
            if move.status.isBack, let again {
                Button("Try again", action: again)
                    .buttonStyle(.inCard)
                    .accessibilityIdentifier("move-again")
            }
        }
        .animation(Theme.spring, value: move.status)
        .sheet(item: $popup) { MovePopup(model: wallet, start: $0) }
    }

    /// "Swapped 4.206 SOL to 785.9 USDC" once it is there.
    private var title: String {
        if move.status == .done, case .swap(let paid, let from, let got, let to) = move.kind, got > 0, let from = wallet.lookUp(from), let to = wallet.lookUp(to) {
            return String(localized: "\(from.said(paid)) to \(to.said(got))")
        }
        if move.status.isBack { return move.status.title.inAppLanguage }
        return move.name(wallet.lookUp)
    }

    @ViewBuilder private var glyph: some View {
        ZStack {
            switch move.status {
            case .checking, .moving: Mark(size: 24, isWorking: true).transition(.opacity)
            case .done:
                Icon(.check, size: 14)
                    .frame(width: 24, height: 24)
                    .background(Theme.accent, in: .circle)
                    .transition(.scale(scale: 0.4).combined(with: .opacity))
            case .refunded: Icon(.returned, size: 18)
            case .neverLeft: Icon(.stayed, size: 18)
            case .held, .short: Icon(.clock, size: 18)
            }
        }
        .frame(width: 28, height: 28)
    }
}
