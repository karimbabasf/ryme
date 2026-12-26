import SwiftUI

/// How much, and to whom. What they said stands there, what is missing is one question at a time, and the whole address is always in sight: it is the one
/// thing that can't be taken back.
struct SendCard: View {
    let card: SendCardModel
    let slot: CardSlot
    let wallet: WalletModel
    let agent: AgentModel
    let isLast: Bool
    @State private var showsMore = false
    @State private var picking: Picking?
    @State private var isScanning = false
    @FocusState private var focus: CardField?
    @Environment(\.scenePhase) private var scenePhase

    /// A list that is open to change what is there already. One that is missing opens its list by itself.
    private enum Picking { case coin, network }

    var body: some View {
        // The card stays while what is in it changes, or the page is empty for a moment.
        VStack(spacing: 0) { stage }
        .card()
        .onChange(of: wallet.hasSnapshot, initial: true) { _, isLoaded in card.prepare(wallet.coin, isLoaded: isLoaded, service: wallet.service) }
        .onChange(of: onlyTo, initial: true) { card.onlyTo = onlyTo }
        .onChange(of: wallet.history, initial: true) { (card.paidHere, card.paid) = (Toolbox.paid(wallet.history ?? []), Toolbox.receivers(wallet.history ?? [])) }
        .onChange(of: card.draft) { _, now in
            card.edited()
            agent.changed(.send(now), on: slot)
        }
        .onChange(of: card.send?.address) { old, new in read(old ?? "", new ?? "") }
        .task(id: card.watch(balance: balance, isLast: isLast)) {
            if card.watch(balance: balance, isLast: isLast).isOn { await card.keepQuoted(balance: balance) }
        }
        .task(id: card.send?.quote?.id) { await card.expire() }
        .task(id: card.touches) { if (try? await Task.sleep(for: SwapCardModel.patience)) != nil { card.rest() } }
        .task(id: card.send?.tracked?.id) {
            guard let send = card.send, let sent = send.tracked, !sent.status.isOver else { return }
            await wallet.follow(sent) { send.track($0) }
        }
        .onChange(of: card.send?.problem) { card.checkForFailure { agent.noted($0, on: slot) } }
        .onChange(of: card.send?.tracked?.status) { card.checkForFailure { agent.noted($0, on: slot) } }
        .sensoryFeedback(trigger: card.send?.tracked?.status) { _, status in status == .done ? .success : nil }
        .onDisappear { card.send?.approving.callOff() }
        .onChange(of: scenePhase) { if scenePhase == .background { card.send?.approving.callOff() } }
        .sheet(isPresented: $isScanning) {
            ScanView { found in
                isScanning = false
                card.send?.address = found
            }
            .presentationBackground(Theme.ground)
        }
    }

    @ViewBuilder private var stage: some View {
        if card.isClosed {
            Closed(card: .send(card.draft), text: "A newer card took its place.", id: "card-replaced").transition(.lateFade)
        } else if let tracked = card.send?.tracked {
            MoveProgress(move: tracked, wallet: wallet, again: isLast ? { card.again() } : nil).transition(.lateFade)
        } else if card.isDeclined {
            Closed(card: .send(card.draft)).transition(.lateFade)
        } else if card.isPrepared {
            form.transition(.quickFade)
        } else {
            CardBox(spacing: 12) {
                CoinBones()
                Bone(height: 36)
            }
        }
    }

    // MARK: What it looks at

    private var coin: WalletCoin? { card.send.map { wallet.coin($0.coin.id) ?? $0.coin } }
    private var balance: Decimal { coin?.balance ?? 0 }
    private var onlyTo: [String]? { agent.settings?.values.onlyPaidBefore == true ? Toolbox.paid(wallet.history ?? []) : nil }

    /// What they hold and can send, to this address if there is one.
    private var coins: [WalletCoin] {
        let draft = card.draft, places = draft.address.map(wallet.service.networks) ?? draft.network.map { [$0] }
        return wallet.held.filter { coin in coin.isOffered && coin.networks.contains { $0.canSend && places?.contains($0) != false } }
    }

    // MARK: The form

    private var form: some View {
        CardBox(spacing: 4) {
            if let send = card.send, let coin {
                AmountRow(coin: coin, entry: send.entry, isOver: send.entry.amount > coin.balance || send.entry.unread != nil, isPicking: picking == .coin, change: { open(.coin) }, focus: $focus)
                if picking == .coin {
                    CoinChoices(prompt: String(localized: "Which coin do you want to send?"), coins: coins, picked: coin.id, pick: pick).padding(.top, 8).transition(.cards)
                } else {
                    SendTo(
                        card: card, send: send, coin: coin, history: wallet.history, offers: offers(coin), isPicking: picking == .network, change: { open(.network) }, pick: pick,
                        scan: card.onlyTo == nil ? { isScanning = true } : nil, focus: $focus
                    )
                    .padding(.top, 6)
                    .transition(.cards)
                }
                if picking == nil { middle(send, coin) }
            } else {
                if coins.isEmpty {
                    CardNote(text: wallet.held.isEmpty ? String(localized: "You have no coins to send yet.") : String(localized: "None of your coins can go there."), tint: Theme.ink).accessibilityIdentifier("card-no-coins")
                } else {
                    CoinChoices(prompt: card.draft.amount.map { String(localized: "\($0.coins) of which coin?") } ?? String(localized: "Which coin do you want to send?"), coins: coins, pick: pick).transition(.cards)
                }
                if let address = card.draft.address { AddressLines(address: address, network: card.draft.network).padding(.top, 8) }
            }
            // The fee and the notes bring their own air.
            buttons
                .padding(.top, card.request == nil || picking != nil ? 8 : 4)
        }
        .edits(slot.id, $focus, entry: card.send?.entry, balance: balance, agent: agent)
        .animation(Theme.spring, value: card.draft.network)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("send-card")
    }

    private func offers(_ coin: WalletCoin) -> [AddressOffer] {
        AddressOffer.all(card.draft, coin, history: wallet.history ?? [], onlyPaid: card.onlyTo != nil, find: wallet.coin, networks: wallet.service.networks)
    }

    private func open(_ list: Picking) {
        focus = nil
        withAnimation(Theme.spring) { picking = picking == list ? nil : list }
    }

    private func pick(_ coin: WalletCoin) {
        picking = nil
        card.pick(coin, service: wallet.service)
    }

    private func pick(_ network: WalletNetwork) {
        picking = nil
        card.pick(network)
    }

    /// The same as on the send page: what was pasted whole puts the keyboard away.
    private func read(_ old: String, _ new: String) {
        guard let send = card.send else { return }
        let isPasted = new.count > old.count + 8, isFinished = new.contains(where: \.isNewline)
        withAnimation(Theme.spring) { card.readAddress() }
        if isFinished || isPasted && !send.isUnknownAddress { focus = nil }
    }

    // MARK: The fee, or what is in the way

    @ViewBuilder private func middle(_ send: SendModel, _ coin: WalletCoin) -> some View {
        if coin.balance == 0 {
            note(String(localized: "You have no \(coin.symbol) yet."), Theme.ink)
        } else if let unread = send.entry.unread {
            note(unread.note, Theme.down)
        } else if send.entry.amount > coin.balance {
            note(String(localized: "You only have \(coin.exactAmount(coin.balance))."), Theme.down)
        } else if case .belowMinimum(let least) = send.problem {
            note(least.map { String(localized: "Smallest is \(coin.amount($0)).") } ?? String(localized: "That is too small to send."), Theme.down)
        } else if let problem = card.trouble ?? send.problem, !problem.isAboutAddress {
            note(card.trouble == nil ? problem.reason(paying: send.entry.amount, of: coin) : problem.sentence(paying: send.entry.amount, of: coin), Theme.ink).accessibilityIdentifier("card-trouble")
        } else if card.request != nil {
            CardFold(title: fee(send, coin), isOpen: $showsMore, id: "card-more") {
                VStack(alignment: .leading, spacing: 8) {
                    if let quote = send.quote {
                        CardFact(name: "They get", value: coin.amount(quote.arrives))
                        if coin.amount(quote.minimum) != coin.amount(quote.arrives) { CardFact(name: "They get at least", value: coin.amount(quote.minimum)) }
                        if quote.payments > 1 { CardNote(text: String(localized: "It goes as \(quote.payments) payments, and one that can't get through comes back to you.")) }
                    }
                }
            }
            .transition(.cards)
        }
    }

    private func note(_ text: String, _ tint: Color) -> some View {
        CardNote(text: text, tint: tint)
            .padding(.vertical, 8)
            .transition(.opacity)
    }

    private func fee(_ send: SendModel, _ coin: WalletCoin) -> LocalizedStringResource {
        guard let quote = send.quote else { return card.isWaiting ? "No fee yet" : "Getting the fee" }
        guard let price = coin.price else { return "Fee \(coin.amount(quote.fee))" }
        return "Fee \((price * quote.fee).dollarsInLine)"
    }

    // MARK: Their answer

    private var buttons: some View {
        CardActions(canDecline: !card.isUnderWay, decline: { if card.decline() { agent.noted(.declined, on: slot) } }) {
            if let coin, coin.balance == 0 {
                Button("Receive \(coin.symbol)") { wallet.sheet = .receive(coin.id) }
                    .buttonStyle(.primary)
            } else if coin == nil, wallet.held.isEmpty {
                Button("Receive") { wallet.sheet = .receive(nil) }
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("card-receive")
            } else if card.send?.needsMore == true, let coin {
                Button("Receive \(coin.symbol)") { wallet.sheet = .receive(coin.id) }
                    .buttonStyle(.primary)
            } else if card.request != nil, let problem = card.trouble ?? card.send?.problem, !problem.isAboutAmount, !problem.isAboutAddress {
                WayOnButton(problem: problem, hasLooked: card.hasLooked, again: card.renew) {
                    card.hasLooked = true
                    wallet.seeActivity()
                }
                .accessibilityIdentifier("card-renew")
            } else if card.isWaiting {
                Button("Get a new price", action: card.renew)
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("card-renew")
            } else if card.send?.needsOtherCoin == true, picking == nil, !coins.isEmpty {
                Button("Pick another coin") { open(.coin) }
                    .buttonStyle(.primary)
                    .accessibilityIdentifier("card-other-coin")
            } else if let field {
                // White until all of it is there. An empty amount is a small thing to hit, and this is not.
                Button(title) { focus = field }
                    .buttonStyle(.inCard)
                    .accessibilityIdentifier("card-next")
            } else {
                // Only with all of it in sight: an open list hides the address, and whether this phone has sent there before has to be known to be said.
                ApproveBar(title: title, isReady: card.isReady && picking == nil && wallet.history != nil, subject: card.request, id: "card-approve", first: "Getting the final fee", going: "Sending") { approval in
                    focus = nil
                    return await card.approve(approval) { agent.noted($0, on: slot) }
                }
            }
        }
    }

    /// The next thing to type, where that is what is missing.
    private var field: CardField? {
        guard let send = card.send, picking == nil, focus == nil else { return nil }
        return send.entry.amount == 0 ? .amount : send.address.isEmpty && card.onlyTo == nil ? .address : nil
    }

    /// The next thing to do, from the top of the card, in the words of the send page.
    private var title: String {
        guard let send = card.send, let coin, picking != .coin else { return String(localized: "Pick a coin") }
        if picking == .network { return String(localized: "Pick a network") }
        if send.entry.amount == 0 { return String(localized: "Enter an amount") }
        if send.entry.amount > coin.balance { return String(localized: "Not enough \(coin.symbol)") }
        if case .belowMinimum = send.problem { return String(localized: "Too small to send") }
        if send.address.isEmpty { return String(localized: "Add an address") }
        if send.isWrongNetwork { return String(localized: "Can't send there") }
        if send.isUnknownAddress || !card.isAllowed || send.problem?.isAboutAddress == true { return String(localized: "Check the address") }
        if send.network == nil { return String(localized: "Pick a network") }
        return String(localized: "Send")
    }
}

/// Who gets it and over which network: what is there, and under it the first of the two that is not.
private struct SendTo: View {
    let card: SendCardModel
    let send: SendModel
    let coin: WalletCoin
    /// Nil while nobody has looked yet.
    let history: [WalletActivity]?
    let offers: [AddressOffer]
    let isPicking: Bool
    let change: () -> Void
    let pick: (WalletNetwork) -> Void
    let scan: (() -> Void)?
    let focus: FocusState<CardField?>.Binding

    /// Whole, and nobody is typing in it any more.
    private var isRead: Bool { !send.addressNetworks.isEmpty && focus.wrappedValue != .address }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if isRead {
                AddressLines(address: send.address, network: send.network, isPicking: isPicking, change: send.choices.count > 1 ? change : nil) {
                    withAnimation(Theme.spring) { send.address = "" }
                }
            } else {
                AddressHeader(network: card.draft.network)
                AddressEntry(send: send, offers: offers, scan: scan, focus: focus).transition(.cards)
            }
            if let problem = send.addressNote ?? (card.isAllowed || send.address.isEmpty ? nil : Self.onlyPaid) {
                CardNote(text: problem, tint: Theme.ink).padding(.vertical, 4).transition(.cards).accessibilityIdentifier("card-address-note")
            } else if scan == nil, send.address.isEmpty {
                CardNote(text: offers.isEmpty ? String(localized: "\(Self.onlyPaid) Nobody yet can get \(coin.symbol).") : Self.onlyPaid).padding(.vertical, 4).accessibilityIdentifier("card-address-note")
            } else if isRead, send.network == nil || isPicking {
                NetworkChoices(networks: send.choices, picked: send.network, used: Set((history ?? []).sends(to: send.address).compactMap(\.network)), pick: pick).padding(.top, 6).transition(.cards)
            } else if isRead, let history, history.sends(to: send.address).isEmpty {
                CardNote(text: String(localized: "First time sending here. Is the address right?"), tint: Theme.ink)
                    .padding(.top, 4)
                    .transition(.cards)
                    .accessibilityIdentifier("card-final")
            }
            if isRead, send.addressNote == nil, let note = send.memoNote {
                CardNote(text: note, tint: Theme.ink).padding(.top, 4).transition(.cards).accessibilityIdentifier("card-memo-note")
            }
        }
    }

    private static var onlyPaid: String { String(localized: "Your settings allow only people you've paid before.") }
}

/// "To", and the network on the other side of the line. It opens the list where there is another one to pick.
private struct AddressHeader: View {
    let network: WalletNetwork?
    var isPicking = false
    var change: (() -> Void)?

    var body: some View {
        HStack(spacing: 6) {
            Text("To").frame(maxWidth: .infinity, alignment: .leading)
            if let network {
                if let change {
                    Button(action: change) { name(network).frame(minHeight: 44).contentShape(.rect) }
                        .buttonStyle(PressStyle())
                        .padding(.vertical, -13)
                        .accessibilityHint("Picks another network")
                        .accessibilityIdentifier("card-network")
                } else {
                    name(network).accessibilityElement(children: .combine).accessibilityIdentifier("card-network")
                }
            }
        }
        .geist(Talk.caption)
        .foregroundStyle(Theme.dim)
    }

    private func name(_ network: WalletNetwork) -> some View {
        HStack(spacing: 6) {
            Text("on \(network.name)")
            NetworkIcon(network: network, size: 16)
            if change != nil { Chevron(isOpen: isPicking, size: 14) }
        }
    }
}

/// The whole address in groups of four. Scam addresses copy the ends, so no part of it stands out.
private struct AddressLines: View {
    let address: String
    let network: WalletNetwork?
    var isPicking = false
    var change: (() -> Void)?
    var clear: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            AddressHeader(network: network, isPicking: isPicking, change: change)
            HStack(alignment: .top, spacing: 8) {
                Text(AddressText.grouped(address))
                    .geistMono(Talk.caption)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel(address)
                    .accessibilityIdentifier("card-address")
                if let clear { CircleButton(title: "Clear the address", icon: .close, fill: Theme.top, size: 28, action: clear).accessibilityIdentifier("card-clear") }
            }
        }
    }
}
