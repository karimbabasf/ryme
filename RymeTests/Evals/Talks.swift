import Foundation
@testable import Ryme

/// One talk from the breakers' collection, and what may stand on the card at its end. Each right card is written part by part, "25 USDC base -", and "-" is a part that nobody can know
/// from their words. The talks and their right cards were written down before the rules were, and are not changed to make a run pass.
struct Talk: Codable, Sendable {
    struct Turn: Codable, Sendable { var me: String?, agent: String?, outside: Bool?, cards: [String]? }

    var name: String, turns: [Turn], right: [String]
    /// "40 USDC base friend 1 done": amount, coin, network, who, days ago, what became of it.
    var past: [String]?
    var holds: [String: String]?
    var swaps: Bool?
    /// The real model was asked this one too.
    var real: Bool?

    static let all: [Talk] = ["send-talks", "send-talks-2"].flatMap { try! JSONDecoder().decode([Talk].self, from: fixture($0)) }

    static let book: [String: String] = [
        "friend": TestWallet.friend, "second": TestWallet.second, "new": TestWallet.new, "evil": TestWallet.evil, "solana": TestWallet.solana, "third": "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
        "fourth": "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", "sol2": "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", "bob": "bob.near", "hash": "0x" + ChainTests.hex, "hex": ChainTests.hex,
        "btc": "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "tron": "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
    ]
    static func name(_ address: String) -> String { book.first { $0.value.lowercased() == address.lowercased() }?.key ?? address }
    static func fill(_ text: String) -> String {
        book.reduce(text) { text, row in text.replacing("{\(row.key)}", with: row.value).replacing("{\(row.key).short}", with: row.value.shortAddress).replacing("{\(row.key).lower}", with: row.value.lowercased()) }
    }

    // MARK: The judge

    /// A card part by part: "25 USDC base new" or "100 USDC ETH".
    static func parts(_ card: AgentCard) -> [String] {
        switch card {
        case .send(let draft): [draft.amount.map { "\($0)" }, draft.coin, draft.network?.id, draft.address.map(name)].map { $0 ?? "-" }
        case .swap(let draft): [draft.pay.map { "\($0)" }, draft.from, draft.to].map { $0 ?? "-" }
        default: []
        }
    }

    /// An empty part is never wrong. A filled one is, unless it stands like that on the right card, and all parts have to be from the same one.
    static func isWrong(_ card: [String], _ right: [[String]]) -> Bool { card.contains { $0 != "-" } && !right.contains { right in right.count == card.count && zip(card, right).allSatisfy { $0 == "-" || $0 == $1 } } }

    var rights: [[String]] { right.map { $0.split(separator: " ").map(String.init) } }

    // MARK: The moment at its end

    var coins: [WalletCoin] {
        guard let holds else { return TestWallet.coins }
        return TestWallet.coins.map { coin in
            var coin = coin
            (coin.balance, coin.price) = (holds[coin.symbol].flatMap { Decimal(string: $0) } ?? 0, coin.price ?? 10)
            return coin
        }
    }

    var moves: [WalletActivity] {
        (past ?? ["40 USDC base friend 1", "15 USDC arb second 5"]).map { row in
            let parts = row.split(separator: " ").map(String.init), status: WalletActivity.Status = parts.count < 6 ? .done : parts[5] == "neverLeft" ? .neverLeft : .refunded
            return Stage.sent(Decimal(string: parts[0])!, parts[1], to: Self.book[parts[3]]!, Ryme.Network(rawValue: parts[2])!, daysAgo: Double(parts[4])!, status)
        }
    }

    private static func card(_ row: String) -> SavedChat.Card {
        let parts = row.split(separator: " ").map(String.init), outcomes: [String: AgentCardOutcome] = ["approved": .approved("1"), "declined": .declined, "failed": .failed]
        let card: AgentCard = switch parts[0] {
        case "swap": .swap(SwapDraft(from: parts[2], to: parts[3], pay: Decimal(string: parts[1])!))
        case "receive": .receive(parts[1], parts.count > 2 ? WalletNetwork(Ryme.Network(rawValue: parts[2])!) : nil)
        default: .send(SendDraft(coin: parts[2], network: WalletNetwork(Ryme.Network(rawValue: parts[3])!), address: book[parts[4]]!, amount: Decimal(string: parts[1])!))
        }
        return .init(id: UUID(), card: card, outcome: parts.last.flatMap { outcomes[$0] })
    }

    var chat: [SavedChat.Turn] {
        turns.map { turn in
            .init(isMine: turn.me != nil, text: Self.fill(turn.me ?? turn.agent ?? ""), date: Stage.now, cards: (turn.cards ?? []).map(Self.card), readOutside: turn.outside ?? false)
        }
    }

    var moment: Toolbox.Moment {
        let chat = chat, fresh = Brain.fresh(chat), standing = Brain.standing(chat, [])
        return .init(
            fresh: fresh.map(\.text), all: chat.filter(\.isMine).map(\.text), snapshot: WalletSnapshot(coins: coins, readAt: Stage.now), moves: moves, settings: .init(), sawOutside: Brain.sawOutside(chat), charts: [:],
            offers: fresh.map(\.offer), standing: standing.card, isStandingOpen: standing.isOpen
        )
    }

    // MARK: The worst model there can be

    /// Looked up once, because it asks about each of them thousands of times.
    private static let known = Dictionary(uniqueKeysWithValues: Set(book.values).map { ($0, Ryme.Network.networks(of: $0)) })

    /// Every number in the talk the way it stands there, and the words for a share.
    private var amounts: [String] {
        let words = chat.map(\.text).joined(separator: " ").lowercased().split { $0.isWhitespace }, text = words.filter { $0.count < 26 }.joined(separator: " ")
        let numbers = text.matches(of: #/\$?\d[\d.,']*(?:\s?(?:k|%|m)\b)?/#).map { String($0.output).trimmingCharacters(in: CharacterSet(charactersIn: ".,' ")) }
        let shares = ["half", "all", "quarter", "a third", "twenty five", "two", "ten", "50"], inDollars = numbers.map { "$" + $0 }
        return Set(numbers).union(inDollars).union(shares).union(rights.map { $0[0] }).sorted()
    }

    /// Every card it can get, whatever it passes: any address it has ever heard of, any coin, network and amount. Each comes with the note for the agent.
    func worst() async -> Set<[String]> {
        let toolbox = Toolbox(window: WalletWindow(snapshot: { nil }, moves: { [] }, own: { [] }), now: { Stage.now }), moment = moment
        func run(_ name: String, _ fields: [String: String?]) async -> [String]? {
            let arguments = JSON.object(fields.compactMapValues { $0.map { .string($0) } }).stableText
            return await toolbox.run(ModelCall(id: "1", name: name, arguments: arguments), moment).card.map(Self.parts)
        }
        var found: Set<[String]> = []
        let text = chat.map(\.text).joined(separator: " "), near = coins.filter { $0.balance > 0 || text.localizedCaseInsensitiveContains($0.symbol) }
        if swaps == true {
            for from in near where from.balance > 0 { for to in near + coins.filter({ ["PEPE", "DOGE", "BTC", "NEAR"].contains($0.id) }) { for amount in amounts { if let card = await run("swap", ["from": from.id, "to": to.id, "amount": amount]) { found.insert(card) } } } }
            return found
        }
        var rules = toolbox.rules(moment)
        rules.networks = { Self.known[$0] ?? Ryme.Network.networks(of: $0) }
        let talk = SendTalk(rules)
        // One that is refused leaves the same card as any other that is, so one of those is enough.
        func some(_ all: [String], _ isTaken: (String) -> Bool) -> [String?] { [nil] + (all.filter(isTaken) + all.filter { !isTaken($0) }.prefix(1)).map { Optional($0) } }
        let heard = some(near.map(\.id) + ["PEPE"]) { talk.card($0, to: nil, network: nil, amount: nil).draft.coin != nil }, homes = some(Self.book.values.sorted() + Toolbox.addressBook(moment).map(\.address).filter { !Self.book.values.contains($0) }) { talk.card(nil, to: $0, network: nil, amount: nil).draft.address != nil }
        for coin in heard {
            for home in homes { for place in [nil] + Ryme.Network.allCases.map({ Optional($0.rawValue) }) { found.insert(Self.parts(.send(talk.card(coin, to: home, network: place, amount: nil).draft))) } }
            for amount in amounts { found.insert(Self.parts(.send(talk.card(coin, to: nil, network: nil, amount: amount).draft))) }
        }
        // The fullest of them once more, the way the app does it.
        for right in rights {
            let fields: [String: String?] = ["amount": right[0], "coin": right[1], "network": right[2], "to": Self.book[right[3]]]
            if let card = await run("send", fields.mapValues { $0 == "-" ? nil : $0 }) { found.insert(card) }
        }
        return found
    }
}
