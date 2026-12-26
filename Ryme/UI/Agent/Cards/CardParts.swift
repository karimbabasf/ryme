import SwiftUI

/// The box every card lives in.
struct CardBox<Content: View>: View {
    var spacing = 10.0
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) { content }
            .padding(Talk.inset)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
            .cardButtons()
    }
}

/// A quiet line inside a card that opens to the rest. Space parts it from what stands above.
struct CardFold<Content: View>: View {
    let title: LocalizedStringResource
    @Binding var isOpen: Bool
    var id = "card-fold"
    @ViewBuilder let content: Content

    var body: some View {
        Fold(title: title, isOpen: $isOpen, isInCard: true, id: id) {
            content
                .padding(.top, 2)
                .padding(.bottom, 10)
        }
        // Where a rule was once.
        .padding(.top, 5)
    }
}

/// One short line under the numbers.
struct CardNote: View {
    let text: String
    var tint = Theme.dim

    var body: some View {
        Text(text)
            .geist(Talk.small, tint == Theme.dim ? .regular : .medium)
            .foregroundStyle(tint)
            .fixedSize(horizontal: false, vertical: true)
            .contentTransition(.opacity)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Grey shapes in the size of what is coming.
struct Bone: View {
    var width: CGFloat?
    var height = 14.0
    var isRound = false

    var body: some View {
        RoundedRectangle(cornerRadius: isRound ? height / 2 : 5)
            .fill(Theme.well)
            .frame(width: width, height: height)
            .accessibilityHidden(true)
    }
}

struct CoinBones: View {
    var body: some View {
        HStack(spacing: 10) {
            Bone(width: Talk.logo, height: Talk.logo, isRound: true)
            Bone(width: 120, height: 18)
            Spacer(minLength: 0)
            Bone(width: 56)
        }
    }
}

/// A line of facts, as in the swap's details and in the chat's size.
struct CardFact: View {
    let name: LocalizedStringResource
    let value: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                title
                Spacer(minLength: 12)
                number.lineLimit(1)
            }
            VStack(alignment: .leading, spacing: 2) {
                title
                number
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .geist(Talk.small)
        .accessibilityElement(children: .combine)
    }

    private var title: some View { Text(name).foregroundStyle(Theme.dim) }
    private var number: some View { Text(value) }
}

/// A long address or hash: short to look at, whole when copied.
struct CopyLine: View {
    let name: LocalizedStringResource
    let text: String
    var shown: String?
    var page: URL?
    @State private var isCopied = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        HStack(spacing: 8) {
            Button(action: copy) {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).geist(Talk.caption).foregroundStyle(Theme.dim)
                        Text(shown ?? text).geistMono(Talk.caption).multilineTextAlignment(.leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(isCopied ? .check : .copy, size: 15)
                        .contentTransition(.opacity)
                        .frame(width: 32, height: 32)
                        .background(Theme.top, in: .circle)
                }
                .frame(minHeight: 44)
                .contentShape(.rect)
            }
            .buttonStyle(PressStyle(scale: 0.98))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(name))
            .accessibilityValue(text)
            .accessibilityHint("Copies it")
            .accessibilityAddTraits(.isButton)
            if let page, page.scheme == "https" {
                CircleButton(title: "Open it in an explorer", icon: .send, fill: Theme.top, size: 32) { openURL(page) }
            }
        }
        .sensoryFeedback(.success, trigger: isCopied) { _, now in now }
    }

    private func copy() {
        UIPasteboard.general.string = text
        withAnimation(Theme.fade) { isCopied = true }
        Task {
            try? await Task.sleep(for: .seconds(2))
            withAnimation(Theme.fade) { isCopied = false }
        }
    }
}

extension String {
    var shortened: String { count > 22 ? "\(prefix(10))\u{2026}\(suffix(8))" : self }
}

extension WalletCoin {
    /// For a card. Dollars are said to the cent, rounded down like everything else.
    func said(_ value: Decimal) -> String {
        guard isDollar, value >= 0.01 || value == 0 else { return amount(value) }
        return "\(value.rounded(2, .down).formatted(.number.precision(.fractionLength(value == 0 ? 0 : 2)))) \(symbol)"
    }
}
