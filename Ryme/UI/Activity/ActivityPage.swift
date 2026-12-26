import SwiftUI

/// Everything that moved money, day by day. One line each, and the rest on a tap.
struct ActivityPage: View {
    let model: WalletModel
    @State private var shown: WalletActivity?
    @State private var filter = MoveFilter.all
    @State private var search = ""
    @State private var isSearching = false
    @FocusState private var isFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            bar
            if let history = model.history, model.hasSnapshot {
                if history.isEmpty {
                    empty
                } else {
                    MoveFilters(filter: $filter)
                    let found = history.filter { filter.lets($0) && $0.matches(search, model.lookUp) }
                    if found.isEmpty { nothingFound } else { list(found) }
                }
            } else if !model.hasSnapshot, model.isStale {
                ReadFailed(model: model, text: "Your money is safe. This phone can't reach the network, so there is nothing to show yet.")
                    .padding(.horizontal, Theme.margin)
                    .transition(.trade)
                Spacer()
            } else {
                Spacer()
                Mark(size: 44, isWorking: true)
                    .accessibilityHidden(false)
                    .accessibilityLabel("Reading your activity")
                Spacer()
            }
        }
        .frame(maxWidth: .infinity)
        .background(Theme.ground)
        .onChange(of: isFocused) { _, now in model.isTyping = now }
        .onDisappear { model.isTyping = false }
        .sheet(item: $shown) { MovePopup(model: model, start: $0) }
    }

    /// The search is one round button until somebody wants it, and then it takes the place of the title.
    private var bar: some View {
        HStack(spacing: 10) {
            if isSearching {
                SearchField(text: $search, prompt: "A coin or an address", id: "activity-search", clears: false)
                    .focused($isFocused)
                    .transition(.trade)
            } else {
                PageTitle(text: "Activity").transition(.trade)
            }
            if model.history?.isEmpty == false {
                CircleButton(title: isSearching ? "Close the search" : "Search", icon: isSearching ? .close : .search) { look(!isSearching) }
                    .accessibilityIdentifier("activity-look")
            }
        }
        .frame(height: Theme.barHeight)
        .padding(.horizontal, Theme.margin)
    }

    private func look(_ starts: Bool) {
        withAnimation(Theme.fade) { (isSearching, search) = (starts, "") }
        isFocused = starts
    }

    private var nothingFound: some View {
        VStack(spacing: 14) {
            Text("Nothing like that yet.")
                .geist(17)
                .foregroundStyle(Theme.dim)
            Button("Show everything") {
                look(false)
                withAnimation(Theme.fade) { filter = .all }
            }
            .buttonStyle(.secondary)
            .frame(maxWidth: 200)
            .accessibilityIdentifier("show-all")
        }
        .padding(.top, 64)
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func list(_ history: [WalletActivity]) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                let days = Day.split(history)
                ForEach(days) { day in
                    Text(day.name)
                        .geist(15, .medium)
                        .foregroundStyle(Theme.dim)
                        .padding(.top, day.id == days.first?.id ? 4 : 24)
                        .padding(.bottom, 4)
                        .accessibilityAddTraits(.isHeader)
                        .transition(.cards)
                    ForEach(day.moves) { move in
                        Button { shown = move } label: { MoveRow(move: move, find: model.lookUp) }
                            .buttonStyle(PressStyle(scale: 0.98))
                            .accessibilityIdentifier("activity-row")
                            // Gone before the ones that stay come through.
                            .transition(.cards)
                    }
                }
            }
            .padding(.horizontal, Theme.margin)
            .padding(.bottom, 12)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .softTop()
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Text("Nothing here yet")
                .geist(24, .semibold)
            Text("What you receive, send and swap shows up here.")
                .geist(17)
                .foregroundStyle(Theme.dim)
            Button { model.sheet = .receive(nil) } label: { ButtonLabel(title: "Receive", icon: .receive) }
                .buttonStyle(.primary)
                .frame(maxWidth: 220)
                .padding(.top, 14)
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 32)
        .frame(maxHeight: .infinity)
    }
}

/// One kind at a time. Four words, and nothing to set up.
enum MoveFilter: CaseIterable {
    case all, received, sent, swaps

    var title: LocalizedStringResource {
        switch self {
        case .all: "All"
        case .received: "Received"
        case .sent: "Sent"
        case .swaps: "Swaps"
        }
    }

    func lets(_ move: WalletActivity) -> Bool {
        switch (self, move.kind) {
        case (.all, _), (.received, .received), (.sent, .sent), (.swaps, .swap): true
        default: false
        }
    }
}

/// Like the ranges under a chart, on a track of its own because it lies on the page.
private struct MoveFilters: View {
    @Binding var filter: MoveFilter

    var body: some View {
        Segments(options: MoveFilter.allCases, picked: $filter, inset: EdgeInsets(top: 4, leading: 4, bottom: 4, trailing: 4), spoken: \.title, id: { "filter-\($0)" }) { Text($0.title) }
            .background(Theme.panel, in: .rect(cornerRadius: 14))
            .padding(.horizontal, Theme.margin)
            .padding(.bottom, 12)
    }
}

/// Today, yesterday, the past week, then by month.
private struct Day: Identifiable {
    let name: String
    var moves: [WalletActivity]
    var id: String { name }

    static func split(_ history: [WalletActivity]) -> [Day] {
        history.reduce(into: []) { days, move in
            let name = name(of: move.date)
            if days.last?.name == name { days[days.count - 1].moves.append(move) } else { days.append(Day(name: name, moves: [move])) }
        }
    }

    private static func name(of date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) { return String(localized: "Today") }
        if calendar.isDateInYesterday(date) { return String(localized: "Yesterday") }
        if date > .now.addingTimeInterval(-7 * 86_400) { return String(localized: "Past week") }
        let isThisYear = calendar.isDate(date, equalTo: .now, toGranularity: .year)
        return date.formatted(isThisYear ? .dateTime.month(.wide) : .dateTime.month(.wide).year())
    }
}

struct MoveRow: View {
    let move: WalletActivity
    let find: (WalletCoin.ID) -> WalletCoin?
    /// Under an open coin: what it did to that one.
    var coin: WalletCoin.ID?
    var ground = Theme.ground
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let isLarge = typeSize.isAccessibilitySize
        HStack(spacing: 14) {
            MoveIcon(kind: move.kind, size: 44, ground: ground)
            VStack(alignment: .leading, spacing: 2) {
                Text(move.summary(find))
                    .geist(17, .medium)
                AsTimePasses(moment: move.wondersAt) { Text(move.status == .done ? time : move.place(find)) }
                    .geist(15)
                    .foregroundStyle(Theme.dim)
                if isLarge { amount }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if move.isLive { Mark(size: 24, isWorking: true) } else if !isLarge { amount.layoutPriority(1) }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(minHeight: 68)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Shows the details")
    }

    @ViewBuilder private var amount: some View {
        if !move.isLive, let change = move.change(find, of: coin) {
            Text(change)
                .geist(17)
                .foregroundStyle(move.isIncoming ? Theme.up : Theme.ink)
        } else if move.status.isBack, let amount = move.amount(find) {
            // It changed nothing, so it has no sign and no color.
            Text(amount)
                .geist(17)
                .foregroundStyle(Theme.dim)
        }
    }
}

private extension MoveRow {
    var time: String {
        let calendar = Calendar.current
        let isNear = calendar.isDateInToday(move.date) || calendar.isDateInYesterday(move.date)
        return isNear ? move.date.formatted(date: .omitted, time: .shortened) : move.date.formatted(.dateTime.weekday().month().day())
    }
}

/// The coin, and what happened to it. A swap shows both of its coins.
struct MoveIcon: View {
    let kind: WalletActivity.Kind
    let size: Double
    /// What it lies on, for the gap between the two.
    var ground = Theme.ground

    var body: some View {
        ZStack {
            switch kind {
            case .swap(_, let from, _, let to):
                CoinIcon(id: from, symbol: from, size: size * 0.66)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                cut(CoinIcon(id: to, symbol: to, size: size * 0.66))
            case .sent(_, let coin, _, _): badged(coin, .send)
            case .received(_, let coin): badged(coin, .receive)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func badged(_ coin: WalletCoin.ID, _ icon: Icon.Name) -> some View {
        ZStack {
            CoinIcon(id: coin, symbol: coin, size: size)
            cut(
                Icon(icon, size: size * 0.26)
                    .foregroundStyle(Theme.ground)
                    .frame(width: size * 0.41, height: size * 0.41)
                    .background(Theme.ink, in: .circle)
            )
            .offset(x: size * 0.07, y: size * 0.07)
        }
    }

    /// The gap around the one in front.
    private func cut(_ view: some View) -> some View {
        view
            .padding(2)
            .background(ground, in: .circle)
            .padding(-2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
    }
}

extension WalletActivity {
    /// By a coin's letters or name, or any part of the address it went to.
    func matches(_ search: String, _ find: (WalletCoin.ID) -> WalletCoin?) -> Bool {
        let wanted = search.trimmingCharacters(in: .whitespaces)
        guard !wanted.isEmpty else { return true }
        let coins: [WalletCoin.ID], address: String
        switch kind {
        case .swap(_, let from, _, let to): (coins, address) = ([from, to], "")
        case .sent(_, let coin, let to, _): (coins, address) = ([coin], to)
        case .received(_, let coin): (coins, address) = ([coin], "")
        }
        return address.localizedStandardContains(wanted) || coins.compactMap(find).contains { $0.isCalled(wanted) }
    }

    var isIncoming: Bool { if case .received = kind, status == .done { true } else { false } }

    /// What happened, in two or three words.
    func summary(_ find: (WalletCoin.ID) -> WalletCoin?) -> String {
        switch kind {
        case .swap(_, let from, _, let to):
            String(localized: "\(find(from)?.symbol ?? "?") to \(find(to)?.symbol ?? "?")")
        // Unless a part of it got there.
        case .sent where status == .refunded && arrived == nil: String(localized: "Send came back")
        case .sent where status == .neverLeft && arrived == nil: String(localized: "Not sent")
        case .sent: String(localized: "Sent")
        case .received: String(localized: "Received")
        }
    }

    /// How much it was about, without saying which way it went.
    func amount(_ find: (WalletCoin.ID) -> WalletCoin?) -> String? {
        switch kind {
        case .swap(let paid, let from, _, _): find(from)?.amount(paid)
        case .sent(let amount, let coin, _, _): find(coin)?.amount(amount)
        case .received(let amount, let coin): amount.flatMap { find(coin)?.amount($0) }
        }
    }

    /// What it did to the balance, or to one coin of it. Nothing for money that came back.
    func change(_ find: (WalletCoin.ID) -> WalletCoin?, of one: WalletCoin.ID? = nil) -> String? {
        guard !status.isBack else { return nil }
        return switch kind {
        case .swap(let paid, let from, _, _) where from == one: find(from).map { "\u{2212}\($0.amount(paid))" }
        case .swap(_, _, let got, let to): status == .done ? find(to).map { "+\($0.amount(got))" } : nil
        case .sent(let amount, let coin, _, _): find(coin).map { "\u{2212}\($0.amount(amount))" }
        case .received(let amount, let coin): amount.flatMap { amount in find(coin).map { "+\($0.amount(amount))" } }
        }
    }
}
