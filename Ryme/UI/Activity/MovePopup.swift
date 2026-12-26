import SwiftUI

/// One move. What happened, and everything else behind one line.
struct MovePopup: View {
    let model: WalletModel
    @State private var move: WalletActivity
    @State private var showsDetails = false
    @State private var trail: WalletTrail?
    /// What was copied last, for a moment.
    @State private var copied: String?
    @State private var copies = 0
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss

    init(model: WalletModel, start: WalletActivity) {
        self.model = model
        _move = State(initialValue: start)
    }

    var body: some View {
        CardSheet {
            if move.status == .done { summary } else { OutcomePage(activity: move, find: model.lookUp) }
            Fold(title: "Details", isOpen: $showsDetails, id: "move-details") { details }
        } footer: {
            Button("Close") { dismiss() }
                .buttonStyle(.secondary)
                .accessibilityIdentifier("popup-close")
        }
        .task {
            guard move.isLive else { return }
            await model.follow(move) { next in withAnimation(Theme.spring) { move = next } }
        }
        .task(id: move.status) {
            guard let found = await model.service.trail(of: move) else { return }
            withAnimation(Theme.spring) { trail = found }
        }
        .task(id: copies) {
            guard copied != nil, (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            withAnimation(Theme.fade) { copied = nil }
        }
        .sensoryFeedback(.success, trigger: copies)
    }

    private var summary: some View {
        VStack(spacing: 14) {
            MoveIcon(kind: move.kind, size: 72)
            VStack(spacing: 4) {
                Text(move.change(model.lookUp) ?? move.summary(model.lookUp))
                    .geist(32, .semibold)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .foregroundStyle(move.isIncoming ? Theme.up : Theme.ink)
                    .accessibilityIdentifier("popup-amount")
                Text(line)
                    .geist(17)
                    .foregroundStyle(Theme.dim)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.bottom, 10)
        .accessibilityElement(children: .combine)
    }

    private var line: String {
        switch move.kind {
        case .swap(let paid, let from, _, _): String(localized: "Swapped from \(model.lookUp(from)?.amount(paid) ?? "")")
        case .sent(_, _, let address, _): String(localized: "Arrived at \(address.shortAddress)")
        case .received: String(localized: "In your balance")
        }
    }

    /// What happened first, then what proves it. Long things are shortened to look at and whole when copied.
    private var details: some View {
        VStack(alignment: .leading, spacing: 14) {
            Fact(name: "Status", value: move.status.title.inAppLanguage)
            Fact(name: "When", value: move.date.formatted(date: .abbreviated, time: .standard))
            switch move.kind {
            case .swap(let paid, let from, let got, let to):
                if let from = model.lookUp(from), let to = model.lookUp(to) {
                    Fact(name: "Paid", value: from.exactAmount(paid))
                    if move.status == .done, got > 0 {
                        Fact(name: "Got", value: to.exactAmount(got))
                        Fact(name: "Price", value: "1 \(to.symbol) = \(from.amount(paid / got))")
                    }
                }
            case .sent(let amount, let coin, _, _):
                if let coin = model.lookUp(coin) {
                    Fact(name: "Left your balance", value: coin.exactAmount(amount))
                    if let arrived = move.arrived { Fact(name: "Arrived", value: coin.exactAmount(arrived)) }
                }
            case .received(let amount, let coin):
                if let coin = model.lookUp(coin), let amount { Fact(name: "Came in", value: coin.exactAmount(amount)) }
            }
            if let back = move.back, let coin = paidCoin { Fact(name: "Came back", value: coin.exactAmount(back)) }
            if let worth = trail?.worth { Fact(name: "Worth then", value: worth.dollarsAndCents) }
            if let worth = trail?.worth, let cost = trail?.cost, worth > 0 {
                Fact(name: "Fee", value: "\(cost.dollarsAndCents) (\((cost / worth).formatted(.percent.precision(.fractionLength(2)))))")
            }
            if let network { NetworkFact(network: network) }
            if case .sent(_, _, let address, _) = move.kind { proof("To", address, whole: true) }
            if let trail {
                ForEach(trail.marks) { mark in proof(mark.title, mark.hash, page: mark.page) }
                ForEach(trail.references, id: \.self) { proof("Reference for support", $0) }
                ForEach(trail.pages, id: \.self) { page in
                    Button { openURL(page) } label: { ButtonLabel(title: "See every step", icon: .send, iconSize: 16) }
                        .buttonStyle(.inCard)
                        .accessibilityIdentifier("see-steps")
                }
            }
            Button { copy(report, as: "all") } label: {
                ButtonLabel(title: copied == "all" ? "Copied" : "Copy everything", icon: copied == "all" ? .check : .copy, iconSize: 16)
            }
            .buttonStyle(.inCard)
            .accessibilityIdentifier("copy-all")
        }
    }

    private func proof(_ title: LocalizedStringResource, _ text: String, page: URL? = nil, whole: Bool = false) -> some View {
        HStack(spacing: 8) {
            Button { copy(text, as: text) } label: {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title).geist(15).foregroundStyle(Theme.dim)
                        Text(whole ? text : text.shortHash).geistMono(15).multilineTextAlignment(.leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Icon(copied == text ? .check : .copy, size: 16)
                        .frame(width: 34, height: 34)
                        .background(Theme.top, in: .circle)
                }
                .contentShape(.rect)
            }
            .buttonStyle(PressStyle(scale: 0.98))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Text(title))
            .accessibilityValue(text)
            .accessibilityHint("Copies it")
            .accessibilityAddTraits(.isButton)
            if let page {
                CircleButton(title: "Open it in an explorer", icon: .send, fill: Theme.top, size: 34) { openURL(page) }
                    .accessibilityIdentifier("open-hash")
            }
        }
    }

    private var network: WalletNetwork? { if case .sent(_, _, _, let network) = move.kind { network } else { trail?.network } }
    private var paidCoin: WalletCoin? {
        switch move.kind {
        case .swap(_, let coin, _, _), .sent(_, let coin, _, _), .received(_, let coin): model.lookUp(coin)
        }
    }

    /// The same facts as plain text, for a message to support or to whoever waits for the money.
    private var report: String {
        var lines = ["Ryme: \(move.name(model.lookUp))", "Status: \(move.status.title.inAppLanguage)", "When: \(move.date.formatted(.iso8601))"]
        switch move.kind {
        case .swap(let paid, let from, let got, let to):
            if let from = model.lookUp(from), let to = model.lookUp(to) {
                lines.append("Paid: \(from.exactAmount(paid))")
                if move.status == .done { lines.append("Got: \(to.exactAmount(got))") }
            }
        case .sent(let amount, let coin, let address, _):
            if let coin = model.lookUp(coin) {
                lines.append("Sent: \(coin.exactAmount(amount))")
                if let arrived = move.arrived { lines.append("Arrived: \(coin.exactAmount(arrived))") }
            }
            lines.append("To: \(address)")
        case .received(let amount, let coin):
            if let coin = model.lookUp(coin), let amount { lines.append("Received: \(coin.exactAmount(amount))") }
        }
        if let network { lines.append("Network: \(network.name)") }
        for mark in trail?.marks ?? [] {
            lines.append("\(mark.title.inAppLanguage): \(mark.hash)")
            if let page = mark.page { lines.append(page.absoluteString) }
        }
        for reference in trail?.references ?? [] { lines.append("Reference: \(reference)") }
        for page in trail?.pages ?? [] { lines.append(page.absoluteString) }
        return lines.joined(separator: "\n")
    }

    private func copy(_ text: String, as id: String) {
        UIPasteboard.general.string = text
        withAnimation(Theme.fade) { copied = id }
        copies += 1
    }
}

private extension WalletTrail.Mark {
    var title: LocalizedStringResource {
        switch step {
        case .came: "Payment in on \(network.name)"
        case .settled: "Transaction on \(network.name)"
        case .paidOut: "Payment out on \(network.name)"
        }
    }
}

private extension String {
    var shortHash: String { count > 26 ? "\(prefix(12))\u{2026}\(suffix(10))" : self }
}

private struct NetworkFact: View {
    let network: WalletNetwork

    var body: some View {
        HStack(spacing: 6) {
            Text("Network").foregroundStyle(Theme.dim)
            Spacer(minLength: 0)
            NetworkIcon(network: network, size: 18)
            Text(network.name)
        }
        .geist(15)
        .accessibilityElement(children: .combine)
    }
}

private struct Fact: View {
    let name: LocalizedStringResource
    let value: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                Text(name).foregroundStyle(Theme.dim)
                Spacer(minLength: 0)
                Text(value)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(name).foregroundStyle(Theme.dim)
                Text(value)
            }
        }
        .geist(15)
        .accessibilityElement(children: .combine)
    }
}
