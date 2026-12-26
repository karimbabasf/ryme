import SwiftUI

/// Send, receive and settings: a centered title, the way back on the left, cards, and one button under the thumb.
struct PageView<Content: View, Footer: View>: View {
    let title: LocalizedStringResource
    /// A step back inside the page. Without one the chevron leaves it.
    var back: (() -> Void)?
    /// Runs as soon as the page is left, before it has gone.
    var leave: () -> Void = {}
    var hidesBar = false
    /// For a page with no field of its own, so the keyboard of a sheet over it moves nothing.
    var holdsStill = false
    @ViewBuilder let content: Content
    @ViewBuilder let footer: Footer
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(spacing: Theme.gap) { content }
                    .padding(.horizontal, Theme.margin)
                    .padding(.bottom, 12)
            }
            // No anchor: it moves as far as it has to, and not at all for what is in sight.
            .environment(\.reveal) { scroll.scrollTo($0) }
        }
        .scrollBounceBehavior(.basedOnSize)
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .softTop()
        .softBottom()
        .safeAreaInset(edge: .top, spacing: 0) {
            if !hidesBar {
                PageBar(title: title, isLeaving: back == nil) {
                    if let back { back() } else {
                        leave()
                        dismiss()
                    }
                }
                .padding(.horizontal, Theme.margin)
                .background(Theme.ground)
                .transition(.opacity)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(spacing: 4) { footer }
                .padding(.horizontal, Theme.margin)
                .padding(.top, 8)
                .padding(.bottom, 4)
                .frame(maxWidth: .infinity)
                .background(Theme.ground)
        }
        .ignoresSafeArea(holdsStill ? .keyboard : [], edges: .bottom)
        .background(Theme.ground)
        .foregroundStyle(Theme.ink)
        .tint(Theme.ink)
        .preferredColorScheme(.light)
    }
}

extension EnvironmentValues {
    /// Brings a card that has just opened into sight.
    @Entry var reveal: (String) -> Void = { _ in }
}

/// Words that come under what somebody is looking at may start out of sight, and what stands above them may still be growing.
private struct ComesIntoSight: ViewModifier {
    let id: String
    let words: String
    @Environment(\.reveal) private var reveal

    func body(content: Content) -> some View {
        content
            .id(id)
            .task(id: words) { if (try? await Task.sleep(for: .milliseconds(450))) != nil { show() } }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)) { _ in show() }
    }

    private func show() { withAnimation(Theme.spring) { reveal(id) } }
}

extension View {
    /// Inside something that sets `reveal`.
    func comesIntoSight(_ id: String, _ words: String) -> some View { modifier(ComesIntoSight(id: id, words: words)) }
}

/// Title in the middle, one round button on the left.
struct PageBar: View {
    let title: LocalizedStringResource
    var isLeaving = true
    let back: () -> Void

    var body: some View {
        ZStack {
            Text(title)
                .geist(20, .semibold)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 52)
                .accessibilityAddTraits(.isHeader)
                .accessibilitySortPriority(1)
                // A new title comes with its page.
                .id(title.inAppLanguage)
                .transition(.trade)
            HStack {
                CircleButton(title: "Back", icon: .back, action: back)
                    .accessibilityIdentifier(isLeaving ? "close" : "back")
                Spacer()
            }
        }
        .frame(height: Theme.barHeight)
    }
}

/// The name of a tab, where Home has the logo.
struct PageTitle: View {
    let text: LocalizedStringResource

    var body: some View {
        Text(text)
            .geist(28, .semibold)
            .frame(maxWidth: .infinity, minHeight: Theme.barHeight, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

/// One line that opens to the rest of it, whatever that line looks like. The card grows on the one spring, its edge
/// uncovers the rows where they will stay, and the chevron turns with it.
struct Folding<Line: View, Content: View>: View {
    @Binding var isOpen: Bool
    /// While it is closed. White for a line that only becomes a card when it opens.
    var closed = Theme.panel
    /// Inside a card it has no ground of its own, and its edge still uncovers the rows.
    var isInCard = false
    var id = ""
    var hint: LocalizedStringResource = ""
    /// With its own `Chevron`.
    @ViewBuilder let line: Line
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(Theme.spring) { isOpen.toggle() } } label: {
                // In a card the row is 36 tall, and a thumb gets 44.
                line.contentShape(.rect.inset(by: isInCard ? -4 : 0))
            }
            // No change of size while held. It would move against the card that opens.
            .buttonStyle(PressStyle(scale: 1))
            .accessibilityValue(isOpen ? "Open" : "Closed")
            .accessibilityHint(Text(hint))
            .accessibilityIdentifier(id)
            // On the same spring as the card. Where nothing may move, a fade of its own.
            if isOpen { content.transition(Theme.spring == nil ? .trade : .opacity) }
        }
        .modifier(FoldGround(fill: isInCard ? nil : isOpen ? Theme.panel : closed))
        .sensoryFeedback(.selection, trigger: isOpen)
    }
}

private struct FoldGround: ViewModifier {
    let fill: Color?

    @ViewBuilder func body(content: Content) -> some View {
        // Square inside a card, or the round corners would cut the first letter of the title.
        if let fill { content.card(fill) } else { content.frame(maxWidth: .infinity, alignment: .leading).clipped() }
    }
}

struct Chevron: View {
    let isOpen: Bool
    var size = 18.0

    var body: some View { Icon(.chevron, size: size).rotationEffect(.degrees(isOpen ? 180 : 0)) }
}

/// A card that opens, or with `isInCard` a quiet line in somebody else's card, which brings the air around it.
struct Fold<Content: View>: View {
    let title: LocalizedStringResource
    @Binding var isOpen: Bool
    var isInCard = false
    var id = ""
    @ViewBuilder let content: Content

    private var side: Double { isInCard ? 0 : Theme.inset }

    var body: some View {
        Folding(isOpen: $isOpen, isInCard: isInCard, id: id) {
            HStack {
                Text(title)
                    .geist(isInCard ? 14 : 17, isInCard ? .regular : .medium)
                    .foregroundStyle(isInCard ? Theme.dim : Theme.ink)
                Spacer()
                Chevron(isOpen: isOpen, size: isInCard ? 16 : 18)
                    .foregroundStyle(Theme.dim)
            }
            .padding(.horizontal, side)
            .frame(minHeight: isInCard ? Talk.button : 56)
        } content: {
            content
                .padding(.horizontal, side)
                .padding(.bottom, side)
        }
    }
}

extension View {
    /// What scrolls under the bar fades out instead of being cut. Nothing at rest.
    func softTop() -> some View { modifier(SoftEdge(edge: .top)) }
    /// And what goes on under the button does the same, so a card there doesn't look broken.
    func softBottom() -> some View { modifier(SoftEdge(edge: .bottom)) }

    func card(_ fill: Color = Theme.panel) -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .background(fill, in: .rect(cornerRadius: Theme.radius))
            .clipShape(.rect(cornerRadius: Theme.radius))
    }
}

/// A card that holds one choice: what it is about, what was picked, and a chevron while there is more to pick from.
struct PickCard<Symbol: View>: View {
    let label: LocalizedStringResource
    let value: String
    var isOpen = false
    var canChange = true
    let id: String
    let action: () -> Void
    @ViewBuilder let symbol: Symbol

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                Text(label)
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                HStack(spacing: 10) {
                    symbol
                    Text(value)
                        .geist(17, .medium)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .contentTransition(.opacity)
                    Spacer(minLength: 0)
                    if canChange {
                        Chevron(isOpen: isOpen)
                            .foregroundStyle(Theme.dim)
                    }
                }
                .frame(minHeight: 24)
            }
            .padding(Theme.inset)
            .card()
            .contentShape(.rect(cornerRadius: Theme.radius))
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .disabled(!canChange)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(id)
    }
}

/// The choices, in a card of their own.
struct CoinOptions: View {
    let coins: [WalletCoin]
    var prompt: LocalizedStringResource?
    var showsBalance = true
    let pick: (WalletCoin) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let prompt { OptionsPrompt(text: prompt) }
            ForEach(coins) { coin in
                Button { withAnimation(Theme.spring) { pick(coin) } } label: {
                    HStack(spacing: 14) {
                        CoinIcon(coin: coin, size: 40)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(coin.symbol)
                                .geist(17, .medium)
                            Text(showsBalance ? coin.withOldName(String(localized: "You have \(coin.exactAmount(coin.balance))")) : coin.formerly == nil ? coin.whereItLives : coin.knownAs)
                                .geist(15)
                                .foregroundStyle(Theme.dim)
                                .lineLimit(2)
                                .minimumScaleFactor(0.8)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, Theme.inset)
                    .frame(minHeight: 64)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("choice-\(coin.id)")
            }
        }
        .padding(.vertical, 6)
        .card()
    }
}

struct NetworkOptions: View {
    let networks: [WalletNetwork]
    let prompt: LocalizedStringResource
    /// Where to find the answer. Few people know it.
    let hint: LocalizedStringResource
    var label: (WalletNetwork) -> String = \.name
    /// NEAR Intents has closed the way over it right now. It can still be picked, and the page says more.
    var isPaused: (WalletNetwork) -> Bool = { _ in false }
    let pick: (WalletNetwork) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            OptionsPrompt(text: prompt, hint: hint)
            ForEach(networks) { network in
                Button { withAnimation(Theme.spring) { pick(network) } } label: {
                    HStack(spacing: 14) {
                        NetworkIcon(network: network, size: 32)
                        Text(label(network))
                            .geist(17, .medium)
                        if isPaused(network) {
                            Spacer(minLength: 0)
                            Text("Paused")
                                .geist(15)
                                .foregroundStyle(Theme.dim)
                                .transition(.trade)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .padding(.horizontal, Theme.inset)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("network-\(network.id)")
            }
        }
        .padding(.vertical, 6)
        .card()
    }
}

private struct OptionsPrompt: View {
    let text: LocalizedStringResource
    var hint: LocalizedStringResource?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text).foregroundStyle(hint == nil ? Theme.dim : Theme.ink)
            if let hint { Text(hint).foregroundStyle(Theme.dim).accessibilityIdentifier("network-hint") }
        }
            .geist(15)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, Theme.inset)
            .padding(.vertical, 10)
    }
}

private extension WalletCoin {
    var whereItLives: String {
        if networks.count > 1 { return String(localized: "\(name) on \(networks.count) networks") }
        guard let only = networks.first, only.name != name else { return name }
        return String(localized: "\(name) on \(only.name)")
    }
}

private struct SoftEdge: ViewModifier {
    let edge: VerticalEdge
    /// Something is out of sight past this edge.
    @State private var goesOn = false
    /// The field somebody types in sits right over the button then, and must not fade.
    @State private var isTyping = false

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { page in
                edge == .top ? page.contentOffset.y + page.contentInsets.top > 2 : page.contentSize.height - page.visibleRect.maxY + page.contentInsets.bottom > 2
            } action: { _, now in
                withAnimation(Theme.fade) { goesOn = now }
            }
            .overlay(alignment: edge == .top ? .top : .bottom) {
                LinearGradient(colors: [Theme.ground, Theme.ground.opacity(0)], startPoint: edge == .top ? .top : .bottom, endPoint: edge == .top ? .bottom : .top)
                    .frame(height: 24)
                    .opacity(goesOn && !isTyping ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in isTyping = edge == .bottom }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in isTyping = false }
    }
}
