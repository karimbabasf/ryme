import SwiftUI

/// Takes the place of the price and the chart. The rows of the Activity tab, for one coin. They rise one after the other, 80 ms apart.
struct ActivityList: View {
    let coin: WalletCoin
    let model: WalletModel
    let items: [WalletActivity]?
    @State private var shown: WalletActivity?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Activity")
                .geist(20, .semibold)
                .padding(.bottom, 6)
                .accessibilityAddTraits(.isHeader)
                .modifier(Enters(order: 0))
            if let items {
                if items.isEmpty {
                    Text("Nothing on this phone yet.")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .padding(.vertical, 12)
                        .modifier(Enters(order: 1))
                }
                ForEach(Array(items.prefix(20).enumerated()), id: \.element.id) { index, item in
                    Button { shown = item } label: { MoveRow(move: item, find: model.lookUp, coin: coin.id, ground: Theme.panel) }
                        .buttonStyle(PressStyle(scale: 0.98))
                        .accessibilityIdentifier("activity-row")
                        .modifier(Enters(order: index + 1))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(item: $shown) { MovePopup(model: model, start: $0) }
    }
}

extension String {
    var shortAddress: String { count > 14 ? "\(prefix(6))...\(suffix(4))" : self }
}
