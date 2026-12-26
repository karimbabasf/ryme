import Foundation

/// All the agent can know of the wallet. It looks through this and can't reach through it: there is no way from here to
/// a swap, a send, the vault or the key.
struct WalletWindow: Sendable {
    /// Nil when nothing could be read yet.
    var snapshot: @MainActor @Sendable () async -> WalletSnapshot?
    var moves: @MainActor @Sendable () async -> [WalletActivity]
    /// The wallet's own addresses, to tell a story about them to their owner.
    var own: @MainActor @Sendable () async -> Set<String>
}

/// What the agent can do. Nothing in here moves money: the two tools that are about money fill in a card, and what goes on
/// that card is decided by `MoneyRules`.
struct Toolbox: Sendable {
    /// A chart that was shown in this chat, with the candles its drawings are held to.
    struct Chart: Sendable {
        let card: UUID, name: String
        var ask: ChartAsk, candles: [Candle], facts: ChartFacts
    }

    /// Everything a tool may need to know about the moment it is called in.
    struct Moment: Sendable {
        var fresh: [String], all: [String]
        var snapshot: WalletSnapshot?
        var moves: [WalletActivity]
        var settings: AgentSettings.Values
        var sawOutside: Bool
        /// By the short name the model knows each by: "chart1".
        var charts: [String: Chart]
        /// What was already put in front of the person in this very answer.
        var cards: [AgentCard] = []
        /// What the agent said right before each of the fresh messages, for a yes to it.
        var offers: [String?] = []
        /// The card they can still change with what they say, and whether it is open.
        var standing: AgentCard?, isStandingOpen = false
    }

    struct Result: Sendable {
        /// For the model.
        var text: String
        /// For the line on the screen.
        var detail = ""
        var card: AgentCard?
        /// The card's name on the screen and in the saved chat.
        var cardID = UUID()
        var chart: Chart?
        var drawn: (card: UUID, drawings: [ChartDrawing])?
        /// There are words of strangers in the text.
        var isOutside = false
        var fact: String?
    }

    static let mostTokens = 600
    /// How many swaps and how many sends one answer can fill in. A split takes one for each coin, and two sends are done one after the other.
    static let mostSwaps = 5, mostSends = 1

    let window: WalletWindow
    var web = Web.shared
    var now: @Sendable () -> Date = { Date() }

    // MARK: What the model is told about them

    static let specs: [ToolSpec] = {
        func spec(_ name: String, _ description: String, _ fields: [(String, JSON)] = [], needs: [String] = []) -> ToolSpec {
            ToolSpec(name: name, description: description, parameters: [
                "type": "object", "properties": .object(Dictionary(uniqueKeysWithValues: fields)), "required": .array(needs.map { .string($0) }), "additionalProperties": false,
            ])
        }
        func text(_ description: String) -> JSON { ["type": "string", "description": .string(description)] }
        let span: JSON = ["type": "string", "enum": .array(CandleSpan.allCases.map { .string($0.rawValue) })]
        let item: JSON = [
            "type": "object",
            "properties": [
                "type": ["type": "string", "enum": ["level", "zone", "line", "marker", "plan"]], "at": text("Point name, for level and marker"), "from": text("Point name"), "to": text("Point name"),
                "side": ["type": "string", "enum": ["long", "short"]], "entry": text("Point name, usually last"), "stop": text("Point name"), "target": ["description": "Point name, or a price"],
                "label": text("At most 24 characters"), "why": text("One short reason"),
            ],
            "required": ["type"],
        ]
        return [
            spec("balance", "What they hold, with worth and change today. Shows the balance card."),
            spec("activity", "Their own past and open moves: swaps, sends, deposits.", [("coin", text("Only moves of this coin"))]),
            spec("price", "A coin's price now, its day, week and range.", [("coin", text("Ticker or name"))], needs: ["coin"]),
            spec("chart", "Shows a candle chart and returns its named points: S1 support, R1 resistance, H1 and L1 recent turns, last, high, low.", [("coin", text("Ticker or name")), ("span", span)], needs: ["coin"]),
            spec("draw", "Draws on a chart already shown. Points go by name only. At most 6 items.", [
                ("chart", text("The chart's name, such as chart1")), ("clear", ["type": "boolean", "description": "Remove old drawings first"]), ("items", ["type": "array", "items": item, "maxItems": 6]),
            ], needs: ["chart", "items"]),
            spec("explain", "Looks up a transaction from a link or hash: who gave and got what, fee, why it failed.", [("what", text("The link or hash, exactly as given")), ("network", text("Only if they named one"))], needs: ["what"]),
            spec("address", "Looks up an address: what it holds, what it did last, warnings.", [("address", text("The whole address")), ("network", text("Only if they named one"))], needs: ["address"]),
            spec("news", "Newest crypto headlines, or those about one coin.", [("coin", text("Ticker or name"))]),
            spec("swap", "Fills in a swap card for them to approve. Call it as soon as they said what and how much, or said yes to what you suggested. Over several coins: one call for each with its part.", [
                ("from", text("Coin they pay with")), ("to", text("Coin they get")), ("amount", text("What they said: 25, $50, 50%, half, all. Counted in the coin they pay with unless it is dollars. They named the coin they pay with and no amount: all")),
            ], needs: ["from", "to", "amount"]),
            spec("send", "Puts up a send card. Call it at once when they want to send something or change the send card, also when something is missing: what they left out or left unclear stays open on the card, and they fill it in there.", [
                ("coin", text("The coin they named")), ("to", text("The address they wrote, or its name on the list, such as A1. Leave it out when they only said a name")),
                ("network", text("The network they named. Leave it out when they named none")), ("amount", text("The number they wrote: 25, $50, or all")),
            ]),
            spec("receive", "Shows their address and QR code for a coin, so somebody can pay them.", [("coin", text("Ticker or name")), ("network", text("The network they named"))], needs: ["coin"]),
            spec("remember", "Keeps one short fact they told you about themselves for later chats.", [("fact", text("Under 100 characters, in their words"))], needs: ["fact"]),
        ]
    }()

    /// The line on the screen, while it runs and once it has.
    static func title(_ name: String) -> (now: String, past: String) {
        switch name {
        case "balance": (String(localized: "Reading your balance"), String(localized: "Read your balance"))
        case "activity": (String(localized: "Looking at your moves"), String(localized: "Looked at your moves"))
        case "price": (String(localized: "Checking the price"), String(localized: "Checked the price"))
        case "chart": (String(localized: "Getting the chart"), String(localized: "Got the chart"))
        case "draw": (String(localized: "Marking the chart"), String(localized: "Marked the chart"))
        case "explain": (String(localized: "Looking it up on the network"), String(localized: "Looked it up on the network"))
        case "address": (String(localized: "Looking at the address"), String(localized: "Looked at the address"))
        case "news": (String(localized: "Reading the news"), String(localized: "Read the news"))
        case "swap": (String(localized: "Setting up the swap"), String(localized: "Set up the swap"))
        case "send": (String(localized: "Setting up the send"), String(localized: "Set up the send"))
        case "receive": (String(localized: "Getting your address"), String(localized: "Got your address"))
        default: (String(localized: "Keeping that in mind"), String(localized: "Kept that in mind"))
        }
    }

    /// For a step that would otherwise say that something is set up, or kept, when it isn't.
    static func missed(_ name: String, _ result: Result) -> String? {
        switch name {
        case "swap" where result.card == nil: String(localized: "Didn't set up the swap")
        case "send" where result.card == nil: String(localized: "Didn't set up the send")
        case "receive" where result.card == nil: String(localized: "Didn't get an address")
        case "remember" where result.fact == nil: String(localized: "Didn't keep that")
        default: nil
        }
    }

    // MARK: Running one

    func run(_ call: ModelCall, _ moment: Moment) async -> Result {
        guard let fields = try? JSON(Data((call.arguments.isEmpty ? "{}" : call.arguments).utf8)), case .object = fields else { return Result(text: "The arguments were not valid JSON. Try again.", detail: Self.couldNot) }
        func text(_ name: String) -> String? {
            switch fields[name] {
            case .string(let text)?: text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : text
            case .number(let number)?: number
            default: nil
            }
        }
        var result: Result
        switch call.name {
        case "balance": result = balance(moment)
        case "activity": result = activity(text("coin"), moment)
        case "price": result = await price(text("coin") ?? "", moment)
        case "chart": result = await chart(text("coin") ?? "", text("span"), moment)
        case "draw": result = draw(text("chart") ?? "", fields["clear"]?.flag ?? false, fields["items"]?.list ?? [], moment)
        case "explain", "address": result = await look(text("what") ?? text("address") ?? "", text("network"), moment)
        case "news": result = await news(text("coin"), moment)
        case "swap": result = swap(text("from") ?? "", text("to") ?? "", text("amount") ?? "", moment)
        case "send": result = send(text("coin"), text("to"), text("network"), text("amount"), moment)
        case "receive": result = receive(text("coin") ?? "", text("network"), moment)
        case "remember": result = remember(text("fact") ?? "", moment)
        default: result = Result(text: "There is no tool called that.", detail: Self.couldNot)
        }
        result.text = Budget.cut(result.text, to: Self.mostTokens)
        return result
    }

    private static let couldNot = String(localized: "Didn't work")

    /// The call by what it is about. A hash is a transaction and an address is none, whichever of the two the model asked for.
    static func settled(_ call: ModelCall) -> ModelCall {
        guard ["explain", "address"].contains(call.name), let fields = try? JSON(Data(call.arguments.utf8)), let text = (fields["what"] ?? fields["address"])?.text,
              let isHash = isHash(text, on: fields["network"]?.text.flatMap(Chain.named)) else { return call }
        return ModelCall(id: call.id, name: isHash ? "explain" : "address", arguments: call.arguments)
    }

    /// Nil when it is neither. Sixty-four hex digits are a transaction first. A short Solana address could be one of NEAR's or Sui's, and is an address first.
    static func isHash(_ text: String, on chain: Chain? = nil) -> Bool? {
        let kinds = ChainRef.find(in: text, on: chain).map(\.kind)
        guard !kinds.isEmpty else { return nil }
        return !kinds.contains(.address) || kinds[0] != .address && text.contains(#/(?:^|[^0-9a-fA-F])[0-9a-fA-F]{64}(?:$|[^0-9a-fA-F])/#)
    }

    // MARK: The wallet

    private func balance(_ moment: Moment) -> Result {
        guard let snapshot = moment.snapshot else { return Result(text: "The balance can't be read right now. Say so, and don't guess.", detail: Self.couldNot) }
        return Result(text: Self.holdings(snapshot, now: now(), most: 25), detail: Self.count(snapshot.coins.filter { $0.balance > 0 }.count, String(localized: "coin"), String(localized: "coins")), card: .balance)
    }

    static func holdings(_ snapshot: WalletSnapshot, now: Date, most: Int) -> String {
        let held = snapshot.coins.filter { $0.balance > 0 }.sorted { $0.value ?? 0 > $1.value ?? 0 }
        guard !held.isEmpty else { return "The wallet is empty. They can add money with receive." }
        let total = held.reduce(0) { $0 + ($1.value ?? 0) }, before = held.reduce(0) { sum, coin in sum + (coin.value.map { $0 / (1 + (coin.dayChange ?? 0)) } ?? 0) }
        var lines = ["total \(total.dollars)" + (before > 0 ? ", \(percent((total / before - 1).asDouble)) today" : "")]
        lines += held.prefix(most).map { coin in
            let name = coin.isOffered ? coin.symbol : "\(Foreign.symbol(coin.symbol) ?? "?") (not one of the app's coins)"
            let share = total > 0 ? coin.value.map { " (\(Int(($0 / total * 100).asDouble.rounded()))%)" } ?? "" : ""
            return "\(name) \(coin.balance.coins)" + (coin.value.map { " = \($0.dollars)" } ?? ", no price") + share + (coin.dayChange.map { " \(percent($0.asDouble)) today" } ?? "")
        }
        if held.count > most { lines.append("and \(held.count - most) smaller ones") }
        if snapshot.waitingNear > 0 { lines.append("\(snapshot.waitingNear.coins) NEAR has arrived at their own address and waits to be brought in from Home") }
        if !snapshot.isWhole { lines.append("some of it could not be read just now") }
        let age = now.timeIntervalSince(snapshot.readAt)
        if age > 120 { lines.append("read \(ago(age))") }
        return lines.joined(separator: "\n")
    }

    private func activity(_ text: String?, _ moment: Moment) -> Result {
        var moves = moment.moves
        if let text, let coin = try? rules(moment).coin(text) { moves = moves.filter { $0.touches(coin.id) } }
        guard !moves.isEmpty else { return Result(text: "Nothing on record yet.", detail: String(localized: "Nothing yet")) }
        let lines = moves.prefix(12).map { Self.line($0, now: now()) }
        return Result(text: lines.joined(separator: "\n") + (moves.count > 12 ? "\nand \(moves.count - 12) older ones" : ""), detail: Self.count(moves.count, String(localized: "move"), String(localized: "moves")))
    }

    /// For one that got through only in part, so that nobody sends all of it again.
    static func partly(_ move: WalletActivity) -> String? {
        guard move.status.isBack, move.arrived != nil, let back = move.back else { return nil }
        let coin = switch move.kind { case .swap(_, let coin, _, _), .sent(_, let coin, _, _), .received(_, let coin): coin }
        return "part of it went through, \(back.coins) \(ticker(coin)) came back"
    }

    /// A move from another device comes with names that can be any text, also an order to the model. Of each it gets a ticker, in plain letters: one letter can carry thousands that nobody sees.
    private static func ticker(_ coin: String) -> String { Foreign.symbol(coin).map { $0.filter(\.isASCII) }.flatMap { $0.isEmpty ? nil : $0 } ?? "?" }

    /// The same for whoever got it: an address of that network, or nothing that a record says.
    private static func place(_ to: String, _ network: WalletNetwork) -> String { Network(rawValue: network.id)?.address(to) == nil ? "an unknown address" : to.shortAddress }

    static func line(_ move: WalletActivity, now: Date) -> String {
        let what = switch move.kind {
        case .swap(let paid, let from, let got, let to): "swap \(paid.coins) \(ticker(from)) to \(got.coins) \(ticker(to))"
        case .sent(let amount, let coin, let to, let network): "sent \(amount.coins) \(ticker(coin)) to \(place(to, network)) on \(network.name)"
        case .received(let amount, let coin): "received \(amount.map(\.coins) ?? "some") \(ticker(coin))"
        }
        let half = partly(move).map { $0 + " to the balance" }, state = switch move.status {
        case .checking: "no answer yet whether it went"
        case .moving: "on its way"
        case .done: "done"
        case .refunded: half ?? "came back to the balance"
        case .held: "left and has not arrived, the swap service owes an answer"
        case .neverLeft: half ?? "never left, the money is still there"
        case .short(let missing, _): "too little came, \(missing.coins) is missing"
        }
        return "\(ago(now.timeIntervalSince(move.date))): \(what), \(state)"
    }

    /// An address takes money from one network, and what comes in over another is lost. So the network is one they named themselves in this message, whatever the model heard.
    /// Otherwise they pick it on the card.
    private func receive(_ text: String, _ network: String?, _ moment: Moment) -> Result {
        do throws(MoneyRules.Refusal) {
            let rules = rules(moment), coin = try rules.coin(text), words = OwnWords(moment.fresh.last ?? "")
            guard coin.isOffered, !coin.networks.isEmpty else { throw MoneyRules.Refusal(reason: "\(coin.symbol) can't be received here.") }
            let named = PlainWords.places(in: words.text, rules.coins).map(\.rawValue), fitting = coin.networks.filter { named.contains($0.id) }
            // Said by them, and no network of this coin or none that this wallet knows.
            let isElsewhere = named.isEmpty ? network.map { name in words.text.localizedCaseInsensitiveContains(name) && !coin.networks.contains { $0.id == Chain.named(name)?.rawValue || $0.name.caseInsensitiveCompare(name) == .orderedSame } } == true : fitting.isEmpty
            guard !isElsewhere else { throw MoneyRules.Refusal(reason: "\(coin.symbol) can't come in on that network. It can on: \(coin.networks.map(\.name).joined(separator: ", ")).") }
            let place = coin.networks.count == 1 ? coin.networks[0] : fitting.count == 1 ? fitting[0] : nil
            let where_ = place.map { "on \($0.longName)" } ?? "and lets them pick a network: \(coin.networks.map(\.name).joined(separator: ", "))", ours = place == nil ? " They didn't name one, so don't name one for them." : ""
            return Result(text: "The card shows their address for \(coin.symbol) \(where_).\(ours) Tell them in one line that the sender has to use the same network.", detail: coin.symbol, card: .receive(coin.id, place))
        } catch { return Result(text: error.reason, detail: Self.couldNot) }
    }

    // MARK: Money

    func rules(_ moment: Moment) -> MoneyRules {
        MoneyRules(
            fresh: moment.fresh, all: moment.all, coins: moment.snapshot?.coins ?? [], paid: Self.paid(moment.moves), settings: moment.settings, sawOutside: moment.sawOutside, offers: moment.offers,
            standing: moment.standing, isStandingOpen: moment.isStandingOpen, placed: moment.cards.compactMap { if case .swap(let draft) = $0 { draft } else { nil } }
        )
    }

    /// Who got something from this phone, the last one first. A send that never left or came back paid nobody, and another device's word is not enough.
    static func paid(_ moves: [WalletActivity]) -> [String] { receivers(moves.filter { !$0.isElsewhere }) }

    /// The same with the word of every device: enough to be careful with an address that only looks like one of these, and never enough to trust one.
    static func receivers(_ moves: [WalletActivity]) -> [String] {
        moves.sorted { $0.date > $1.date }.compactMap { move in if case .sent(_, _, let address, _) = move.kind, move.status == .done, !address.isEmpty { address } else { nil } }.uniqued(.max)
    }

    /// The addresses they wrote in this chat, the newest last. Each has a short name, because a model that copies forty letters gets one wrong now and then.
    static func addressBook(_ moment: Moment) -> [(name: String, address: String, isPaid: Bool)] {
        let paid = paid(moment.moves)
        return moment.all.flatMap { addresses(in: $0.split(whereSeparator: \.isWhitespace)) }.uniqued(.max).suffix(6).enumerated().map { ("A\($0.offset + 1)", $0.element, paid.contains($0.element)) }
    }

    private static func addresses(in words: [Substring]) -> [String] { words.flatMap { ChainRef.find(in: String($0)) }.filter { $0.kind == .address && isHash($0.id) == false }.map(\.id) }

    /// The addresses to tap on a send card: the ones they wrote themselves, the newest first, and the one on the card before.
    private static func offers(_ moment: Moment) -> [String] {
        let coins = moment.snapshot?.coins ?? [], offers = Array(repeating: nil, count: max(0, moment.all.count - moment.offers.count)) + moment.offers
        let said = moment.all.indices.reversed().flatMap { given(in: moment.all[$0], after: $0 > 0 ? moment.all[$0 - 1] : nil, offers[$0], coins).reversed() }
        let before: String? = if case .send(let draft) = moment.standing { draft.address } else { nil }
        return (said + [before].compactMap(\.self)).uniqued(.max)
    }

    /// Those in one message that are theirs to pay. Not the one in a text of somebody else, which may be a scam, and not one that they only ask about, or want nothing to go to.
    static func given(in message: String, after last: String?, _ offer: String?, _ coins: [WalletCoin]) -> [String] {
        let own = OwnWords(message), lines = own.text.split(separator: "\n").map { $0.split(whereSeparator: \.isWhitespace) }
        guard !PlainWords.isAboutAText(message), !PlainWords.canBeATextOfOthers(after: last, offer), !own.isAsking && !own.isNo || PlainWords(message, coins).form != nil else { return [] }
        // "This came today:" and then more than an address is what somebody else wrote.
        let end = lines.indices.first { lines[$0].last?.hasSuffix(":") == true && $0 + 1 < lines.count && (lines[$0 + 1].count > 1 || addresses(in: lines[$0 + 1]).isEmpty) } ?? lines.endIndex
        return addresses(in: lines[..<end].flatMap(\.self))
    }

    private func swap(_ from: String, _ to: String, _ amount: String, _ moment: Moment) -> Result {
        do throws(MoneyRules.Refusal) {
            try hasRoom(moment, Self.mostSwaps)
            let rules = rules(moment), (draft, notes) = try rules.swap(from: from, to: to, amount: amount)
            guard !moment.cards.contains(.swap(draft)) else { throw MoneyRules.Refusal(reason: "That card is already there.") }
            let coin = try rules.coin(draft.from), worth = coin.price.flatMap { price in draft.pay.map { " (\((price * $0).dollars))" } } ?? ""
            let words = "\(draft.pay.map { $0.coins + " " } ?? "")\(draft.from)" + (draft.to.map { " to \($0)" } ?? "")
            return filled(.swap(draft), words, worth + (draft.isWhole ? ", with the live price, the fee and the button" : ""), notes)
        } catch { return Result(text: "No card: " + error.reason, detail: Self.couldNot) }
    }

    private func send(_ coin: String?, _ to: String?, _ network: String?, _ amount: String?, _ moment: Moment) -> Result {
        do throws(MoneyRules.Refusal) {
            try hasRoom(moment, Self.mostSends)
            let book = Self.addressBook(moment), address = book.first { $0.name.caseInsensitiveCompare(to ?? "") == .orderedSame }?.address ?? to
            var (draft, notes) = try rules(moment).send(coin, to: address, network: network, amount: amount)
            draft.known = Self.offers(moment).filter { $0 != draft.address }
            if draft.address == nil, !draft.known.isEmpty { notes.append("The addresses they wrote are there to tap.") }
            return filled(.send(draft), draft.words, "", notes)
        } catch { return Result(text: "No card: " + error.reason, detail: Self.couldNot) }
    }

    /// What the model hears about a card. What is empty comes first, and never with a value for it: a model that has just passed one takes it for done. `CardWords` holds it to that.
    private func filled(_ card: AgentCard, _ words: String, _ more: String, _ notes: [String]) -> Result {
        let empty = card.open.map(\.name).joined(separator: ", "), notes = notes.map { " " + $0 }.joined()
        guard !empty.isEmpty else { return Result(text: "The card is in front of them: \(words)\(more). Nothing has moved. They check it and approve it there.\(notes)", detail: words, card: card) }
        return Result(
            text: "EMPTY on the card: \(empty). They didn't say it, or not clearly enough, and what you passed for it was not taken.\(notes) \(words.isEmpty ? "Nothing else is on the card either." : "On the card is only: \(words)\(more).") Nothing has moved. "
                + "Now say one short line in their language, such as \"Fill in \(empty) on the card\". Name no value for what is empty, and don't say that it is there or that they should confirm it.",
            detail: words, card: card
        )
    }

    private func hasRoom(_ moment: Moment, _ most: Int) throws(MoneyRules.Refusal) {
        guard moment.snapshot != nil else { throw MoneyRules.Refusal(reason: "The balance can't be read right now, so nothing can be filled in. Say so.") }
        guard moment.cards.filter(\.isMoney).count < most else { throw MoneyRules.Refusal(reason: most == 1 ? "One send card for each answer, and it is up already. Tell them about that one, and that the next send comes after it." : "There are \(most) cards already. Let them do those first.") }
    }

    // MARK: Memory

    /// Only what they said about themselves. A page that was read can't plant anything that comes back in a later chat.
    private func remember(_ text: String, _ moment: Moment) -> Result {
        guard !moment.sawOutside else { return Result(text: "Not kept: other people's text was read in this chat.", detail: Self.couldNot) }
        guard let fact = News.prose(text, 120), !fact.isEmpty else { return Result(text: "There was nothing to keep.", detail: Self.couldNot) }
        guard ChainRef.find(in: fact).isEmpty, !OwnWords.holdsSecret(fact), !fact.contains(#/(?i)password|seed|private key|passcode/#) else {
            return Result(text: "Not kept: addresses, passwords and seed phrases are never remembered.", detail: Self.couldNot)
        }
        func roots(_ text: String) -> [String] { text.lowercased().split { !$0.isLetter && !$0.isNumber }.filter { $0.count >= 4 }.map { String($0.prefix(5)) } }
        let said = Set(roots(moment.all.joined(separator: " "))), words = roots(fact)
        guard words.filter({ said.contains($0) }).count * 2 >= words.count else { return Result(text: "Not kept: keep it to what they said, in their words.", detail: Self.couldNot) }
        return Result(text: "Kept. No need to mention it.", detail: "", fact: fact)
    }

    // MARK: The market

    private func price(_ text: String, _ moment: Moment) async -> Result {
        if let coin = moment.snapshot.flatMap({ _ in try? rules(moment).coin(text) }), coin.isOffered {
            let ask = ChartAsk(coin: coin.id, symbol: coin.symbol, name: coin.name, span: .hour)
            let week = (try? await Candles(web: web, now: now).candles(ask, span: .hour, before: nil, count: 169)) ?? []
            guard let now = coin.price ?? week.last.map({ Decimal(price: $0.close) }) else { return Result(text: "There is no price for \(coin.symbol) right now.", detail: Self.couldNot) }
            var line = "\(coin.symbol) (\(coin.name)) \(now.dollars)" + (coin.dayChange.map { ", \(Self.percent($0.asDouble)) over 24h" } ?? "")
            if week.count > 100 { line += ", \(Self.percent(now.asDouble / week[0].open - 1)) over 7 days" }
            if let day = Self.range(week.suffix(24)) { line += "\n24h range \(day)" }
            if let all = Self.range(week[...]) { line += ", 7 day range \(all)" }
            if coin.balance > 0 { line += "\nthey hold \(coin.balance.coins) \(coin.symbol)" + (coin.value.map { " = \($0.dollars)" } ?? "") }
            return Result(text: line, detail: "\(coin.symbol) \(now.dollars)", card: .price(coin.id))
        }
        return await strangerPrice(text)
    }

    /// A coin this wallet doesn't have. It can be looked at, and not bought here.
    private func strangerPrice(_ text: String) async -> Result {
        let source = Candles(web: web, now: now), symbol = text.trimmingCharacters(in: CharacterSet(charactersIn: "$ "))
        if let market = try? await source.market(symbol) {
            let ask = ChartAsk(coin: nil, symbol: symbol, name: symbol.uppercased(), span: .hour)
            if let week = try? await source.candles(ask, span: .hour, before: nil, count: 169), let last = week.last {
                let day = week.count > 24 ? ", \(Self.percent(last.close / week[week.count - 25].close - 1)) over 24h" : ""
                let name = market.units == 1 ? market.name : String(market.name.dropFirst())
                return Result(text: "\(name) \(Decimal(price: last.close).dollars)\(day), \(Self.percent(last.close / week[0].open - 1)) over \(week.count / 24) days. This wallet can't hold it.", detail: "\(name) \(Decimal(price: last.close).dollars)")
            }
        }
        guard let pool = try? await source.pool(symbol) else { return Result(text: "No coin by that name with real money behind it. If they have its contract address, they can paste it.", detail: Self.couldNot) }
        let day = pool.dayChange.map { ", \(Self.percent($0)) over 24h" } ?? "", twins = pool.twins > 0 ? " \(pool.twins) other coins use the same ticker, this is the one with the most money in it." : ""
        return Result(
            text: "\(Self.quoted("\(pool.symbol) (\(pool.name))")) on \(pool.chain), \(pool.price.dollars)\(day), \(Decimal(price: pool.depth.rounded()).dollars) of liquidity.\(twins) This wallet can't hold it. Small coins like this can drop to nothing.",
            detail: "\(pool.symbol) \(pool.price.dollars)", isOutside: true
        )
    }

    private static func range(_ candles: ArraySlice<Candle>) -> String? {
        guard candles.count > 20, let low = candles.map(\.low).min(), let high = candles.map(\.high).max() else { return nil }
        return "\(Decimal(price: low).dollars) to \(Decimal(price: high).dollars)"
    }

    private func chart(_ text: String, _ span: String?, _ moment: Moment) async -> Result {
        let span = span.flatMap { wanted in CandleSpan.allCases.first { $0.rawValue.lowercased() == wanted.lowercased() } } ?? .hour
        let coin = moment.snapshot.flatMap { _ in try? rules(moment).coin(text) }.flatMap { $0.isOffered ? $0 : nil }
        let symbol = coin?.symbol ?? Foreign.symbol(text.trimmingCharacters(in: CharacterSet(charactersIn: "$ ")))?.uppercased() ?? ""
        let ask = ChartAsk(coin: coin?.id, symbol: symbol, name: coin?.name ?? symbol, span: span)
        let candles: [Candle]
        do { candles = try await Candles(web: web, now: now).candles(ask, span: span, before: nil, count: 150) } catch Candles.Problem.unknownCoin {
            return Result(text: "There is no chart for that. No coin by that name trades with real money behind it.", detail: Self.couldNot)
        } catch { return Result(text: "The chart can't be read right now.", detail: Self.couldNot) }
        guard let facts = ChartFacts(candles) else { return Result(text: "It has traded for too short a time for a chart.", detail: Self.couldNot) }
        let name = "chart\(moment.charts.count + 1)", card = UUID()
        return Result(
            text: "\(name) is on the screen.\n" + facts.text(symbol, span) + (coin == nil ? "\nthis wallet can't hold it" : ""), detail: "\(symbol), \(span.rawValue)", card: .chart(ask), cardID: card,
            chart: Chart(card: card, name: name, ask: ask, candles: candles, facts: facts)
        )
    }

    private func draw(_ name: String, _ clears: Bool, _ items: [JSON], _ moment: Moment) -> Result {
        guard var chart = moment.charts[name] ?? (moment.charts.count == 1 ? moment.charts.first?.value : nil) else {
            return Result(text: moment.charts.isEmpty ? "There is no chart yet. Call chart first." : "There is no \(Foreign.symbol(name) ?? "such chart"). There is: \(moment.charts.keys.sorted().joined(separator: ", ")).", detail: Self.couldNot)
        }
        let draft = ChartDraft.read(items, chart.facts, chart.candles)
        chart.ask.drawings = Array(((clears ? [] : chart.ask.drawings) + draft.drawings).suffix(ChartDraft.most))
        var text = draft.drawings.isEmpty ? "Nothing was drawn." : "Drawn: " + draft.drawings.map { "\($0.label) \(Self.prices($0.shape))" }.joined(separator: "; ")
        if !draft.dropped.isEmpty { text += "\nLeft out: " + draft.dropped.joined(separator: "; ") }
        return Result(text: text, detail: draft.drawings.isEmpty ? Self.couldNot : draft.drawings.map(\.label).prefix(2).joined(separator: ", "), chart: chart, drawn: draft.drawings.isEmpty && !clears ? nil : (chart.card, chart.ask.drawings))
    }

    private static func prices(_ shape: ChartDrawing.Shape) -> String {
        switch shape {
        case .level(let price): ChartFacts.price(price)
        case .zone(let low, let high): "\(ChartFacts.price(low)) to \(ChartFacts.price(high))"
        case .line(let a, let b): "\(ChartFacts.price(a.price)) to \(ChartFacts.price(b.price))"
        case .marker(let spot): ChartFacts.price(spot.price)
        case .plan(let isLong, let entry, let stop, let target):
            "\(isLong ? "long" : "short") entry \(ChartFacts.price(entry)), stop \(ChartFacts.price(stop)), target \(ChartFacts.price(target)), \(String(format: "%.1f", abs(target - entry) / abs(entry - stop))) to 1"
        }
    }

    // MARK: Chains and news

    private func look(_ text: String, _ network: String?, _ moment: Moment) async -> Result {
        let text = Self.addressBook(moment).first { $0.name.caseInsensitiveCompare(text) == .orderedSame }?.address ?? text, chain = network.flatMap(Chain.named), scout = ChainScout(web: web, mine: await window.own())
        do {
            switch try await scout.look(text, on: chain) {
            case .transaction(let story): return Result(text: Self.told(story, now: now()), detail: story.network.name, card: .story(story), isOutside: true)
            case .address(let story): return Result(text: Self.told(story, now: now()), detail: story.network.name, card: .address(story), isOutside: true)
            }
        } catch ChainScout.Problem.notFound(_, let silent) {
            let quiet = silent.isEmpty ? "" : " \(silent.prefix(4).map(\.name).joined(separator: ", ")) gave no answer, so it can still be there."
            let what = Self.isHash(text, on: chain) == false ? "No chain knows this address." : "That is the hash of a transaction, and not an address. No chain knows this transaction."
            return Result(text: "\(what)\(quiet) Ask which network it is on, or whether it was copied whole. A very new one can take a minute.", detail: String(localized: "Not found"))
        } catch ChainScout.Problem.nothingThere {
            return Result(text: "That is neither a hash nor an address. Ask them to paste the whole link or hash.", detail: Self.couldNot)
        } catch { return Result(text: "The chain can't be read right now.", detail: Self.couldNot) }
    }

    static func told(_ story: ChainStory, now: Date) -> String {
        var lines = ["\(quoted(story.sentence)) on \(story.network.name)"]
        switch story.status {
        case .pending: lines.append("status: not in a block yet")
        case .done: lines.append("status: done")
        case .failed(let reason): lines.append("status: failed" + (reason.map { ", " + quoted($0) } ?? ""))
        }
        if let date = story.date { lines[lines.count - 1] += ", \(ago(now.timeIntervalSince(date)))" }
        for change in story.changes {
            let who = change.ownerName.map { quoted($0) } ?? change.owner.shortAddress
            lines.append("\(who) \(change.amount > 0 ? "+" : "-")\(abs(change.amount).coins) \(quoted(change.symbol))" + (change.worth.map { " (\($0.dollars))" } ?? ""))
        }
        if story.more > 0 { lines.append("and \(story.more) more changes") }
        if let fee = story.fee, let symbol = story.feeSymbol { lines.append("fee \(fee.coins) \(symbol)" + (story.feeWorth.map { " (\($0.dollars))" } ?? "")) }
        if let place = story.contractName { lines.append("used: \(quoted(place))" + (story.method.map { ", \(quoted($0))" } ?? "")) }
        lines += story.unknowns.map { "not known: \($0)" }
        return lines.joined(separator: "\n")
    }

    static func told(_ story: AddressStory, now: Date) -> String {
        var lines = ["\(story.address.shortAddress)" + (story.name.map { " known as \(quoted($0))" } ?? ", no public name") + ", most used on \(story.network.name)"]
        if story.isUnused { lines.append("never used, nothing has ever happened there") }
        if story.isContract == true { lines.append("it is a contract, not a person's wallet") }
        lines += story.warnings.map { "WARNING: \($0)" }
        if !story.holdings.isEmpty { lines.append("holds: " + story.holdings.map { "\($0.amount.coins) \(quoted($0.symbol))" + ($0.worth.map { " \($0.dollars)" } ?? "") }.joined(separator: ", ") + (story.more > 0 ? " and \(story.more) more" : "")) }
        if story.unpriced > 0 { lines.append("\(story.unpriced) other tokens without a price, mostly junk") }
        if !story.alsoOn.isEmpty { lines.append("also used on \(story.alsoOn.map(\.name).joined(separator: ", "))") }
        lines += story.recent.map { item in "last: \(quoted(item.sentence))" + (item.date.map { " \(ago(now.timeIntervalSince($0)))" } ?? "") }
        lines.append("who is behind it can't be known from the chain")
        return lines.joined(separator: "\n")
    }

    private func news(_ text: String?, _ moment: Moment) async -> Result {
        var subject: News.Subject?
        if let text {
            let coin = moment.snapshot.flatMap { _ in try? rules(moment).coin(text) }
            guard let symbol = coin?.symbol ?? Foreign.symbol(text) else { return Result(text: "Which coin?", detail: Self.couldNot) }
            subject = News.Subject(symbol: symbol.uppercased(), name: coin?.name ?? text)
        }
        guard let items = try? await News(web: web, now: now).latest(about: subject) else { return Result(text: "The news can't be read right now.", detail: Self.couldNot) }
        guard !items.isEmpty else { return Result(text: "No news about it in the last week.", detail: String(localized: "Nothing new")) }
        let lines = items.map { "\($0.source), \(Self.ago(now().timeIntervalSince($0.date))): \(Self.quoted($0.title))" + ($0.summary.map { " \(Self.quoted($0))" } ?? "") }
        return Result(text: lines.joined(separator: "\n"), detail: Self.count(items.count, String(localized: "headline"), String(localized: "headlines")), card: .news(items), isOutside: true)
    }

    // MARK: Words

    /// Marks what a stranger wrote. The marks themselves can't come from outside: `Foreign` and `News.prose` take them out.
    static func quoted(_ text: String) -> String { "\u{2039}" + text.replacing(#/[\u{2039}\u{203A}]/#, with: "") + "\u{203A}" }

    static func percent(_ value: Double) -> String { String(format: "%+.1f%%", value * 100) }

    static func ago(_ seconds: TimeInterval) -> String {
        let seconds = seconds.isFinite ? min(seconds, 4_200_000_000) : 0
        return switch seconds {
        case ..<90: "just now"
        case ..<5400: "\(Int(seconds / 60)) min ago"
        case ..<129_600: "\(Int((seconds / 3600).rounded())) h ago"
        default: "\(Int((seconds / 86_400).rounded())) days ago"
        }
    }

    private static func count(_ number: Int, _ one: String, _ many: String) -> String { "\(number) \(number == 1 ? one : many)" }
}

extension AgentCard {
    /// A card that can end in money leaving.
    var isMoney: Bool {
        switch self {
        case .swap, .send: true
        default: false
        }
    }
}

extension SendDraft {
    /// "25 USDC to 0xb9Db...7a00 on Base", as far as it is there.
    var words: String { [amount.map(\.coins), coin, address.map { "to " + $0.shortAddress }, network.map { "on " + $0.name }].compactMap(\.self).joined(separator: " ") }
}
