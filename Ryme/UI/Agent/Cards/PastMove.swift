import SwiftUI

/// A swap or a send from before the app was closed. What the wallet knows about it comes first, and no button moves money.
struct PastMove: View {
    let past: CardSlot.Past
    let wallet: WalletModel
    @State private var followed: WalletActivity?

    var body: some View {
        VStack(spacing: 0) {
            switch past.outcome {
            case .approved(let id):
                if let move = followed ?? wallet.history?.first(where: { $0.id == id }) {
                    MoveProgress(move: move, wallet: wallet, again: nil)
                        .task(id: move.id) {
                            guard !move.status.isOver else { return }
                            await wallet.follow(move) { followed = $0 }
                        }
                } else {
                    line("You approved this. Activity says how it went.")
                }
            case .declined: line("Okay, left as it is.")
            case .failed: line("This one didn't go through. Activity shows where your money is.")
            }
        }
        .card()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("past-move")
    }

    private func line(_ text: LocalizedStringResource) -> some View {
        HStack(spacing: 12) {
            if let kind = past.card.kind { MoveIcon(kind: kind, size: Talk.logo, ground: Theme.panel) }
            Text(text).talk().fixedSize(horizontal: false, vertical: true)
        }
        .padding(Talk.inset)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
