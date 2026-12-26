import SwiftUI

/// Two coins, one fee, one yes. The amount is typed in place, and the price keeps itself fresh.
struct SwapCard: View {
    let card: SwapCardModel
    let slot: CardSlot
    let wallet: WalletModel
    let agent: AgentModel
    /// Only the newest answer asks for prices.
    let isLast: Bool
    @State private var showsMore = false
    @State private var isPicking = false
    @FocusState private var focus: CardField?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        // The card stays while what is in it changes, or the page is empty for a moment.
        VStack(spacing: 0) { stage }
        .card()
        .onChange(of: wallet.hasSnapshot, initial: true) { _, isLoaded in card.prepare(wallet.coin, isLoaded: isLoaded) }
        .onChange(of: card.draft) { _, now in
            card.edited()
            agent.changed(.swap(now), on: slot)
        }
        .task(id: card.watch(balance: balance, isLast: isLast)) {
            if card.watch(balance: balance, isLast: isLast).isOn { await card.swap?.keepQuoted(balance: balance, service: wallet.service) }
        }
        .onChange(of: wallet.outages.isEmpty) { _, isEmpty in if isEmpty { card.swap?.wake() } }
        .task(id: card.swap?.quote?.id) { await card.expire() }
        .task(id: card.touches) { if (try? await Task.sleep(for: SwapCardModel.patience)) != nil { card.rest() } }
        .task(id: card.swap?.tracked?.id) {
            guard let swap = card.swap, let sent = swap.tracked, !sent.status.isOver else { return }
            await wallet.follow(sent) { swap.track($0) }
        }
        .onChange(of: card.swap?.problem) { card.checkForFailure { agent.noted($0, on: slot) } }
        .onChange(of: card.swap?.tracked?.status) { card.checkForFailure { agent.noted($0, on: slot) } }
        .sensoryFeedback(trigger: card.swap?.tracked?.status) { _, status in status == .done ? .success : nil }
        // Nobody is asked for their face over a swap they walked away from.
        .onDisappear { card.swap?.approving.callOff() }
        .onChange(of: scenePhase) { if scenePhase == .background { card.swap?.approving.callOff() } }
    }

    @ViewBuilder private var stage: some View {
        if card.isClosed {
            Closed(card: .swap(card.draft), text: "A newer card took its place.", id: "card-replaced").transition(.lateFade)
        } else if let swap = card.swap {
            let from = wallet.coin(swap.from) ?? swap.coin
            if let tracked = swap.tracked {
                MoveProgress(move: tracked, wallet: wallet, again: isLast ? { card.again() } : nil).transition(.lateFade)
            } else if card.isDeclined {
                Closed(card: .swap(card.draft)).transition(.lateFade)
            } else {
                form(swap, from, swap.to.flatMap(wallet.coin)).transition(.quickFade)
            }
        } else if card.isUnknown {
            CardBox { CardNote(text: String(localized: "Your money has not moved. This wallet doesn't have one of these coins."), tint: Theme.ink) }
        } else {
            CardBox(spacing: 12) {
                CoinBones()
                CoinBones()
            }
        }
    }

    private var balance: Decimal { card.swap.flatMap { wallet.coin($0.from)?.balance } ?? 0 }

    private func form(_ swap: SwapModel, _ from: WalletCoin, _ to: WalletCoin?) -> some View {
        CardBox(spacing: 8) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 10) {
                    AmountRow(coin: from, entry: swap.entry, isOver: swap.entry.amount > from.balance || swap.entry.unread != nil, focus: $focus)
                    if let to { GetRow(coin: to, swap: swap, isOld: card.isOld, isPicking: isPicking, change: card.picksCoin ? { showCoins() } : nil) }
                }
                if to != nil {
                    CircleButton(title: "Swap the other way", icon: .swap, fill: Theme.top, size: 36) { card.flip(wallet.coin) }
                        .disabled(!card.canFlip(wallet.coin))
                        .accessibilityIdentifier("card-flip")
                }
            }
            if to == nil || isPicking {
                CoinChoices(prompt: String(localized: "Which coin do you want to get?"), coins: wallet.choices(besides: from.id), picked: to?.id) { coin in
                    isPicking = false
                    card.pick(coin)
                }
                .padding(.top, 4)
                .transition(.cards)
            }
            if let to { middle(swap, from, to) }
            buttons(swap, from)
                .padding(.top, 4)
        }
        .edits(slot.id, $focus, entry: swap.entry, balance: from.balance, agent: agent)
        .onChange(of: swap.entry.amount) { card.touch() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("swap-card")
    }

    private func showCoins() {
        focus = nil
        withAnimation(Theme.spring) { isPicking.toggle() }
    }

    @ViewBuilder private func middle(_ swap: SwapModel, _ from: WalletCoin, _ to: WalletCoin) -> some View {
        if from.balance == 0 {
            note(String(localized: "You have no \(from.symbol) yet."))
        } else if let unread = swap.entry.unread {
            note(unread.note, isBad: true)
        } else if swap.entry.amount > from.balance {
            note(String(localized: "You only have \(from.exactAmount(from.balance))."), isBad: true)
        } else if case .belowMinimum(let least) = swap.problem {
            note(least.map { String(localized: "Smallest is \(from.amount($0)).") } ?? String(localized: "That is too small to swap."), isBad: true)
        } else if let problem = swap.problem?.explained(by: wallet.outages.stoppingSwaps) {
            note(swap.hasTried ? problem.sentence(paying: swap.entry.amount, of: from) : problem.reason(paying: swap.entry.amount, of: from)).accessibilityIdentifier("card-trouble")
        } else if let before = swap.before {
            note(String(localized: "Your money has not moved. The price got worse: it was \(to.said(before)).")).accessibilityIdentifier("card-trouble")
        } else if swap.entry.amount > 0 {
            CardFold(title: summary(swap, to), isOpen: $showsMore, id: "card-more") {
                VStack(spacing: 8) {
                    if let quote = swap.quote {
                        if let share = quote.share, share > 0 {
                            CardFact(name: quote.shareTitle, value: share.dollarsAndCents)
                            CardFact(name: "Swap service", value: quote.fee.map { max(0, $0 - share).dollarsAndCents } ?? String(localized: "Unknown"))
                        } else {
                            CardFact(name: "Fee", value: quote.fee?.dollarsAndCents ?? String(localized: "Unknown"))
                        }
                        if to.said(quote.get) != to.exactAmount(quote.get) { CardFact(name: "You'll get", value: to.exactAmount(quote.get)) }
                    }
                    CardFact(name: "You'll get at least", value: swap.quote.map { to.amount($0.minimum) } ?? "0")
                    CardFact(name: "Rate", value: swap.quote.map { rate(from, $0.request.pay, to, $0.get) } ?? "0")
                    CardFact(name: "Price may slip", value: swap.slippage.value.formatted(.percent))
                }
            }
        }
    }

    private func note(_ text: String, isBad: Bool = false) -> some View {
        CardNote(text: text, tint: isBad ? Theme.down : Theme.ink)
            .padding(.vertical, 8)
            .transition(.opacity)
    }

    /// The number that is promised, as on the swap page. The fee is in it already and has its lines inside.
    private func summary(_ swap: SwapModel, _ to: WalletCoin) -> LocalizedStringResource {
        guard let quote = swap.quote else { return card.isWaiting ? "No price yet" : "Getting a price" }
        return showsMore ? "Details" : "You'll get at least \(to.said(quote.minimum))"
    }

    private func buttons(_ swap: SwapModel, _ from: WalletCoin) -> some View {
        CardActions(canDecline: !card.isUnderWay, decline: { if card.decline() { agent.noted(.declined, on: slot) } }) {
            if from.balance == 0 || swap.problem?.needsMore(of: from, paying: swap.entry.amount) == true {
                Button("Receive \(from.symbol)") { wallet.sheet = .receive(from.id) }
                    .buttonStyle(.primary)
            } else if let problem = swap.problem, !problem.isAboutAmount {
                WayOnButton(problem: problem, hasLooked: card.hasLooked, again: card.renew) {
                    card.hasLooked = true
                    wallet.seeActivity()
                }
                .accessibilityIdentifier("card-renew")
            } else if card.isWaiting {
                Button("Get a new price", action: card.renew)
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("card-renew")
            } else if swap.entry.amount == 0, focus == nil {
                Button("Enter an amount") { focus = .amount }
                    .buttonStyle(.inCard)
                    .accessibilityIdentifier("card-next")
            } else {
                ApproveBar(title: title(swap, from), isReady: card.isReady, subject: swap.ask(of: 0).request, id: "card-approve", first: "Getting the final price", going: "Swapping") { approval in
                    focus = nil
                    return await card.approve(approval, service: wallet.service) { agent.noted($0, on: slot) }
                }
            }
        }
    }

    private func title(_ swap: SwapModel, _ from: WalletCoin) -> String {
        if swap.entry.amount == 0 { return String(localized: "Enter an amount") }
        if swap.to == nil { return String(localized: "Pick a coin") }
        if swap.entry.amount > from.balance { return String(localized: "Not enough \(from.symbol)") }
        if case .belowMinimum = swap.problem { return String(localized: "Too small to swap") }
        return swap.before == nil ? String(localized: "Swap") : String(localized: "Swap at this price")
    }
}

/// What comes in. It dims while the next price is on its way.
private struct GetRow: View {
    let coin: WalletCoin
    let swap: SwapModel
    let isOld: Bool
    var isPicking = false
    /// Where the coin was left to them.
    var change: (() -> Void)?

    var body: some View {
        let get = swap.quote?.get
        HStack(spacing: 10) {
            CoinIcon(coin: coin, size: Talk.logo)
            HStack(spacing: 0) {
                Text(coin.said(get ?? 0))
                    .geist(Talk.amount, .semibold)
                    .foregroundStyle(get == nil || swap.isQuoting ? Theme.faint : isOld ? Theme.dim : Theme.ink)
                    .rolling(get ?? 0)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .accessibilityIdentifier("card-get")
                if let change {
                    Button(action: change) { Chevron(isOpen: isPicking, size: 14).foregroundStyle(Theme.dim).frame(width: 44, height: 44).contentShape(.rect) }
                        .buttonStyle(PressStyle())
                        .padding(.vertical, -6)
                        .padding(.leading, -11)
                        .accessibilityLabel("Pick another coin")
                        .accessibilityIdentifier("card-coin")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .layoutPriority(1)
            ZStack(alignment: .trailing) {
                if swap.isQuoting {
                    Spinner(size: 14).foregroundStyle(Theme.dim).transition(.opacity)
                } else if isOld {
                    Text("Old price").geist(Talk.caption).foregroundStyle(Theme.dim).fixedSize().transition(.opacity)
                }
            }
            .animation(Theme.fade, value: swap.isQuoting)
        }
        .frame(minHeight: Self.height)
    }

    /// As tall as the field above it, so the two coins stand apart evenly.
    static let height = 40.0
}

/// The amount is the field. White, like every control on a card.
struct AmountRow: View {
    let coin: WalletCoin
    let entry: AmountEntry
    let isOver: Bool
    var isPicking = false
    /// Opens the list of coins, where another one can be picked.
    var change: (() -> Void)?
    let focus: FocusState<CardField?>.Binding
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: 0) {
            CoinIcon(coin: coin, size: Talk.logo)
                .padding(.trailing, 10)
            HStack(spacing: 6) {
                AmountInput(entry: entry, label: "Amount of \(coin.name)", isWrong: isOver, isSmall: true)
                    .focused(focus, equals: .amount)
                if let change {
                    Button(action: change) {
                        HStack(spacing: 4) {
                            Text(coin.symbol).geist(Talk.amount, .semibold).fixedSize()
                            Chevron(isOpen: isPicking, size: 14).foregroundStyle(Theme.dim)
                        }
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                    }
                    .buttonStyle(PressStyle(scale: 1))
                    .padding(.vertical, -4)
                    .accessibilityHint("Picks another coin")
                    .accessibilityIdentifier("card-coin")
                } else { Text(coin.symbol).geist(Talk.amount, .semibold).fixedSize() }
            }
            .padding(.horizontal, 10)
            .background {
                RoundedRectangle(cornerRadius: Theme.innerRadius)
                    .fill(Theme.top)
                    .onTapGesture { focus.wrappedValue = .amount }
                    .accessibilityHidden(true)
            }
            .padding(.leading, -4)
            // A long number keeps its room, and the dollars step aside for it.
            .layoutPriority(1)
            ViewThatFits(in: .horizontal) {
                if let price = coin.price, !typeSize.isAccessibilitySize {
                    Text((price * entry.amount).formatted(.dollars))
                        .geist(Talk.small)
                        .foregroundStyle(Theme.dim)
                        .lineLimit(1)
                        .rolling(entry.amount)
                        .padding(.leading, 10)
                }
                Color.clear.frame(width: 0, height: 0)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(minHeight: GetRow.height)
    }
}

/// No on the left, yes on the right and wider.
struct CardActions<Yes: View>: View {
    var canDecline = true
    let decline: () -> Void
    @ViewBuilder let yes: Yes
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Button("Not now", action: decline)
                .buttonStyle(.inCard)
                .disabled(!canDecline)
                .frame(maxWidth: typeSize.isAccessibilitySize ? .infinity : 96)
                .accessibilityIdentifier("card-no")
            yes
        }
    }
}

/// Said no to, or replaced. It stays in the chat, small.
struct Closed: View {
    let card: AgentCard
    var text: LocalizedStringResource = "Okay, left as it is."
    var id = "card-declined"

    var body: some View {
        HStack(spacing: 12) {
            if let kind = card.kind { MoveIcon(kind: kind, size: Talk.logo, ground: Theme.panel) }
            Text(text).talk()
        }
        .padding(Talk.inset)
        .card()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(id)
    }
}

extension View {
    /// While a field on a card has the keyboard, its way out stands where the message field was, with the quick shares if it is the amount.
    func edits(_ card: UUID, _ focus: FocusState<CardField?>.Binding, entry: AmountEntry?, balance: Decimal, agent: AgentModel) -> some View {
        onChange(of: focus.wrappedValue) { _, now in
            if let now { agent.editing = CardEditing(card: card, entry: now == .amount ? entry : nil, balance: balance) } else if agent.editing?.card == card { agent.editing = nil }
        }
        .onChange(of: agent.editing?.card) { _, now in if now != card { focus.wrappedValue = nil } }
    }
}
