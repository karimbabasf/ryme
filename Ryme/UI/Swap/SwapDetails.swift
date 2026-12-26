import SwiftUI

/// One line with the number that matters. Tap it and it opens into a card with the rest.
struct SwapDetails: View {
    @Bindable var swap: SwapModel
    let from: WalletCoin?
    let to: WalletCoin?
    @Binding var isOpen: Bool

    var body: some View {
        Folding(isOpen: $isOpen, closed: Theme.ground, id: "details", hint: isOpen ? "Hides the minimum, rate and fees" : "Shows how far the price may slip, the minimum, rate and fees") {
            HStack(spacing: 8) {
                if isOpen {
                    Text("Details")
                        .geist(17, .medium)
                        .transition(.trade)
                } else if let minimum {
                    // Smaller before it takes a second line, and never cut: it is the number that counts.
                    ViewThatFits(in: .horizontal) {
                        atLeast(minimum, 15).lineLimit(1)
                        atLeast(minimum, 13).lineLimit(1)
                        atLeast(minimum, 15)
                    }
                        .transition(.trade)
                }
                Spacer(minLength: 8)
                if !isOpen { Text("Details").geist(15, .medium).transition(.trade) }
                Chevron(isOpen: isOpen, size: 16)
                    .foregroundStyle(isOpen ? Theme.dim : Theme.ink)
            }
            .padding(.horizontal, Theme.inset)
            .frame(minHeight: isOpen ? 54 : 44)
        } content: {
            VStack(spacing: 0) {
                DetailLine("Price may slip") { SlippagePicker(choice: $swap.slippage) }
                DetailLine("You'll get at least") { Text(minimum ?? "0").accessibilityIdentifier("minimum") }
                DetailLine("Rate") { Text(rate) }
                if let share, share > 0, let title = swap.quote?.shareTitle {
                    DetailLine(title) { Text(share.dollarsAndCents).accessibilityIdentifier("ryme-fee") }
                    DetailLine("Swap service") { Text(rest) }
                } else {
                    DetailLine("Fee") { Text(fee) }
                }
            }
            .padding(.bottom, 10)
        }
    }

    private func atLeast(_ minimum: String, _ size: Double) -> some View {
        Text("You'll get at least \(minimum)").geist(size).foregroundStyle(Theme.dim)
    }

    private var minimum: String? {
        guard let quote = swap.quote, let to else { return nil }
        return to.amount(quote.minimum)
    }

    private var fee: String {
        guard let quote = swap.quote else { return Decimal(0).dollarsAndCents }
        return quote.fee.map(\.dollarsAndCents) ?? String(localized: "Unknown")
    }

    private var share: Decimal? { swap.quote?.share }
    private var rest: String {
        guard let fee = swap.quote?.fee, let share else { return String(localized: "Unknown") }
        return max(0, fee - share).dollarsAndCents
    }

    private var rate: String {
        guard let quote = swap.quote, let from, let to else { return "0" }
        return Ryme.rate(from, quote.request.pay, to, quote.get)
    }
}

struct DetailLine<Value: View>: View {
    let title: LocalizedStringResource
    let value: Value

    init(_ title: LocalizedStringResource, @ViewBuilder value: () -> Value) {
        self.title = title
        self.value = value()
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                label
                Spacer(minLength: 12)
                value
            }
            VStack(alignment: .leading, spacing: 4) {
                label
                value
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .geist(15)
        .lineLimit(1)
        .padding(.horizontal, Theme.inset)
        .frame(minHeight: 32)
        .accessibilityElement(children: .contain)
    }

    private var label: some View {
        Text(title).foregroundStyle(Theme.dim)
    }
}

private struct SlippagePicker: View {
    @Binding var choice: Slippage

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Slippage.allCases) { option in
                Button { choice = option } label: {
                    Text(option.value.formatted(.percent))
                        .geist(15, .medium)
                        .foregroundStyle(option == choice ? Theme.ink : Theme.dim)
                        .frame(minWidth: 52, minHeight: 30)
                        .background(option == choice ? Theme.top : .clear, in: .rect(cornerRadius: 9))
                        .padding(.vertical, 8)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(option == choice ? .isSelected : [])
            }
        }
        .padding(.horizontal, 3)
        .background { RoundedRectangle(cornerRadius: 12).fill(Theme.well).padding(.vertical, 5) }
        .fixedSize()
        .sensoryFeedback(.selection, trigger: choice)
    }
}
