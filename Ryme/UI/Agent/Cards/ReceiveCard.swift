import SwiftUI

/// An address to pay to, and whoever watches it. It keeps the address while the page comes and goes, so a chat that is
/// opened again never shows another one than the one that was shared.
@MainActor
@Observable
final class ReceiveCardModel {
    /// `resting` is one from an earlier day: the address it had is gone, and a new one only comes when it is asked for.
    enum Load: Equatable { case resting, waiting, ready(WalletDeposit), failed(WalletProblem) }

    let coin: WalletCoin.ID
    private(set) var network: WalletNetwork?
    private(set) var load = Load.waiting
    private(set) var arrival: WalletActivity?
    private(set) var attempt = 0

    init(coin: WalletCoin.ID, network: WalletNetwork?) {
        self.coin = coin
        self.network = network
    }

    struct Ask: Equatable {
        let network: WalletNetwork?
        let attempt: Int
        let isLoaded: Bool
    }

    func ask(isLoaded: Bool) -> Ask { Ask(network: network, attempt: attempt, isLoaded: isLoaded) }

    func pick(_ next: WalletNetwork) {
        withAnimation(Theme.spring) {
            if network != next { (load, arrival) = (.waiting, nil) }
            network = next
        }
    }

    func rest() { load = .resting }

    func renew() {
        withAnimation(Theme.fade) { (load, arrival) = (.waiting, nil) }
        attempt += 1
    }

    /// The address under its own coin and network only.
    var deposit: WalletDeposit? { if case .ready(let deposit) = load, deposit.isFor(coin, network) { deposit } else { nil } }

    func run(_ wallet: WalletModel) async {
        guard load != .resting, let found = wallet.coin(coin) else { return }
        if network == nil, found.networks.count == 1 { network = found.networks.first }
        guard let network, found.networks.contains(network) else { return self.network = nil }
        if deposit == nil {
            load = .waiting
            do throws(WalletProblem) {
                let fresh = try await wallet.service.deposit(coin: coin, network: network)
                if Task.isCancelled { return }
                withAnimation(Theme.fade) { load = .ready(fresh) }
            } catch {
                if Task.isCancelled { return }
                withAnimation(Theme.fade) { load = .failed(error) }
            }
        }
        guard let deposit, case .once(let end) = deposit.life, end > .now, arrival?.status.isOver != true else { return }
        for await next in wallet.service.arrivals(at: deposit) {
            withAnimation(Theme.spring) { arrival = next }
            await wallet.see(next)
            if next.status == .done { await wallet.refresh() }
        }
    }
}

/// QR, address, copy and share. It says when something was found, and when it is there.
struct ReceiveCard: View {
    let card: ReceiveCardModel
    let wallet: WalletModel
    let isLast: Bool
    @State private var isPicking = false
    @State private var showsMore = false
    @State private var copies = 0
    @State private var isCopied = false

    var body: some View {
        Group {
            if let coin = wallet.lookUp(card.coin) {
                if let arrival = card.arrival, !arrival.status.isShort {
                    VStack(spacing: 8) {
                        MoveProgress(move: arrival, wallet: wallet, again: nil)
                        if arrival.status.isOver, isLast { renew }
                    }
                } else {
                    form(coin)
                }
            } else if !wallet.hasSnapshot {
                CardBox { CoinBones() }
            } else {
                CardBox { CardNote(text: String(localized: "This wallet can't receive that coin."), tint: Theme.ink) }
            }
        }
        .task(id: card.ask(isLoaded: wallet.hasSnapshot)) { await card.run(wallet) }
        .task(id: copies) {
            guard copies > 0, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            withAnimation(Theme.fade) { isCopied = false }
        }
        .sensoryFeedback(.success, trigger: copies)
        .sensoryFeedback(trigger: card.arrival?.status) { _, status in status == .done ? .success : nil }
    }

    private func form(_ coin: WalletCoin) -> some View {
        CardBox(spacing: 8) {
            HStack(spacing: 10) {
                CoinIcon(coin: coin, size: Talk.logo)
                Text("Receive \(coin.symbol)").geist(Talk.text, .medium)
                Spacer(minLength: 0)
                if let network = card.network, card.load != .resting { networkButton(network, canChange: coin.networks.count > 1) }
            }
            if card.load == .resting {
                CardNote(text: String(localized: "The address from before may no longer work."), tint: Theme.ink)
                renew
            } else if card.network == nil || isPicking {
                VStack(alignment: .leading, spacing: 0) {
                    CardNote(text: String(localized: "Which network is it coming from?"), tint: Theme.ink)
                    CardNote(text: String(localized: "Your exchange shows it when you withdraw. Pick the same one.")).padding(.top, 2)
                    ForEach(coin.networks) { network in
                        Button {
                            isPicking = false
                            card.pick(network)
                        } label: {
                            HStack(spacing: 10) {
                                NetworkIcon(network: network, size: 24)
                                Text(network.longName).geist(Talk.text)
                                Spacer(minLength: 0)
                                if wallet.outages.stoppingDeposits(of: coin, over: network) != nil { Text("Paused").geist(Talk.small).foregroundStyle(Theme.dim) }
                                if network == card.network { Icon(.check, size: 16) }
                            }
                            .frame(minHeight: 44)
                            .contentShape(.rect)
                        }
                        .buttonStyle(PressStyle(scale: 0.98))
                        .accessibilityIdentifier("card-network-\(network.id)")
                    }
                }
                .transition(.cards)
            } else if case .failed(let problem) = card.load, let network = card.network {
                CardNote(text: String(localized: "No address yet, so nothing can be sent here. \(problem.reasonForNoAddress(coin, network, wallet.outages))"), tint: Theme.ink).accessibilityIdentifier("card-trouble")
                Button("Try again", action: card.renew).buttonStyle(.inCard).accessibilityIdentifier("card-renew")
            } else if let deposit = card.deposit {
                if isOver(deposit) { expired } else { address(deposit, coin).transition(.opacity) }
            } else {
                VStack(spacing: 12) {
                    Mark(size: 36, isWorking: true)
                    Text("Getting an address").geist(Talk.small).foregroundStyle(Theme.dim)
                }
                .frame(maxWidth: .infinity, minHeight: 250)
                .accessibilityElement(children: .combine)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("receive-card")
    }

    private func networkButton(_ network: WalletNetwork, canChange: Bool) -> some View {
        Button { withAnimation(Theme.spring) { isPicking.toggle() } } label: {
            HStack(spacing: 6) {
                NetworkIcon(network: network, size: 18)
                Text(network.name).geist(Talk.small, .medium)
                if canChange { Icon(.chevron, size: 14).foregroundStyle(Theme.dim).rotationEffect(.degrees(isPicking ? 180 : 0)) }
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 32)
            .background(Theme.top, in: .capsule)
            .padding(.vertical, 6)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle())
        .disabled(!canChange)
        .padding(.vertical, -6)
        .accessibilityLabel("Network, \(network.name)")
        .accessibilityIdentifier("card-network")
    }

    @ViewBuilder private func address(_ deposit: WalletDeposit, _ coin: WalletCoin) -> some View {
        let waiting: Decimal = if case .permanent(let waiting) = deposit.life { waiting } else { 0 }
        if waiting > 0 {
            // What is already here comes before more of it, and is the one yellow button then.
            Button("Bring in \(coin.amount(waiting))") { wallet.sheet = .receive(coin.id) }
                .buttonStyle(.primary)
                .accessibilityIdentifier("card-bring-in")
        }
        if card.arrival == nil, let line = DepositWords(deposit: deposit, coin: coin).staysIn {
            CardNote(text: line, tint: Theme.ink).accessibilityIdentifier("card-stays")
        }
        if wallet.outages.stoppingDeposits(of: coin, over: deposit.network) != nil { CardNote(text: deposit.network.pausedNote, tint: Theme.ink).accessibilityIdentifier("card-paused") }
        if let memo = deposit.memo { MemoLine(memo: memo) }
        Button { copy(deposit.address) } label: {
            QRCode(text: deposit.address)
                .frame(width: 160, height: 160)
                .opacity(isCopied ? 0.2 : 1)
                .overlay {
                    if isCopied {
                        Icon(.check, size: 24)
                            .frame(width: 52, height: 52)
                            .background(Theme.accent, in: .circle)
                            .transition(.scale(scale: 0.6).combined(with: .opacity))
                    }
                }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityLabel("Address, \(deposit.address)")
        .accessibilityHint("Copies it")
        .accessibilityIdentifier("card-address")
        CardNote(text: rule(deposit, coin), tint: card.arrival == nil ? Theme.dim : Theme.ink).accessibilityIdentifier("card-rule")
        HStack(spacing: 8) {
            Button { copy(deposit.address) } label: { ButtonLabel(title: isCopied ? "Copied" : "Copy", icon: isCopied ? .check : .copy, iconSize: 16).contentTransition(.opacity) }
                .buttonStyle(waiting > 0 || wallet.outages.stoppingDeposits(of: coin, over: deposit.network) != nil ? .inCard : .primary)
                .accessibilityIdentifier("card-copy")
            ShareLink(item: DepositWords(deposit: deposit, coin: coin, arrival: card.arrival).shared) { ButtonLabel(title: "Share", icon: .share, iconSize: 16) }
                .buttonStyle(.inCard)
                .accessibilityIdentifier("card-share")
        }
        CardFold(title: "\(deposit.address.shortened)", isOpen: $showsMore) {
            VStack(alignment: .leading, spacing: 8) {
                Text(AddressText.grouped(deposit.address)).geistMono(Talk.small).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
                if let least = deposit.minimum { CardFact(name: "Send at least", value: coin.exactAmount(least)) }
                if case .once(let end) = deposit.life { CardFact(name: "Works once, until", value: end.dayAndTime) }
            }
        }
        .padding(.bottom, -8)
    }

    private var expired: some View {
        VStack(alignment: .leading, spacing: 10) {
            CardNote(text: String(localized: "This address no longer works. Don't send anything to it."), tint: Theme.ink).accessibilityIdentifier("card-trouble")
            renew
        }
    }

    private var renew: some View {
        Button("Get a new address", action: card.renew)
            .buttonStyle(.inCard)
            .accessibilityIdentifier("card-renew")
    }

    /// Too little came, or what can go here at all.
    private func rule(_ deposit: WalletDeposit, _ coin: WalletCoin) -> String {
        if let arrival = card.arrival { return arrival.story(wallet.lookUp) }
        return DepositWords(deposit: deposit, coin: coin).rule
    }

    private func isOver(_ deposit: WalletDeposit) -> Bool { if case .once(let end) = deposit.life { end <= .now } else { false } }

    private func copy(_ address: String) {
        UIPasteboard.general.string = address
        copies += 1
        withAnimation(Theme.spring ?? Theme.fade) { isCopied = true }
        AccessibilityNotification.Announcement(String(localized: "Address copied")).post()
    }
}

private extension WalletActivity.Status {
    var isShort: Bool { if case .short = self { true } else { false } }
}
