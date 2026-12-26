import SwiftUI

struct SendView: View {
    let model: WalletModel
    @State private var send: SendModel?
    @State private var isPicking = false
    @State private var isScanning = false
    @FocusState private var focus: Field?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    enum Field {
        case address, amount
    }

    init(model: WalletModel, coin: WalletCoin.ID?) {
        self.model = model
        let first = coin.flatMap(model.coin) ?? model.held.first(where: \.isOffered) ?? model.listed.first(where: \.isOffered)
        _send = State(initialValue: first.map { SendModel(coin: $0, service: model.service) })
    }

    var body: some View {
        if let send {
            PageView(title: send.step == .review ? "Review" : "Send", back: back(send), leave: send.approving.callOff, hidesBar: send.tracked != nil, holdsStill: send.step == .review) {
                if let tracked = send.tracked {
                    OutcomePage(activity: tracked) { _ in send.coin }
                        .padding(.top, 150)
                        .transition(.trade)
                } else if send.step == .review, let quote = send.quote {
                    SendReview(quote: quote, coin: send.coin)
                        .transition(.trade)
                } else {
                    form(send)
                        .transition(.trade)
                }
            } footer: {
                footer(send)
            }
            // A swipe could close the page halfway through an approval. Back calls it off.
            .interactiveDismissDisabled(send.approving.isUnderWay)
            .onDisappear(perform: send.approving.callOff)
            .onChange(of: model.history, initial: true) { (send.paidHere, send.paid) = (Toolbox.paid(model.history ?? []), Toolbox.receivers(model.history ?? [])) }
            // Nobody is asked for their face over a send they walked away from.
            .onChange(of: scenePhase) { if scenePhase == .background { send.approving.callOff() } }
            .task(id: send.tracked?.id) {
                guard let sent = send.tracked else { return }
                await model.follow(sent) { send.track($0) }
            }
            .sensoryFeedback(trigger: send.tracked?.status) { _, status in status == .done ? .success : nil }
            .sheet(isPresented: $isScanning) {
                ScanView { found in
                    isScanning = false
                    send.address = found
                    send.readAddress()
                }
                .presentationBackground(Theme.ground)
            }
        }
    }

    @ViewBuilder private func form(_ send: SendModel) -> some View {
        VStack(spacing: Theme.gap) {
            AddressCard(send: send, focus: $focus, scan: { isScanning = true })
            PickCard(label: "Coin", value: send.coin.symbol, isOpen: isPicking, id: "choice-chosen") {
                focus = nil
                withAnimation(Theme.spring) { isPicking.toggle() }
            } symbol: {
                CoinIcon(coin: send.coin, size: 24)
            }
            if isPicking {
                CoinOptions(coins: sendable(send)) { coin in
                    isPicking = false
                    send.pick(coin)
                }
                .transition(.trade)
            } else {
                AmountToSend(send: send, focus: $focus)
                    .transition(.trade)
                if let trouble = trouble(send) {
                    Text(trouble)
                        .geist(15, .medium)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 4)
                        .padding(.top, 8)
                        // Clear of the edge that fades over the button.
                        .padding(.bottom, 20)
                        .transition(.cards)
                        .accessibilityIdentifier("send-trouble")
                        .comesIntoSight("send-trouble", trouble)
                }
            }
        }
        .sensoryFeedback(.selection, trigger: send.coin.id)
    }

    /// What another amount or address doesn't get past. A network that is closed is said before anybody types an amount, and not only once a price fails to come.
    private func trouble(_ send: SendModel) -> String? {
        let outage = model.outages.stoppingSends(over: send.network)
        if let problem = send.problem, !problem.isAboutAmount, !problem.isAboutAddress { return problem.explained(by: outage).reason(paying: send.entry.amount, of: send.coin) }
        return outage?.problem.reason
    }

    private func back(_ send: SendModel) -> (() -> Void)? {
        send.step == .review && send.tracked == nil ? { send.edit() } : nil
    }

    private func footer(_ send: SendModel) -> some View { buttons(send).transition(.trade) }

    @ViewBuilder private func buttons(_ send: SendModel) -> some View {
        if let status = send.tracked?.status {
            if status.isBack {
                Button("Try again", action: send.again)
                    .buttonStyle(.primary)
            }
            Button("Back to wallet") { dismiss() }
                .buttonStyle(status.isBack ? .bare : status.isOver ? .primary : .secondary)
                .accessibilityIdentifier("send-done")
        } else if send.step == .review {
            if let problem = send.problem {
                VStack(alignment: .leading, spacing: 10) {
                    Text(problem.sentence(paying: send.entry.amount, of: send.coin))
                        .geist(15, .medium)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("send-trouble")
                    if send.needsMore {
                        receive(send.coin)
                    } else {
                        WayOnButton(problem: problem, edit: send.edit, again: { Task { await send.review() } }, seeActivity: model.seeActivity)
                            .accessibilityIdentifier("send-retry")
                    }
                }
            } else {
                ApproveBar(title: String(localized: "Send"), isReady: !send.isQuoting, first: "Getting the final fee", going: "Sending") { await send.submit($0) }
            }
        } else if send.coin.balance == 0 || send.needsMore {
            // Looking around is fine. What gets them further is some of the coin.
            receive(send.coin)
        } else if send.needsOtherCoin, !sendable(send).isEmpty {
            Button("Pick another coin") {
                focus = nil
                withAnimation(Theme.spring) { isPicking = true }
            }
            .buttonStyle(.primary)
            .disabled(isPicking)
            .accessibilityIdentifier("other-coin")
        } else {
            Button {
                focus = nil
                Task { await send.review() }
            } label: {
                let next = nextStep(send)
                WorkingLabel(isWorking: send.isQuoting, text: Text(next)).id(next).transition(.trade)
            }
            .buttonStyle(.primary)
            .disabled(!isReady(send) || send.isQuoting)
            .accessibilityIdentifier("review")
        }
    }

    private func receive(_ coin: WalletCoin) -> some View {
        Button { model.sheet = .receive(coin.id) } label: { ButtonLabel(title: "Receive \(coin.symbol)", icon: .receive) }
            .buttonStyle(.primary)
            .accessibilityIdentifier("receive-first")
    }

    /// What is held and fits the address. With nothing like that, what would fit.
    private func sendable(_ send: SendModel) -> [WalletCoin] {
        func fitting(_ coins: [WalletCoin]) -> [WalletCoin] {
            coins.filter { coin in
                coin.isOffered && coin.id != send.coin.id
                    && (send.addressNetworks.isEmpty || coin.networks.contains(where: send.addressNetworks.contains))
            }
        }
        let held = fitting(model.held)
        return held.isEmpty ? fitting(model.notHeld) : held
    }

    private func isReady(_ send: SendModel) -> Bool {
        let isStuck = send.problem?.wayOn.needsEdit ?? false
        return send.network != nil && send.entry.amount > 0 && send.entry.amount <= send.coin.balance && !isStuck
    }

    private func nextStep(_ send: SendModel) -> String {
        if send.address.isEmpty { return String(localized: "Add an address") }
        if send.isWrongNetwork { return String(localized: "Can't send there") }
        if send.isUnknownAddress || send.problem?.isAboutAddress == true { return String(localized: "Check the address") }
        if send.network == nil { return String(localized: "Pick a network") }
        if send.entry.amount == 0 { return String(localized: "Enter an amount") }
        if send.entry.amount > send.coin.balance { return String(localized: "Not enough \(send.coin.symbol)") }
        if case .belowMinimum = send.problem { return String(localized: "Too small to send") }
        if let way = send.problem?.wayOn, way.needsEdit { return way.title }
        return String(localized: "Review")
    }
}

private struct AddressCard: View {
    @Bindable var send: SendModel
    @FocusState.Binding var focus: SendView.Field?
    let scan: () -> Void

    /// A whole address is shown in groups of four, the way Review shows it. Tap it to change it.
    private var isRead: Bool { !send.addressNetworks.isEmpty && focus != .address }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text("To")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                Spacer()
                if send.address.isEmpty {
                    PasteButton(payloadType: String.self) { found in
                        guard let text = found.first else { return }
                        Task { @MainActor in send.address = text }
                    }
                    .labelStyle(.titleAndIcon)
                    .buttonBorderShape(.capsule)
                    .controlSize(.small)
                    .tint(Theme.ink)
                    CircleButton(title: "Scan a code", icon: .scan, fill: Theme.top, size: 34, action: scan)
                        .accessibilityIdentifier("scan")
                } else {
                    CircleButton(title: "Clear the address", icon: .close, fill: Theme.top, size: 34) { send.address = "" }
                }
            }
            .frame(minHeight: 34)
            if isRead {
                Button { focus = .address } label: {
                    AddressView(address: send.address)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 1))
                .accessibilityHint("Changes the address")
                .accessibilityIdentifier("address")
            } else {
                TextField("Address", text: $send.address, prompt: Text("Paste, scan or type an address").font(.custom("Geist-Regular", size: 17, relativeTo: .body)).foregroundStyle(Theme.dim), axis: .vertical)
                    .geistMono(15)
                    .lineLimit(1...3)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.asciiCapable)
                    .submitLabel(.done)
                    .focused($focus, equals: .address)
                    .frame(minHeight: 28)
                    .accessibilityLabel("Address to send to")
                    .accessibilityIdentifier("address")
            }
            if let problem = send.addressNote {
                Text(problem)
                    .geist(15, .medium)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                    .transition(.cards)
                    .accessibilityIdentifier("address-note")
            } else if let network = send.network, send.choices.count == 1 {
                HStack(spacing: 6) {
                    NetworkIcon(network: network, size: 20)
                    Text("\(network.name) network found")
                        .geist(15)
                }
                .foregroundStyle(Theme.up)
                .padding(.top, 2)
                .transition(.cards)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("network-chosen")
            }
            if send.addressNote == nil, let note = send.memoNote {
                Text(note)
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                    .transition(.cards)
                    .accessibilityIdentifier("memo-note")
            }
        }
        .padding(Theme.inset)
        .card()
        .onChange(of: send.address) { old, new in
            let isPasted = new.count > old.count + 8
            let isFinished = new.contains(where: \.isNewline)
            withAnimation(Theme.spring) { send.readAddress() }
            if isFinished || (isPasted && !send.isUnknownAddress) { focus = nil }
        }
        if send.choices.count > 1 {
            if let network = send.network {
                PickCard(label: "Network", value: network.name, id: "network-chosen") {
                    withAnimation(Theme.spring) { send.pick(nil as WalletNetwork?) }
                } symbol: { NetworkIcon(network: network) }
                .transition(.cards)
            } else {
                NetworkOptions(networks: send.choices, prompt: "Which network do they use?", hint: "Ask them. If you're not sure, don't guess.") { send.pick($0 as WalletNetwork?) }
                    .transition(.cards)
            }
        }
    }
}

private struct AmountToSend: View {
    let send: SendModel
    @FocusState.Binding var focus: SendView.Field?
    @Environment(\.reveal) private var reveal

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) {
                Text("Amount")
                Spacer(minLength: 0)
                Text("You have \(send.coin.exactAmount(send.coin.balance))")
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .geist(15)
            .foregroundStyle(Theme.dim)
            HStack(spacing: 12) {
                AmountInput(entry: send.entry, label: "Amount of \(send.coin.name) to send", isWrong: isProblem)
                    .focused($focus, equals: .amount)
                Button("Max") { withAnimation(Theme.spring) { send.entry.take(percent: 100, of: send.coin.balance) } }
                    .buttonStyle(FlatButtonStyle(fill: Theme.top, held: Theme.pressed, height: 40, radius: Theme.innerRadius, size: 15, weight: .medium))
                    .frame(width: 64)
                    .disabled(send.coin.balance == 0)
                    .accessibilityIdentifier("max")
            }
            .dynamicTypeSize(...Theme.largestAmount)
            Text(note)
                .geist(15, isProblem ? .medium : .regular)
                .foregroundStyle(isProblem ? Theme.down : Theme.dim)
                .fixedSize(horizontal: false, vertical: true)
                .contentTransition(.opacity)
                .accessibilityIdentifier("amount-note")
        }
        .padding(Theme.inset)
        .card()
        .onTapGesture { focus = .amount }
        .onChange(of: send.entry.amount) { send.clearProblem() }
        .animation(Theme.spring, value: send.entry.unread)
        .id("amount-card")
        // The phone only brings the field over the keyboard. What it is worth stands under it.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in show() }
        .onChange(of: focus) { show() }
        .onChange(of: note) { show() }
    }

    private func show() {
        if focus == .amount { withAnimation(Theme.spring) { reveal("amount-card") } }
    }

    private var isProblem: Bool { send.coin.balance > 0 && (send.entry.unread != nil || send.problem?.isAboutAmount == true || send.entry.amount > send.coin.balance) }

    private var note: String {
        if send.coin.balance == 0 { return String(localized: "You have no \(send.coin.symbol) yet") }
        if let unread = send.entry.unread { return unread.note }
        if send.entry.amount > send.coin.balance { return String(localized: "More than you have") }
        return switch send.problem {
        case .belowMinimum(let least?): String(localized: "Smallest is \(send.coin.amount(least))")
        case .belowMinimum(nil): String(localized: "Too small to send")
        case .notEnough: String(localized: "More than you have")
        default: send.coin.price.map { ($0 * send.entry.amount).formatted(.dollars) } ?? String(localized: "No price right now")
        }
    }
}

private struct SendReview: View {
    let quote: WalletSendQuote
    let coin: WalletCoin

    var body: some View {
        VStack(spacing: Theme.gap) {
            VStack(spacing: 4) {
                CoinIcon(coin: coin, size: 56)
                    .padding(.bottom, 8)
                Text(coin.exactAmount(quote.request.amount))
                    .geist(40, .medium, isTabular: true)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .accessibilityIdentifier("review-amount")
                if let price = coin.price {
                    Text((price * quote.request.amount).formatted(.dollars))
                        .geist(17)
                        .foregroundStyle(Theme.dim)
                }
            }
            .padding(.top, 8)
            .padding(.bottom, 16)
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("To")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                    AddressView(address: quote.request.address)
                        .accessibilityIdentifier("review-address")
                }
                .padding(.horizontal, Theme.inset)
                VStack(spacing: 0) {
                    DetailLine("Network") {
                        HStack(spacing: 6) {
                            NetworkIcon(network: quote.request.network, size: 18)
                            Text(quote.request.network.name)
                        }
                    }
                    DetailLine("They get") { Text(coin.amount(quote.arrives)).accessibilityIdentifier("arrives") }
                    if coin.amount(quote.minimum) != coin.amount(quote.arrives) {
                        DetailLine("They get at least") { Text(coin.amount(quote.minimum)).accessibilityIdentifier("send-minimum") }
                    }
                    DetailLine("Fee") { Text(coin.amount(quote.fee)) }
                }
            }
            .padding(.top, Theme.inset)
            .padding(.bottom, 10)
            .card()
            HStack(alignment: .top, spacing: 12) {
                Icon(.info, size: 20)
                Text(quote.payments > 1
                    ? "It goes as \(quote.payments) payments. Check the address once more, a send can't be undone."
                    : "Check the address once more, a send can't be undone.")
                    .accessibilityIdentifier("send-final")
                    .geist(15)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .foregroundStyle(Theme.dim)
            .padding(.horizontal, 4)
            .padding(.top, 8)
        }
    }
}

/// The whole address in groups of four. Scam addresses copy the ends, so no part of it stands out.
struct AddressView: View {
    let address: String

    var body: some View {
        Text(AddressText.grouped(address))
            .geistMono(15)
            .lineSpacing(5)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityLabel(address)
    }
}
