import SwiftUI

/// What there is: the total, the three biggest, and the rest behind one line. On the page itself, as on Home.
struct BalanceCard: View {
    let wallet: WalletModel
    @State private var showsMore = false

    var body: some View {
        if wallet.snapshot == nil {
            VStack(spacing: 14) { ForEach(0..<3, id: \.self) { _ in CoinBones() } }
                .accessibilityElement()
                .accessibilityLabel("Loading")
        } else if wallet.held.isEmpty {
            CardNote(text: String(localized: "Nothing in here yet."))
        } else {
            let held = wallet.held, rest = held.dropFirst(3)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(wallet.total?.dollarsAndCents ?? String(localized: "No price"))
                        .geist(Talk.amount, .semibold)
                        .rolling(wallet.total ?? 0)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .accessibilityIdentifier("card-total")
                    if wallet.isStale, let date = wallet.snapshot?.readAt {
                        Text("from \(date.formatted(.relative(presentation: .named)))").geist(Talk.caption).foregroundStyle(Theme.dim).accessibilityIdentifier("card-old")
                    } else if let gain = wallet.dayGain {
                        Text("\(gain < 0 ? "\u{2212}" : "+")\(abs(gain).dollarsAndCents) today").geist(Talk.small).foregroundStyle(Theme.tint(for: gain))
                    }
                }
                .padding(.bottom, 4)
                ForEach(held.prefix(3)) { coin in row(coin) }
                if !rest.isEmpty {
                    Fold(title: "\(rest.count) more, \(rest.reduce(0) { $0 + ($1.value ?? 0) }.dollarsAndCents)", isOpen: $showsMore) {
                        VStack(spacing: 0) { ForEach(rest) { coin in row(coin) } }
                    }
                    .padding(.top, 6)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("balance-card")
        }
    }

    private func row(_ coin: WalletCoin) -> some View {
        Button {
            wallet.tab = .wallet
            wallet.show(.coin(coin.id))
        } label: {
            HStack(spacing: 10) {
                CoinIcon(coin: coin, size: Talk.logo)
                Text(coin.symbol).geist(Talk.text, .medium).lineLimit(1).minimumScaleFactor(0.6)
                Text(coin.balance.coins).geist(Talk.small).foregroundStyle(Theme.dim).lineLimit(1)
                Spacer(minLength: 8)
                Text(coin.value?.dollarsAndCents ?? String(localized: "No price")).geist(Talk.text).lineLimit(1).minimumScaleFactor(0.6).layoutPriority(1)
            }
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens it")
        .accessibilityIdentifier("card-coin-\(coin.id)")
    }
}
