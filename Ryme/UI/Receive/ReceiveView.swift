import SwiftUI

struct ReceiveView: View {
    private enum Load: Equatable {
        case idle, loading, ready(WalletDeposit), failed(WalletProblem)
    }

    private struct Ask: Equatable {
        var coin: WalletCoin.ID?
        var network: WalletNetwork?
        var attempt = 0
    }

    let model: WalletModel
    @State private var coin: WalletCoin?
    @State private var network: WalletNetwork?
    @State private var load = Load.idle
    @State private var attempt = 0
    @Environment(\.dismiss) private var dismiss
    /// What came to the one-time address since it was shown.
    @State private var arrival: WalletActivity?
    @State private var changes: Change?
    @State private var copies = 0
    @State private var isCopied = false
    @State private var opensEarly: Bool
    @AppStorage(Backup.key) private var isWritten = false
    @Environment(\.dynamicTypeSize) private var typeSize

    private enum Change { case coin, network }

    /// An address only ever shows under its own coin and network. Without this the old one stands under the new name for
    /// the moment until the next one is asked for.
    private var shown: Load {
        guard case .ready(let deposit) = load, !deposit.isFor(coin?.id, network) else { return load }
        return .loading
    }

    init(model: WalletModel, coin: WalletCoin.ID?) {
        self.model = model
        let chosen = coin.flatMap(model.coin)
        _coin = State(initialValue: chosen)
        _opensEarly = State(initialValue: model.snapshot == nil)
        _network = State(initialValue: chosen.flatMap(Self.onlyNetwork))
    }

    var body: some View {
        PageView(title: "Receive", holdsStill: true) {
            if let coin {
                // Side by side, large letters leave "U..." of a name.
                let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: Theme.gap)) : AnyLayout(HStackLayout(spacing: Theme.gap))
                row {
                    PickCard(label: "Coin", value: coin.symbol, isOpen: changes == .coin, id: "choice-chosen", action: { change(.coin) }) {
                        CoinIcon(coin: coin, size: 24)
                    }
                    if let network {
                        PickCard(
                            label: "Network", value: network.name, isOpen: changes == .network, canChange: coin.networks.count > 1,
                            id: "network-chosen", action: { change(.network) }
                        ) { NetworkIcon(network: network) }
                            .transition(.opacity)
                    }
                }
                .transition(.trade)
            }
            if coin == nil || changes == .coin {
                CoinOptions(
                    coins: coins.filter { $0.isOffered && $0.id != coin?.id },
                    prompt: coin == nil ? "What are you receiving?" : nil, showsBalance: false, pick: pick
                )
                .transition(.trade)
            } else if let coin, network == nil || changes == .network {
                NetworkOptions(
                    networks: coin.networks, prompt: "Which network is it coming from?", hint: "Your exchange shows it when you withdraw. Pick the same one.", label: \.longName,
                    isPaused: { model.outages.stoppingDeposits(of: coin, over: $0) != nil }
                ) { picked in
                    changes = nil
                    network = picked
                }
                .transition(.trade)
            } else if let coin, let network {
                deposit(coin, network).transition(.trade)
            }
        } footer: {
            if case .ready(let deposit) = shown, network != nil, changes == nil {
                if arrival == nil || arrival?.status.isShort == true {
                    VStack(spacing: 4) {
                        if !typeSize.isAccessibilitySize { watching(deposit) }
                        DepositActions(deposit: deposit, isPaused: coin.map { model.outages.stoppingDeposits(of: $0, over: deposit.network) != nil } ?? false, shared: coin.map { DepositWords(deposit: deposit, coin: $0, arrival: arrival).shared } ?? deposit.address, isCopied: isCopied) { copy(deposit.address) }
                    }
                    .transition(.trade)
                } else {
                    let isOver = arrival?.status.isOver == true
                    Button("Back to wallet") { dismiss() }
                        .buttonStyle(isOver ? .primary : .secondary)
                        .accessibilityIdentifier("receive-done")
                        .transition(.trade)
                    if isOver {
                        // That one took its deposit. The next deposit needs a new one.
                        Button("Get a new address") { attempt += 1 }
                            .buttonStyle(.bare)
                            .accessibilityIdentifier("new-address")
                            .transition(.trade)
                    }
                }
            }
        }
        .task(id: Ask(coin: coin?.id, network: network, attempt: attempt)) { await ask() }
        .sensoryFeedback(trigger: arrival?.status) { _, status in status == .done ? .success : nil }
        .sensoryFeedback(.success, trigger: copies)
        .task(id: copies) {
            guard copies > 0, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            withAnimation(Theme.fade) { isCopied = false }
        }
    }

    /// Before the first read the app's own list, so the page is never blank. The one it opened with stays, or a row would move under a finger.
    private var coins: [WalletCoin] { opensEarly ? model.service.receivable : model.held + model.notHeld }

    private func watching(_ deposit: WalletDeposit) -> some View {
        WatchLine(coin: deposit.coin, symbol: coin?.symbol ?? "", network: deposit.network)
    }

    @ViewBuilder private func deposit(_ coin: WalletCoin, _ network: WalletNetwork) -> some View {
        switch shown {
        case .ready(let deposit):
            if case .permanent(let waiting) = deposit.life {
                BringInCard(deposit: deposit, waiting: waiting, coin: coin, model: model) { attempt += 1 }
            }
            if let arrival, !arrival.status.isShort {
                let asksForBackup = arrival.status == .done && !isWritten
                OutcomePage(activity: arrival, showsSteps: !asksForBackup) { _ in coin }
                    .transition(.trade)
                if asksForBackup { BackupCard(model: model).transition(.trade) }
            } else {
                DepositCard(words: DepositWords(deposit: deposit, coin: coin, arrival: arrival), isPaused: model.outages.stoppingDeposits(of: coin, over: network) != nil, isCopied: isCopied) { copy(deposit.address) }
                    .transition(.trade)
                // Under the button it would leave no room for the address in large letters.
                if typeSize.isAccessibilitySize { watching(deposit) }
            }
        case .failed(let problem):
            failed(problem.reasonForNoAddress(coin, network, model.outages)).transition(.trade)
        case .idle, .loading:
            waiting.transition(.trade)
        }
    }

    private func copy(_ address: String) {
        UIPasteboard.general.string = address
        copies += 1
        withAnimation(Theme.spring) { isCopied = true }
        AccessibilityNotification.Announcement(String(localized: "Address copied")).post()
    }

    private func change(_ next: Change) {
        withAnimation(Theme.spring) { changes = changes == next ? nil : next }
    }

    private var waiting: some View {
        VStack(spacing: 14) {
            Mark(size: 48, isWorking: true)
            Text("Getting an address")
                .geist(17)
        }
        .foregroundStyle(Theme.dim)
        .frame(maxWidth: .infinity, minHeight: 340)
        .card()
        .accessibilityElement(children: .combine)
    }

    private func failed(_ reason: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("No address yet, so nothing can be sent here. \(reason)")
                .geist(17)
                .fixedSize(horizontal: false, vertical: true)
            Button("Try again") { attempt += 1 }
                .buttonStyle(.inCard)
        }
        .padding(Theme.inset)
        .card()
    }

    private static func onlyNetwork(of coin: WalletCoin) -> WalletNetwork? {
        coin.networks.count == 1 ? coin.networks.first : nil
    }

    private func pick(_ next: WalletCoin) {
        changes = nil
        coin = model.coin(next.id) ?? next
        network = Self.onlyNetwork(of: next)
    }

    private func ask() async {
        guard let coin, let network else {
            load = .idle
            return
        }
        if case .ready(let deposit) = load, deposit.isFor(coin.id, network), arrival == nil {} else { load = .loading }
        arrival = nil
        do throws(WalletProblem) {
            let deposit = try await model.service.deposit(coin: coin.id, network: network)
            if Task.isCancelled { return }
            withAnimation(Theme.spring) { load = .ready(deposit) }
            await watch(deposit)
        } catch {
            if Task.isCancelled { return }
            withAnimation(Theme.spring) { load = .failed(error) }
        }
    }

    /// Keeps the sheet honest while it is open: a one-time address stops being offered once money came to it, and NEAR
    /// that lands on the wallet's own address shows up.
    private func watch(_ deposit: WalletDeposit) async {
        guard case .permanent = deposit.life else {
            for await next in model.service.arrivals(at: deposit) {
                withAnimation(Theme.spring) { arrival = next }
                await model.see(next)
                if next.status == .done { await model.refresh() }
            }
            return
        }
        while (try? await Task.sleep(for: .seconds(4))) != nil {
            guard let fresh = try? await model.service.deposit(coin: deposit.coin, network: deposit.network), !Task.isCancelled else { continue }
            withAnimation(Theme.fade) { load = .ready(fresh) }
        }
    }
}

private struct DepositCard: View {
    let words: DepositWords
    let isPaused: Bool
    let isCopied: Bool
    let copy: () -> Void

    private var deposit: WalletDeposit { words.deposit }
    private var coin: WalletCoin { words.coin }

    var body: some View {
        VStack(spacing: 18) {
            VStack(spacing: 18) {
                if words.came == nil, let line = words.staysIn {
                    Text(line)
                        .geist(15, .medium)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, -10)
                        .accessibilityIdentifier("deposit-stays")
                }
                // All first, so nobody on a small phone or with large letters copies the address without having seen them.
                if isPaused {
                    Text(deposit.network.pausedNote)
                        .geist(15, .medium)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .transition(.trade)
                        .accessibilityIdentifier("deposit-paused")
                }
                Text(rules)
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("deposit-rules")
                if let memo = deposit.memo { MemoLine(memo: memo) }
                Button(action: copy) {
                    VStack(spacing: 14) {
                        QRCode(text: deposit.address)
                            .frame(maxWidth: 204)
                            .opacity(isCopied ? 0.18 : 1)
                            .overlay {
                                if isCopied {
                                    Icon(.check, size: 30)
                                        .frame(width: 68, height: 68)
                                        .background(Theme.accent, in: .circle)
                                        .transition(.sign)
                                }
                            }
                        AddressView(address: deposit.address)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 24)
                            .accessibilityIdentifier("deposit-address")
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.97))
                .accessibilityHint("Copies it")
                .accessibilityIdentifier("copy-card")
            }
            .padding(.top, 20)
            .padding(.bottom, 16)
            .padding(.horizontal, Theme.inset)
            .frame(maxWidth: .infinity)
            .card()
            if let least = words.least {
                VStack(spacing: 0) {
                    Group {
                        DetailLine(words.came == nil ? "Send at least" : "Still to send") {
                            Text("\(coin.exactAmount(least))\(worth(least))").accessibilityIdentifier("deposit-minimum")
                        }
                    }
                }
                .padding(.vertical, 10)
                .card()
                .padding(.top, -10)
            }
            HStack(spacing: 8) {
                if case .once = deposit.life { Icon(.clock, size: 18) }
                Text(headline)
                    .geist(17, .medium)
                    .accessibilityIdentifier("deposit-life")
            }
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 4)
        }
    }

    private var headline: String {
        switch deposit.life {
        case .once where words.came != nil: String(localized: "\(coin.exactAmount(words.came ?? 0)) came, which is too little")
        case .once(let end): String(localized: "Works once, until \(end.dayAndTime)")
        case .permanent: String(localized: "Your own address. It never changes")
        }
    }

    private var rules: String {
        if case .once(let end) = deposit.life, words.came != nil, let missing = words.least {
            return String(localized: "Send \(coin.exactAmount(missing)) more here before \(end.dayAndTime). If you don't, what came goes to your balance.")
        }
        return words.rule
    }

    private func worth(_ amount: Decimal) -> String {
        coin.price.map { " (\(($0 * amount).rounded(2, .up).formatted(.dollars)))" } ?? ""
    }
}

/// Once there is money in it, and never before: the one thing that brings it back. Not on Home.
private struct BackupCard: View {
    let model: WalletModel

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Money is in this wallet now, and only your seed phrase can bring it back if this phone is lost. Write it down.")
                .geist(17)
                .fixedSize(horizontal: false, vertical: true)
            Button("Show seed phrase") {
                model.settingsOpensAt = .backup
                model.sheet = .settings
            }
            .buttonStyle(.inCard)
            .accessibilityIdentifier("receive-backup")
        }
        .padding(Theme.inset)
        .card()
        .padding(.top, Theme.inset)
    }
}

/// Says that somebody is looking, and what to expect, so a quiet screen is not a scary one.
private struct WatchLine: View {
    let coin: WalletCoin.ID
    let symbol: String
    let network: WalletNetwork

    /// Blocks on these come minutes apart.
    private var isSlow: Bool { ["btc", "bch", "ltc", "zec", "doge"].contains(coin.lowercased()) }

    var body: some View {
        HStack(spacing: 12) {
            Mark(size: 28, isWorking: true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Watching for your \(symbol)")
                    .geist(15, .medium)
                Text(isSlow
                    ? "\(network.name) can take half an hour. You can leave."
                    : "You can leave. Home tells you too.")
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 4)
        .padding(.bottom, 10)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("watching")
    }
}

/// Half of the address on Stellar. The QR code only holds the other half, so it has its own warning and its own copy.
struct MemoLine: View {
    let memo: String
    @State private var isCopied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Memo")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                    Text(memo)
                        .geist(20, .medium)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("deposit-memo")
                }
                Spacer(minLength: 0)
                Button(action: copy) {
                    Icon(isCopied ? .check : .copy, size: 20)
                        .frame(width: 44, height: 44)
                        .background(Theme.panel, in: .circle)
                        .contentTransition(.opacity)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel(isCopied ? "Copied the memo" : "Copy the memo")
                .accessibilityIdentifier("copy-memo")
            }
            Text("Send to the address below and put this memo in too. Without it the money is lost, and the QR code does not hold it.")
                .geist(15, .medium)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("memo-warning")
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.top, in: .rect(cornerRadius: Theme.innerRadius))
        .sensoryFeedback(.success, trigger: isCopied) { _, now in now }
    }

    private func copy() {
        UIPasteboard.general.string = memo
        withAnimation(Theme.fade) { isCopied = true }
        Task {
            try? await Task.sleep(for: .seconds(2))
            withAnimation(Theme.fade) { isCopied = false }
        }
    }
}

private struct DepositActions: View {
    let deposit: WalletDeposit
    /// Then no button asks for what the words over the address warn of.
    let isPaused: Bool
    let shared: String
    let isCopied: Bool
    let copy: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Button(action: copy) {
                ButtonLabel(title: isCopied ? "Copied" : deposit.memo == nil ? "Copy" : "Copy address", icon: isCopied ? .check : .copy)
                    .id(isCopied)
                    .transition(.trade)
            }
            .buttonStyle(isPaused ? .secondary : .primary)
            .accessibilityIdentifier("copy")
            ShareLink(item: shared) { ButtonLabel(title: "Share", icon: .share) }
                .buttonStyle(.secondary)
        }
        .dynamicTypeSize(...Theme.largestAmount)
    }
}

/// NEAR lands at the wallet's own address first. One approval moves it into the balance.
private struct BringInCard: View {
    let deposit: WalletDeposit
    let waiting: Decimal
    let coin: WalletCoin
    let model: WalletModel
    let settled: () -> Void
    @State private var tracked: WalletActivity?
    @State private var approving = Approving()
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let tracked, !tracked.status.isOver {
                HStack(spacing: 12) {
                    Spinner()
                    Text("Checking. Your \(coin.symbol) is on its way in.")
                        .geist(17, .medium)
                }
            } else if waiting > 0, tracked?.status != .done {
                VStack(alignment: .leading, spacing: 4) {
                    Text("\(coin.amount(waiting)) arrived")
                        .geist(20, .semibold)
                        .accessibilityIdentifier("waiting")
                    Text(tracked == nil ? "Bring it in to see it in your balance and use it." : "It is still at your own address, and safe. Try again.")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ApproveBar(
                    title: String(localized: "Bring in \(coin.amount(waiting))"), safe: "It is still at your own address, and safe.",
                    first: "Getting ready", approve: bringIn
                )
            } else {
                Text(tracked?.status == .done ? "It is in your balance." : "When \(coin.symbol) arrives here, \(Biometrics.name) brings it into your balance.")
                    .geist(17)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("bring-note")
            }
        }
        .padding(Theme.inset)
        .card()
        .task(id: tracked?.id) {
            guard let sent = tracked else { return }
            await model.follow(sent) { update in withAnimation(Theme.spring) { tracked = update } }
            settled()
        }
        .onDisappear(perform: approving.callOff)
        .onChange(of: scenePhase) { if scenePhase == .background { approving.callOff() } }
    }

    private func bringIn(_ approval: WalletApproval) async -> WalletProblem? {
        switch await approving.run({ () async throws(WalletProblem) in try await model.service.bringIn(deposit, approval: approval) }) {
        case nil: return nil
        case .success(let sent):
            withAnimation(Theme.spring) { tracked = sent }
            return nil
        case .failure(let error): return error
        }
    }
}

private extension WalletActivity.Status {
    var isShort: Bool { if case .short = self { true } else { false } }
}
