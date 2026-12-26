import SwiftUI

/// One coin, in three shapes: a row, the open coin, and a choice in the swap picker.
/// It stays the same view in all three, so its icon and name stay put while the rest grows around them.
struct CoinRow: View {
    let coin: WalletCoin
    let model: WalletModel
    let space: Namespace.ID
    @State private var scrub: WalletPricePoint?
    @State private var chart = ChartModel()

    private var isOpen: Bool { model.openCoin == coin.id }
    private var isPicking: Bool { model.swap?.hasPicked == true }
    private var isPicked: Bool { isPicking && model.swap?.to == coin.id }
    /// NEAR Intents has closed the way to it right now. It can still be picked, and the page says more.
    private var isPaused: Bool { isPicking && model.outages.stoppingSwaps != nil }
    /// Its icon and name are on their way to the swap. What stays here is the list that fades out.
    private var hasLeft: Bool { model.swap.map { $0.from == coin.id && !$0.isPicking } ?? false }

    var body: some View {
        VStack(spacing: 0) {
            Button(action: tap) {
                CoinRowHeader(coin: coin, space: space, isOpen: isOpen, isPicking: isPicking, isPicked: isPicked, isPaused: isPaused, isOld: model.isStale, hasLeft: hasLeft)
                    .padding(.horizontal, isOpen ? Theme.inset + 4 : isPicking ? 12 : 4)
                    .padding(.top, isOpen ? 12 : 0)
                    .frame(minHeight: 68)
                    .contentShape(.rect)
            }
            .buttonStyle(PressStyle(scale: isOpen ? 1 : 0.98))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityHint(isPicking ? "" : isOpen ? "Closes it" : "Opens it here")
            .accessibilityAddTraits(isPicked ? [.isButton, .isSelected] : .isButton)
            .accessibilityIdentifier("coin-\(coin.id)")
            if isOpen {
                OpenCoin(coin: coin, model: model, chart: chart, scrub: $scrub)
                    .transition(.opacity)
            }
        }
        .background {
            RoundedRectangle(cornerRadius: Theme.radius)
                .fill(isOpen || isPicked ? Theme.panel : Theme.ground)
                .matchedGeometryEffect(id: "card-\(coin.id)", in: space)
        }
        .clipShape(.rect(cornerRadius: Theme.radius))
        .offset(x: isOpen ? model.backDrag * 0.8 : 0)
        .scaleEffect(isOpen ? 1 - min(model.backDrag, 300) / 3000 : 1)
        .opacity(isOpen ? 1 - min(model.backDrag, 300) / 600 : 1)
        .gesture(BackSwipe(isOn: isOpen) { model.backDrag = $0 } onEnd: { model.letGo(leaves: $0) })
    }

    private var label: String {
        var parts = [coin.name]
        if isPicking, coin.formerly != nil { parts.append(coin.knownAs) }
        if isPaused { parts.append(String(localized: "Paused")) }
        if let price = coin.price { parts.append(String(localized: "price \(price.dollars)")) }
        if let change = coin.dayChange, coin.hasChart {
            let share = abs(change).formatted(.percent.precision(.fractionLength(2)))
            parts.append(change < 0 ? String(localized: "down \(share) today") : String(localized: "up \(share) today"))
        }
        if coin.balance > 0 {
            parts.append(String(localized: "you own \(coin.amount(coin.balance))"))
            if let value = coin.value { parts.append(String(localized: "worth \(value.dollarsAndCents)")) }
        }
        return parts.joined(separator: ", ")
    }

    private func tap() {
        if let swap = model.swap {
            guard swap.isPicking else { return }
            swap.pick(coin.id)
        } else {
            scrub = nil
            model.show(isOpen ? .list : .coin(coin.id))
        }
    }
}

private struct CoinRowHeader: View {
    let coin: WalletCoin
    let space: Namespace.ID
    let isOpen: Bool
    let isPicking: Bool
    let isPicked: Bool
    let isPaused: Bool
    let isOld: Bool
    let hasLeft: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private var isHeld: Bool { coin.balance > 0 }

    var body: some View {
        let isLarge = typeSize.isAccessibilitySize
        let layout = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
        layout {
            HStack(spacing: 14) {
                CoinIcon(coin: coin, size: 44, space: space)
                    .animation(nil) { $0.opacity(hasLeft ? 0 : 1) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(coin.symbol)
                        .geist(17, .medium)
                        .lineLimit(1)
                        .matchedGeometryEffect(id: "name-\(coin.id)", in: space, properties: .position, anchor: .leading)
                        .animation(nil) { $0.opacity(hasLeft ? 0 : 1) }
                    // What is theirs stands under the name. The right side is always the price, so nobody takes one for the other.
                    Text(isPicking ? coin.knownAs : !isHeld ? coin.name : coin.value.map { "\(coin.amount(coin.balance)) \u{B7} \($0.dollarsAndCents)" } ?? coin.amount(coin.balance))
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .rolling(coin.value ?? coin.balance)
                }
            }
            if !isLarge { Spacer(minLength: 8) }
            HStack(spacing: 14) {
                if isOpen {
                    Icon(.chevron, size: 16)
                        .rotationEffect(.degrees(180))
                        .frame(width: 32, height: 32)
                        .background(Theme.top, in: .circle)
                        .transition(.trade)
                } else {
                    money
                        .transition(.trade)
                }
                if isPicked {
                    Icon(.check, size: 14)
                        .frame(width: 24, height: 24)
                        .background(Theme.accent, in: .circle)
                        .transition(.sign)
                }
            }
            .layoutPriority(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, isLarge ? 12 : 8)
    }

    /// What one costs, on every row, and how that moved today.
    private var money: some View {
        VStack(alignment: typeSize.isAccessibilitySize ? .leading : .trailing, spacing: 2) {
            Text(coin.price?.dollars ?? String(localized: "No price"))
                .geist(17, .medium)
                .foregroundStyle(Theme.ink)
                .rolling(coin.price ?? 0)
            if isPaused {
                Text("Paused")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .transition(.trade)
            } else if !isOld, let change = coin.dayChange?.rounded(4, .plain) {
                Text(change.signedPercent)
                    .geist(15)
                    .foregroundStyle(Theme.tint(for: change))
            }
        }
        .lineLimit(1)
    }
}
