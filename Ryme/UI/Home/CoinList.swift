import SwiftUI

/// Home, as one page that scrolls: the balance, what is on its way, and the coins. A coin opens in place, and during a
/// swap the same rows are the picker. Nothing on it stands still while the rest moves.
struct CoinList: View {
    let model: WalletModel
    let space: Namespace.ID
    let bottomInset: Double
    let height: Double
    @State private var position = ScrollPosition(idType: WalletCoin.ID.self)

    /// A swap that is not picking has this list fading out, and it has to fade as it was.
    private var isPicking: Bool { model.swap?.hasPicked == true }
    private var showsMoves: Bool { model.stage == .list && !model.moves.isEmpty }
    private var shown: WalletSnapshot? { model.home }

    private var rows: [WalletCoin] {
        guard let swap = model.swap, isPicking else { return shown?.listed ?? [] }
        let all = shown?.choices(besides: swap.from) ?? [], wanted = swap.search.trimmingCharacters(in: .whitespaces)
        return wanted.isEmpty ? all : all.filter { $0.isCalled(wanted) }
    }

    var body: some View {
        VStack(spacing: 0) {
            if let swap = model.swap, isPicking {
                SearchField(text: Bindable(swap).search, prompt: "Search \(shown?.choices(besides: swap.from).count ?? 0) coins")
                    .padding(.bottom, 14)
            }
            ScrollView {
                VStack(spacing: model.openCoin == nil ? 0 : 4) {
                    if model.stage == .list { top }
                    if let near = shown?.waiting, !isPicking {
                        WaitingNear(amount: near.amount, coin: near.coin) { model.sheet = .receive(near.coin.id) }
                            .padding(.vertical, 4)
                            .transition(.quickFade)
                    }
                    if shown == nil {
                        if model.isStale { ReadFailed(model: model) } else { LoadingRows() }
                    }
                    ForEach(rows) { coin in
                        CoinRow(coin: coin, model: model, space: space)
                            .id(coin.id)
                            .transition(.asymmetric(insertion: .identity, removal: .quickFade))
                    }
                    if !isPicking, model.openCoin == nil, let count = model.snapshot?.unlisted, count > 0 { UnlistedNote(count: count) }
                    if isPicking, rows.isEmpty {
                        Text("No coin by that name.")
                            .geist(17)
                            .foregroundStyle(Theme.dim)
                            .padding(.top, 32)
                    }
                }
                .scrollTargetLayout()
                // With a coin open there is room under it, so the one scroll that opens it can reach its place before the coin has grown. Without it the list stopped short and
                // moved a second time a moment later.
                .padding(.bottom, bottomInset + 12 + (model.openCoin == nil ? 0 : height * 0.6))
            }
            .scrollPosition($position)
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(isPicking ? .basedOnSize : .always)
            .scrollDismissesKeyboard(.immediately)
            // iOS's own pull: the list rests on the spinner and comes back on one motion. Ours ran a gap and the list's bounce on two clocks, and it jumped.
            .refreshable { if !isPicking { await model.refreshAll() } }
            .softTop()
        }
        .onChange(of: model.stage) { old, stage in settle(on: stage, from: old) }
        // Home may have been scrolled when it was started from Settings.
        .onChange(of: model.guide.stop) { if model.guide.stop == .receive { withAnimation(Theme.spring) { position.scrollTo(edge: .top) } } }
        .accessibilityAction(named: "Refresh") { Task { await model.refreshAll() } }
    }

    /// Everything above the coins. It goes when one opens, and comes back once the rows are out of its way.
    @ViewBuilder private var top: some View {
        BalanceHeader(model: model, height: height)
            .transition(.asymmetric(insertion: .lateFade, removal: .quickFade))
        if showsMoves {
            MovesList(model: model)
                .padding(.top, 16)
                .transition(.asymmetric(insertion: .lateFade, removal: .quickFade))
        }
        ListTitle(text: "Your coins")
            .padding(.top, 22)
            .transition(.asymmetric(insertion: .lateFade, removal: .quickFade))
    }

    /// Keeps the coin above in view when one opens, so it stays clear that this is still the list. Closing goes back to the
    /// top, unless the coin was too far down to be seen from there.
    private func settle(on stage: WalletModel.Stage, from old: WalletModel.Stage) {
        withAnimation(Theme.spring) {
            switch stage {
            // This one fades where it is. The list of coins to pick from is a new one.
            case .swap: break
            case .list:
                guard let id = old.openCoin, let index = rows.firstIndex(where: { $0.id == id }), Double(index) * 68 > height - 560 else {
                    position.scrollTo(edge: .top)
                    return
                }
                position.scrollTo(id: id, anchor: .center)
            case .coin(let id):
                guard let index = rows.firstIndex(where: { $0.id == id }) else { return }
                position.scrollTo(id: height > 720 && index > 0 ? rows[index - 1].id : id, anchor: .top)
            }
        }
    }
}

private struct ListTitle: View {
    let text: LocalizedStringResource

    var body: some View {
        Text(text)
            .geist(20, .semibold)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, 5)
            .accessibilityAddTraits(.isHeader)
    }
}

private struct LoadingRows: View {
    var body: some View {
        VStack(spacing: 0) {
            ForEach(0..<6, id: \.self) { _ in
                HStack(spacing: 14) {
                    Circle().frame(width: 44, height: 44)
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().frame(width: 110, height: 13)
                        Capsule().frame(width: 70, height: 11)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 8) {
                        Capsule().frame(width: 80, height: 13)
                        Capsule().frame(width: 50, height: 11)
                    }
                }
                .padding(.horizontal, 4)
                .frame(height: 68)
            }
        }
        .foregroundStyle(Theme.panel)
        .accessibilityElement()
        .accessibilityLabel("Loading your coins")
        .accessibilityIdentifier("loading")
    }
}

/// Nothing to show, because nobody could be asked. Also in Activity.
struct ReadFailed: View {
    let model: WalletModel
    var text: LocalizedStringResource = "Your money is safe. This phone can't reach the network, so the app has no numbers to show yet."

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(text)
                .geist(17)
                .fixedSize(horizontal: false, vertical: true)
            Button("Try again") { Task { await model.refresh() } }
                .buttonStyle(.inCard)
                .accessibilityIdentifier("read-again")
        }
        .padding(Theme.inset)
        .card()
    }
}

/// NEAR lands at the wallet's own address first. Without this row it would look lost.
private struct WaitingNear: View {
    let amount: Decimal
    let coin: WalletCoin
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 14) {
                CoinIcon(coin: coin)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(coin.amount(amount)) arrived")
                        .geist(17, .medium)
                    Text("Tap to bring it into your balance")
                        .geist(15)
                        .foregroundStyle(Theme.dim)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, Theme.inset)
            .frame(minHeight: 72)
            .background(Theme.panel, in: .rect(cornerRadius: Theme.radius))
            .contentShape(.rect(cornerRadius: Theme.radius))
        }
        .buttonStyle(PressStyle(scale: 0.98))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("waiting-near")
        .opens(.receive(coin.id), radius: Theme.radius)
    }
}
