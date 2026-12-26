import SwiftUI

/// One transaction in one sentence, with what came and went. What proves it is behind one line.
struct StoryCard: View {
    let story: ChainStory
    @State private var showsMore = false

    var body: some View {
        CardBox(spacing: 8) {
            HStack(spacing: 6) {
                NetworkIcon(network: story.network, size: 18)
                Text(place).foregroundStyle(Theme.dim).frame(maxWidth: .infinity, alignment: .leading)
                StatusWord(status: story.status)
            }
            .geist(Talk.caption)
            if case .failed(let reason) = story.status {
                Text("It failed, and nothing moved but the fee.").talk(.medium)
                if let reason { CardNote(text: reason) }
            }
            Text(story.sentence)
                .talk(isFailed ? .regular : .medium)
                .foregroundStyle(isFailed ? Theme.dim : Theme.ink)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("story-sentence")
            ForEach(Array(mine.enumerated()), id: \.offset) { _, change in ChangeRow(change: change, showsOwner: false) }
            CardFold(title: "Details", isOpen: $showsMore) {
                VStack(alignment: .leading, spacing: 8) {
                    if let fee = story.fee { CardFact(name: "Fee", value: "\(fee.coins) \(story.feeSymbol ?? "")\(story.feeWorth.map { " (\($0.dollars))" } ?? "")") }
                    ForEach(Array(others.enumerated()), id: \.offset) { _, change in ChangeRow(change: change, showsOwner: true) }
                    if story.more > 0 { CardNote(text: String(localized: "And \(story.more) more accounts.")) }
                    CopyLine(name: "Transaction", text: story.hash, shown: story.hash.shortened, page: story.page)
                    if let contract = story.contract { CopyLine(name: "Contract", text: contract, shown: contract.shortened) }
                    ForEach(story.unknowns, id: \.self) { CardNote(text: $0) }
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("story-card")
    }

    private var isFailed: Bool { if case .failed = story.status { true } else { false } }
    private var place: String { [story.network.name, story.date?.formatted(.relative(presentation: .named))].compactMap(\.self).joined(separator: ", ") }
    /// The account it is about comes first.
    private var mine: [ChainStory.Change] { isFailed ? [] : story.changes.filter { $0.owner == story.changes.first?.owner } }
    private var others: [ChainStory.Change] { story.changes.filter { $0.owner != story.changes.first?.owner } }
}

private struct StatusWord: View {
    let status: ChainStory.Status

    var body: some View {
        HStack(spacing: 4) {
            switch status {
            case .pending:
                Spinner(size: 13)
                Text("Pending")
            case .done:
                Icon(.check, size: 13)
                Text("Done")
            case .failed:
                Icon(.close, size: 13)
                Text("Failed")
            }
        }
        .geist(Talk.caption, .medium)
        .foregroundStyle(tint)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("story-status")
    }

    private var tint: Color {
        switch status {
        case .pending: Theme.dim
        case .done: Theme.up
        case .failed: Theme.down
        }
    }
}

private struct ChangeRow: View {
    let change: ChainStory.Change
    let showsOwner: Bool

    var body: some View {
        HStack(spacing: 10) {
            CoinIcon(id: change.coin ?? change.symbol, symbol: change.symbol, size: showsOwner ? 20 : 24)
            if showsOwner {
                Text(change.ownerName ?? change.owner.shortAddress).geist(Talk.small).foregroundStyle(Theme.dim).lineLimit(1)
                Spacer(minLength: 8)
            }
            Text("\(change.amount < 0 ? "\u{2212}" : "+")\(abs(change.amount).coins) \(change.symbol)")
                .geist(showsOwner ? Talk.small : Talk.text, .medium)
                .foregroundStyle(change.amount > 0 ? Theme.up : Theme.ink)
                .lineLimit(1)
            if !showsOwner {
                Spacer(minLength: 8)
                if let worth = change.worth { Text(abs(worth).dollars).geist(Talk.small).foregroundStyle(Theme.dim) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Who or what is behind an address: what it holds, and what it did last.
struct AccountCard: View {
    let story: AddressStory
    @State private var showsMore = false
    @State private var showsRecent = false

    var body: some View {
        CardBox(spacing: 8) {
            HStack(spacing: 6) {
                NetworkIcon(network: story.network, size: 18)
                Text(story.network.name).geist(Talk.caption).foregroundStyle(Theme.dim)
            }
            Text(story.name ?? story.address.shortAddress)
                .geist(Talk.text, .medium)
                .accessibilityIdentifier("address-name")
            ForEach(story.warnings, id: \.self) { warning in
                HStack(alignment: .top, spacing: 8) {
                    Icon(.info, size: 16).foregroundStyle(Theme.down).padding(.top, 1)
                    CardNote(text: warning, tint: Theme.down)
                }
                .accessibilityElement(children: .combine)
            }
            if story.holdings.isEmpty { CardNote(text: String(localized: "Nothing in it that this app can see.")) }
            ForEach(Array(story.holdings.prefix(3).enumerated()), id: \.offset) { _, holding in row(holding) }
            if story.holdings.count > 3 {
                CardFold(title: story.holdings.count == 4 ? "1 more coin" : "\(story.holdings.count - 3) more coins", isOpen: $showsMore) {
                    VStack(spacing: 8) { ForEach(Array(story.holdings.dropFirst(3).enumerated()), id: \.offset) { _, holding in row(holding) } }
                }
            }
            CardFold(title: "What it did last", isOpen: $showsRecent) {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(story.recent.prefix(5).enumerated()), id: \.offset) { _, recent in
                        VStack(alignment: .leading, spacing: 1) {
                            Text(recent.sentence).geist(Talk.small).fixedSize(horizontal: false, vertical: true)
                            if let date = recent.date { Text(date.formatted(.relative(presentation: .named))).geist(Talk.caption).foregroundStyle(Theme.dim) }
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if story.recent.isEmpty { CardNote(text: String(localized: "Nothing found.")) }
                    CopyLine(name: "Address", text: story.address, page: story.page)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("address-card")
    }

    private func row(_ holding: AddressStory.Holding) -> some View {
        HStack(spacing: 10) {
            CoinIcon(id: holding.coin ?? holding.symbol, symbol: holding.symbol, size: 24)
            Text("\(holding.amount.coins) \(holding.symbol)").geist(Talk.text).lineLimit(1)
            Spacer(minLength: 8)
            Text(holding.worth?.dollarsAndCents ?? String(localized: "No price")).geist(Talk.small).foregroundStyle(Theme.dim)
        }
        .accessibilityElement(children: .combine)
    }
}
