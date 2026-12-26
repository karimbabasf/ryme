import SwiftUI

/// The fields of a card that take the keyboard.
enum CardField { case amount, address }

/// Who gets it, as long as nobody stands there: a place to paste, scan or type an address, and the ones that are known, to tap. None of them is picked for anybody.
struct AddressEntry: View {
    @Bindable var send: SendModel
    let offers: [AddressOffer]
    /// Nil where only the ones on the list may get something.
    let scan: (() -> Void)?
    let focus: FocusState<CardField?>.Binding
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Beside large text there is no room for buttons.
        let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
        VStack(alignment: .leading, spacing: 4) {
            if let scan {
                row {
                    TextField("Address", text: $send.address, prompt: Text("Paste or type an address").foregroundStyle(Theme.dim), axis: .vertical)
                        .geist(Talk.small)
                        .lineLimit(1...3)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.asciiCapable)
                        .submitLabel(.done)
                        .focused(focus, equals: .address)
                        .accessibilityLabel("Address to send to")
                        .accessibilityIdentifier("card-to")
                    if send.address.isEmpty {
                        HStack(spacing: 8) {
                            PasteButton(payloadType: String.self) { found in
                                guard let text = found.first else { return }
                                Task { @MainActor in send.address = text }
                            }
                            .labelStyle(.iconOnly)
                            .buttonBorderShape(.capsule)
                            .controlSize(.small)
                            .tint(Theme.ink)
                            CircleButton(title: "Scan a code", icon: .scan, fill: Theme.panel, size: 32, action: scan).accessibilityIdentifier("card-scan")
                        }
                    } else {
                        CircleButton(title: "Clear the address", icon: .close, fill: Theme.panel, size: 32) { send.address = "" }.accessibilityIdentifier("card-clear")
                    }
                }
                .padding(.leading, 12)
                .padding(.trailing, 6)
                .padding(.vertical, 4)
                .frame(minHeight: 44)
                .background(Theme.top, in: .rect(cornerRadius: Theme.innerRadius))
            }
            if send.address.isEmpty {
                ForEach(offers) { offer in
                    CardChoice(title: offer.address.shortened, note: offer.note, isMono: true, id: "card-offer-\(offer.address.prefix(6))") { send.address = offer.address } symbol: { EmptyView() }
                }
            }
        }
    }
}

/// An address to tap, and why it is there.
struct AddressOffer: Identifiable, Equatable {
    let address: String, note: String
    var id: String { address }

    /// The ones they wrote in this chat, then the ones this phone has sent to. At most four, and only those that can get this coin, over the network they said if there is one.
    static func all(_ draft: SendDraft, _ coin: WalletCoin, history: [WalletActivity], onlyPaid: Bool, find: (WalletCoin.ID) -> WalletCoin?, networks: (String) -> [WalletNetwork]) -> [AddressOffer] {
        let paid = Toolbox.paid(history), places = draft.network.map { [$0] } ?? coin.networks.filter(\.canSend)
        var offers: [AddressOffer] = []
        for address in (onlyPaid ? [] : draft.known) + paid where offers.count < 4 && !offers.contains(where: { MoneyRules.isSame($0.address, address) }) && !Set(networks(address)).isDisjoint(with: places) {
            offers.append(AddressOffer(address: address, note: history.sends(to: address).first.flatMap { $0.sent(find) } ?? String(localized: "From this chat")))
        }
        return offers
    }
}

extension [WalletActivity] {
    /// Those from this phone that got there, the newest first.
    func sends(to address: String) -> [WalletActivity] {
        filter { if case .sent(_, _, let home, _) = $0.kind { !$0.isElsewhere && $0.status == .done && MoneyRules.isSame(home, address) } else { false } }.sorted { $0.date > $1.date }
    }
}

extension WalletActivity {
    var network: WalletNetwork? { if case .sent(_, _, _, let network) = kind { network } else { nil } }

    /// "Sent 40 USDC yesterday".
    fileprivate func sent(_ find: (WalletCoin.ID) -> WalletCoin?) -> String? {
        guard case .sent(let amount, let coin, _, _) = kind, let coin = find(coin) else { return nil }
        return String(localized: "Sent \(coin.amount(amount)) \(date.formatted(.relative(presentation: .named)))")
    }
}

/// One line to tap in a card's list: an address, a network or a coin.
struct CardChoice<Symbol: View>: View {
    let title: String
    var note: String?
    var isMono = false
    /// The one there is now, where there is one.
    var isPicked = false
    let id: String
    let pick: () -> Void
    @ViewBuilder let symbol: Symbol

    var body: some View {
        Button { withAnimation(Theme.spring) { pick() } } label: {
            HStack(spacing: 10) {
                symbol
                VStack(alignment: .leading, spacing: 1) {
                    if isMono { Text(title).geistMono(Talk.small) } else { Text(title).geist(Talk.text) }
                    if let note { Text(note).geist(Talk.caption).foregroundStyle(Theme.dim) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if isPicked { Icon(.check, size: 16) }
            }
            .padding(.vertical, note == nil ? 0 : 5)
            .frame(minHeight: 44)
            .contentShape(.rect)
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .accessibilityIdentifier(id)
    }
}

/// Coins to tap, the biggest ones first. The rest of them is one tap away, so the card stays a card.
struct CoinChoices: View {
    let prompt: String
    let coins: [WalletCoin]
    var picked: WalletCoin.ID?
    let pick: (WalletCoin) -> Void
    @State private var showsAll = false

    private static let most = 4

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardNote(text: prompt, tint: Theme.ink).padding(.bottom, 2)
            ForEach(showsAll ? coins : Array(coins.prefix(Self.most))) { coin in
                CardChoice(title: coin.symbol, note: coin.balance > 0 ? coin.withOldName(coin.exactAmount(coin.balance)) : coin.knownAs, isPicked: coin.id == picked, id: "card-coin-\(coin.id)") { pick(coin) } symbol: {
                    CoinIcon(coin: coin, size: Talk.logo)
                }
            }
            if !showsAll, coins.count > Self.most {
                Button { withAnimation(Theme.spring) { showsAll = true } } label: {
                    Text("\(coins.count - Self.most) more")
                        .geist(Talk.small)
                        .foregroundStyle(Theme.dim)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(.rect)
                }
                .buttonStyle(PressStyle(scale: 0.98))
                .accessibilityIdentifier("card-more-coins")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card-coins")
    }
}

/// The networks this address can be reached over. The one it was paid over before is marked, and never chosen.
struct NetworkChoices: View {
    let networks: [WalletNetwork]
    let picked: WalletNetwork?
    let used: Set<WalletNetwork>
    let pick: (WalletNetwork) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardNote(text: String(localized: "Which network do they use?"), tint: Theme.ink)
            CardNote(text: String(localized: "Ask them. If you're not sure, don't guess.")).padding(.top, 2).padding(.bottom, 2)
            ForEach(networks) { network in
                CardChoice(title: network.name, note: used.contains(network) ? String(localized: "Used before") : nil, isPicked: network == picked, id: "card-network-\(network.id)") { pick(network) } symbol: {
                    NetworkIcon(network: network)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("card-networks")
    }
}
