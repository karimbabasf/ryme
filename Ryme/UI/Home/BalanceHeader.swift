import SwiftUI

/// The number everybody opens the app for, and the two things to do with money.
struct BalanceHeader: View {
    let model: WalletModel
    let height: Double

    private var isOld: Bool { model.isStale }
    private var shown: WalletSnapshot? { model.home }
    /// Nothing in it yet, so Receive is the thing to do.
    private var isFirstRun: Bool { shown?.held.isEmpty == true }
    private var room: (above: Double, below: Double) { height > 860 ? (36, 40) : height > 720 ? (18, 26) : (0, 14) }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 4) {
                label
                number
                note
            }
            .frame(maxWidth: .infinity)
            .padding(.top, room.above)
            .padding(.bottom, room.below)
            actions
        }
    }

    private var label: some View {
        HStack(spacing: 10) {
            Text(title)
                .geist(17)
                .foregroundStyle(Theme.dim)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .accessibilityHidden(shown?.unpriced.isEmpty ?? true)
                .accessibilityIdentifier("total-label")
            if isOld {
                // As tall as the line it stands in, so the page doesn't move. How old the numbers are is said under them.
                HStack(spacing: 5) {
                    Icon(.offline, size: 13)
                    Text("Offline")
                        .geist(14)
                }
                .foregroundStyle(Theme.dim)
                .padding(.horizontal, 8)
                .frame(minHeight: 22)
                .background(Theme.panel, in: .capsule)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("stale")
                .transition(.opacity)
            }
        }
    }

    @ViewBuilder private var number: some View {
        if let total = shown?.total {
            Text(total.dollarsAndCents)
                .geist(height > 720 ? 64 : 52, .medium, isTabular: true)
                .foregroundStyle(isOld ? Theme.dim : Theme.ink)
                .rolling(total)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .accessibilityLabel("Total balance \(total.dollarsAndCents)")
                .accessibilityIdentifier("total")
        } else if isOld || shown != nil {
            Text(shown == nil ? "Can't read your balance" : "No prices right now")
                .geist(32, .semibold)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(minHeight: 64)
                .accessibilityIdentifier("no-total")
        } else {
            RoundedRectangle(cornerRadius: Theme.innerRadius)
                .fill(Theme.panel)
                .frame(width: 276, height: 56)
                .padding(.vertical, 12)
                .accessibilityLabel("Reading your balance")
        }
    }

    @ViewBuilder private var note: some View {
        if isOld, let readAt = shown?.readAt {
            TimelineView(.everyMinute) { _ in
                Text("Prices from \(readAt.formatted(.relative(presentation: .numeric)))")
                    .geist(17)
                    .foregroundStyle(Theme.dim)
            }
        } else if !isOld, let gain = shown?.dayGain {
            HStack(spacing: 6) {
                Text(gain.signedDollars)
                    .foregroundStyle(Theme.tint(for: gain.rounded(2, .plain)))
                    .rolling(gain)
                Text("today")
                    .foregroundStyle(Theme.dim)
            }
            .geist(17)
            .accessibilityElement(children: .combine)
        } else if isFirstRun {
            Text("Tap Receive to add your first coins")
                .geist(17)
                .foregroundStyle(Theme.dim)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("first-run")
        } else if shown == nil, !isOld {
            Capsule()
                .fill(Theme.panel)
                .frame(width: 126, height: 16)
                .accessibilityHidden(true)
        }
    }

    private var actions: some View {
        HStack(spacing: 12) {
            Button { model.sheet = .send(nil) } label: { ButtonLabel(title: "Send", icon: .send) }
                .buttonStyle(isFirstRun ? .secondary : .primary)
                // Until the first read there is no coin to open it with.
                .disabled(shown == nil)
                .opens(.send(nil), radius: Theme.buttonRadius)
                .guided(.send)
            Button { model.sheet = .receive(nil) } label: { ButtonLabel(title: "Receive", icon: .receive) }
                .buttonStyle(isFirstRun ? .primary : .secondary)
                .opens(.receive(nil), radius: Theme.buttonRadius)
                .guided(.receive)
                .accessibilityIdentifier("home-receive")
        }
        .dynamicTypeSize(...Theme.largestAmount)
    }

    /// Says which coins the number leaves out.
    private var title: String {
        let missing = shown?.unpriced ?? []
        return switch missing.count {
        case 0: String(localized: "Your balance")
        case _ where shown?.total == nil: String(localized: "Your coins are below")
        case 1: String(localized: "Total without \(missing[0].symbol.shortAddress), which has no price")
        default: String(localized: "Total without \(missing.count) coins that have no price")
        }
    }
}

extension Decimal {
    /// "+$214.06", with a real minus below zero.
    var signedDollars: String {
        let size = abs(self).rounded(2, .plain)
        let sign = size == 0 ? "" : self > 0 ? "+" : "\u{2212}"
        return sign + size.formatted(.dollars)
    }
}
