#if DEBUG
import SwiftUI

/// Canned answers that fit the sample wallet, so the chat can be built and tested without an agent behind it.
/// `-say <words>` opens the agent and says them at once. The first known word picks the answer: make it (which changes the
/// card before), also (which doesn't), swap, "swap long" (long amounts), send, "send without coin, amount, address and network" for a card with those parts open, swap without, receive, balance, changed, price, chart, draw, story, pending, failed, address, news, nonews, long, markdown, code, stock,
/// offline, busy, limit, private, silent. `-candles slow`, `none` or `old` are the states of a chart that go wrong.
@MainActor
@Observable
final class SampleBrain: AgentBrain {
    let isFast: Bool
    let settings = AgentSettings(defaults: UserDefaults(suiteName: "sample")!)
    private(set) var facts = ["You buy ETH every Friday.", "You keep about $500 in dollars for rent."]
    /// What it was told, for the tests.
    private(set) var log: [String] = []
    @ObservationIgnored private var lastChart: UUID?
    @ObservationIgnored private var lastMove: UUID?

    /// `-ask-first`: nobody has said yes to it yet, as in a wallet that was just made.
    init(isFast: Bool, isAgreed: Bool = true) {
        self.isFast = isFast
        settings.isAgreed = isAgreed
    }

    func warmUp() { log.append("warm") }
    func noted(_ outcome: AgentCardOutcome, on card: UUID, in chat: UUID) {
        log.append("noted \(outcome)")
        UserDefaults(suiteName: "sample")?.set(log.suffix(40).joined(separator: "\n"), forKey: "brain")
    }
    func changed(_ card: AgentCard, _ id: UUID, in chat: UUID) {
        guard case .send(let draft) = card else { return }
        log.append("changed \(draft.words)")
        UserDefaults(suiteName: "sample")?.set(log.suffix(40).joined(separator: "\n"), forKey: "brain")
    }
    func rewind(_ chat: UUID, turns: Int) { log.append("rewind \(turns)") }
    func forget(_ chat: UUID) { log.append("forget") }
    func keep(_ chat: UUID, name: String?, isPinned: Bool) { log.append("keep \(name ?? "-") \(isPinned)") }
    func forget(fact: String) { facts.removeAll { $0 == fact } }
    func forgetChats() { log.append("forget chats") }
    /// `-saved` brings back a chat from before the app was closed, with a card of every outcome.
    func saved() async -> [SavedChat] {
        guard CommandLine.arguments.contains("-saved") else { return [] }
        let solana = SampleData.coins.first { $0.id == "sol" }!.networks[0], then = Date.now.addingTimeInterval(-5 * 3600)
        func swap(_ from: WalletCoin.ID, _ to: WalletCoin.ID, _ pay: Decimal) -> AgentCard { .swap(.init(from: from, to: to, pay: pay, slippage: 0.005)) }
        func turns(_ question: String, _ answer: String, _ card: AgentCard, _ outcome: AgentCardOutcome?) -> [SavedChat.Turn] {
            [.init(isMine: true, text: question, date: then), .init(isMine: false, text: answer, date: then, cards: [.init(id: UUID(), card: card, outcome: outcome)])]
        }
        return [SavedChat(id: UUID(), turns:
            turns("Buy Bitcoin for $1,200", "Here it is.", swap("usdc", "btc", 1200), .approved("a2"))
                + turns("And some ETH", "Half of that?", swap("usdc", "eth", 600), .declined)
                + turns("Send 1.5 SOL to my other wallet", "To the address you used before.", .send(.init(coin: "sol", network: solana, address: SampleData.address(on: solana), amount: 1.5)), .failed)
                + turns("Swap half my SOL to USDC", "Here's half of it.", swap("sol", "usdc", 4.206), nil)
        )]
    }
    func forgetEverything() {
        log.append("forget everything")
        facts = []
        settings.reset()
    }

    private enum Beat { case wait(Double), step(String, String, String), say(String), card(AgentCard), draw([ChartDrawing]), trouble(AgentTrouble) }

    func answer(_ text: String, in chat: UUID) -> AsyncStream<AgentSignal> {
        let beats = beats(for: text.lowercased()), pace = isFast ? 0.1 : 1.0
        return AsyncStream { stream in
            let task = Task {
                func wait(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds * pace)) }
                await wait(0.6)
                for beat in beats {
                    if Task.isCancelled { break }
                    switch beat {
                    case .wait(let seconds): await wait(seconds)
                    case .step(let title, let past, let detail):
                        let id = UUID()
                        stream.yield(.began(id: id, title: title, past: past))
                        await wait(1)
                        stream.yield(.finished(id: id, detail: detail))
                        await wait(0.15)
                    case .say(let words):
                        // In uneven lumps, the way a network brings them.
                        var rest = Substring(words), size = 3
                        while !rest.isEmpty, !Task.isCancelled {
                            stream.yield(.text(String(rest.prefix(size))))
                            rest = rest.dropFirst(size)
                            size = size * 7 % 23 + 3
                            await wait(0.06)
                        }
                    case .card(let card):
                        let id = UUID()
                        if case .chart = card { lastChart = id }
                        let replaces = text.lowercased().contains("make it") ? [lastMove].compactMap(\.self) : []
                        if card.isMoney { lastMove = id }
                        stream.yield(.card(id: id, card, replaces: replaces))
                        await wait(0.2)
                    case .draw(let drawings): if let lastChart { stream.yield(.draw(on: lastChart, drawings)) }
                    case .trouble(let trouble): stream.yield(.trouble(trouble))
                    }
                }
                stream.finish()
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }

    /// 25 USDC on Base to somebody, apart from what the words name. `-paid` adds a send to that address that arrived, and one to somebody else.
    private func open(_ text: String) -> AgentCard {
        let all = text.contains("anything"), usdc = SampleData.coins.first { $0.id == "usdc" }!, home = SampleData.address(on: usdc.networks[0])
        func has(_ part: String) -> Bool { !all && !text.contains(part) }
        return .send(.init(coin: has("coin") ? "usdc" : nil, network: has("network") ? usdc.networks[0] : nil, address: has("address") ? home : nil, amount: has("amount") ? 25 : nil, known: has("address") || all ? [] : [home]))
    }

    private static let balance = Beat.step("Reading your balance", "Read your balance", "9 coins")

    private func beats(for text: String) -> [Beat] {
        func has(_ words: String...) -> Bool { words.contains { text.contains($0) } }
        let solana = SampleData.coins.first { $0.id == "sol" }!.networks[0]
        if has("silent") { return [.wait(60)] }
        if has("offline") { return [.trouble(.offline)] }
        if has("busy") { return [.say("Let me look at "), .trouble(.busy)] }
        if has("limit") { return [.trouble(.dailyLimit(until: .now.addingTimeInterval(7 * 3600)))] }
        if has("private") { return [.trouble(.notPrivate)] }
        if has("make it", "also") { return [.say("Two it is."), .card(.swap(.init(from: "sol", to: has("also") ? "btc" : "usdc", pay: 2, slippage: 0.005)))] }
        if has("swap without") { return [.say("Your card is up. Fill in what's open."), .card(.swap(.init(from: "usdc", to: has("coin") ? nil : "eth", pay: has("amount") ? nil : 100)))] }
        // Every unit of ETH into a coin worth millionths of a dollar, and the most digits a field takes.
        if has("swap long") { return [.card(.swap(.init(from: "eth", to: "pepe", pay: SampleData.balances["eth"]!, slippage: 0.005))), .card(.swap(.init(from: "pepe", to: "btc", pay: Decimal(string: "1249999.12345678")!, slippage: 0.005)))] }
        if has("swap all", "too much") { return [.say("Here's all of it and then some."), .card(.swap(.init(from: "sol", to: "usdc", pay: 20, slippage: 0.005)))] }
        if has("tiny") { return [.card(.swap(.init(from: "sol", to: "usdc", pay: Decimal(string: "0.001")!, slippage: 0.005)))] }
        if has("swap") {
            return [
                .step("Reading your balance", "Read your balance", "You have 8.412 SOL"),
                .say("Here's half of your SOL. The price holds for half a minute and renews itself."), .card(.swap(.init(from: "sol", to: "usdc", pay: Decimal(string: "4.206")!, slippage: 0.005))),
            ]
        }
        if has("misfit") { return [.card(.send(.init(coin: "btc", address: SampleData.address(on: solana), amount: Decimal(string: "0.01")!)))] }
        if has("without") { return [.say("Your card is up. Fill in what's open."), .card(open(text))] }
        if has("send") {
            return [.say("Here it is. Check the address before you approve."), .card(.send(.init(coin: "sol", network: solana, address: SampleData.address(on: solana), amount: Decimal(string: "1.5")!)))]
        }
        if has("receive near") { return [.card(.receive("near", nil))] }
        if has("receive btc") { return [.say("This address works once, for a day."), .card(.receive("btc", nil))] }
        if has("receive") { return [.say("Pick the network your friend sends from."), .card(.receive("usdc", nil))] }
        if has("markdown") { return [.say(Self.markdown)] }
        if has("own", "have", "balance") { return [Self.balance, .say("Most of it is in Bitcoin and Ethereum."), .card(.balance)] }
        if has("changed", "today") {
            return [
                Self.balance, .step("Looking at prices", "Looked at prices", "Against this time yesterday"),
                .say("You're up **$160.36** since yesterday.\n\n- **ZEC** did the most, up 5.41%\n- **BTC** is up 2.14%\n- **DOGE** fell 3.08%\n\nNothing here needs you today."),
            ]
        }
        if has("price") { return [.say("Bitcoin is up a little today."), .card(.price("btc"))] }
        if has("draw", "chart") {
            let ask = ChartAsk(coin: "btc", symbol: "BTC", name: "Bitcoin", span: .hour)
            let start: [Beat] = [.step("Looking at the chart", "Looked at the chart", "300 hours of Bitcoin")]
            guard has("draw") else { return start + [.say("Bitcoin by the hour. Drag it, pinch it, or hold a candle."), .card(.chart(ask))] }
            return start + [.card(.chart(ask)), .wait(1.2), .draw(SampleCandles.drawings(for: ask)), .say("Buyers stepped in twice at the same price. I'd wait for a close over the line at the top. **Why** has a reason for every mark.")]
        }
        if has("pending") { return [.step("Looking on Ethereum", "Looked on Ethereum", "Not in a block yet"), .card(.story(SampleStories.pending))] }
        if has("failed") { return [.step("Looking on Ethereum", "Looked on Ethereum", "Found it"), .card(.story(SampleStories.failed))] }
        if has("story", "transaction") { return [.step("Looking on Ethereum", "Looked on Ethereum", "Found it"), .say("A plain swap, and it went through."), .card(.story(SampleStories.swap))] }
        if has("address") { return [.step("Looking at the address", "Looked at the address", "4 coins"), .card(.address(SampleStories.address))] }
        if has("nonews") { return [.card(.news([]))] }
        if has("news") { return [.step("Reading the news", "Read the news", "6 sources"), .say("Three things people talk about today."), .card(.news(SampleStories.news))] }
        if has("code", "table") { return [.say(Self.code)] }
        if has("stock") { return [.say("**Short answer:** no, and "), .wait(3), .say("here is why.")] }
        if has("long", "explain") { return [.say(Self.long)] }
        return [.say("This is a preview, so I only know a few answers. Try *What do I own right now?* or *Swap half my SOL to USDC*.")]
    }

    static let markdown = """
    Buying a bit each week is called **dollar cost averaging**. You buy for the same amount every time, *whatever* the price is.

    ## How it works
    1. Pick an amount you won't miss, such as **$25**
    2. Pick a day
    3. Do it every week, also when the price falls

    A `limit` on how much you put in helps. [Read more](https://example.com) when you like.

    | Week | Price | You get |
    |---|---|---|
    | 1 | $97,000 | 0.000257 BTC |
    | 2 | $91,000 | 0.000274 BTC |
    | 3 | $99,500 | 0.000251 BTC |

    That evens out the price you pay.
    """

    static let code = """
    Here is what the transaction carries:

    ```json
    {"method": "swapExactTokensForTokens", "amountIn": "1200000000", "amountOutMin": "309000000000000000", "deadline": 1766102400}
    ```

    Nothing in it can take more than you approved.
    """

    static let long = (1...6).map { part in
        """
        ## Part \(part)
        Prices move for **many reasons** at once, and nobody can tell you which one it was. What you can do is decide beforehand how much you are ready to lose, and stick to that number when it is loud out there.

        - Split a buy into **four parts** and spread them over a month
        - Take some out when you have **doubled** it
        - Keep what you need this year in dollars

        None of this is a promise. It only keeps one bad day from deciding everything.
        """
    }.joined(separator: "\n\n")

    static var chats: [ChatThread] {
        func chat(_ title: String, _ hoursAgo: Double, _ ask: String, _ answer: String, isPinned: Bool = false) -> ChatThread {
            ChatThread(title: title, date: .now.addingTimeInterval(-hoursAgo * 3600), isPinned: isPinned, turns: [Turn(ask, answer: Answer(answer))])
        }
        return [
            chat("Monthly ETH plan", 70, "How much ETH can I buy each month with $200?", "At today's price, $200 gets you about **0.0585 ETH**, before a fee of around $0.50.", isPinned: true),
            chat("Why did SOL drop?", 0.4, "Why is my SOL down?", "SOL is down 1.6% since yesterday. Most big coins moved less than that."),
            chat("Moving USDC to Base", 26, "Can I get my USDC out on Base?", "Yes. Tap **Send**, pick USDC, and paste a Base address. It usually takes under a minute."),
            chat("What is Zcash?", 98, "What is Zcash?", "Zcash is a coin like Bitcoin that can hide who paid whom."),
            chat("Safest way to keep my seed phrase", 190, "Where should I keep my seed phrase?", "On paper, somewhere only you can get to. Never in a photo or a note on your phone."),
        ]
    }

    /// As many turns as somebody who uses it every day for a month, for the scrolling.
    static func month(_ count: Int) -> ChatThread {
        ChatThread(title: "A long one", date: .now.addingTimeInterval(-60), turns: (1...count / 2).map { Turn("Question \($0): what should I look at before I buy more?", answer: Answer($0 % 3 == 0 ? markdown : long.components(separatedBy: "\n\n## ").first!)) })
    }
}

/// Reads the launch arguments that are about the agent.
@MainActor
enum SamplePrompt {
    static func start(_ model: WalletModel, arguments: [String]) {
        func value(_ name: String) -> String? { arguments.firstIndex(of: name).flatMap { arguments.dropFirst($0 + 1).first } }
        // `-show points` or `-show send`: opens on that tab or sheet, for pictures of a screen in any language without a tap.
        // A sheet waits for the balances: Send picks its first coin from them.
        let sheets: [String: WalletModel.Sheet] = ["send": .send(nil), "receive": .receive(nil), "settings": .settings]
        if let name = value("-show") {
            if let tab = WalletModel.Tab(rawValue: name) { model.tab = tab }
            if let sheet = sheets[name] { Task { try? await Task.sleep(for: .seconds(1.5)); model.sheet = sheet } }
        }
        // `-paste 1.234` puts that into the amount of a swap, as if it came from the clipboard.
        if let pasted = value("-paste") {
            Task {
                while model.swap == nil { try? await Task.sleep(for: .milliseconds(200)) }
                try? await Task.sleep(for: .milliseconds(900))
                model.swap?.entry.type(pasted)
            }
        }
        // `-guide` owes the guide, as after a new wallet. `-guide 4` goes on to that stop, for pictures of it in any language.
        if arguments.contains("-guide") {
            model.guide.isDue = true
            if let stop = value("-guide").flatMap(Int.init) {
                Task {
                    while model.guide.stop == nil { try? await Task.sleep(for: .milliseconds(200)) }
                    for _ in 1..<max(stop, 1) { try? await Task.sleep(for: .milliseconds(700)); model.guide(by: 1) }
                }
            }
        }
        let candles = SampleCandles(mood: value("-candles").flatMap(SampleCandles.Mood.init) ?? .good, isFast: arguments.contains("-fast"))
        var chats = SampleBrain.chats
        if let count = value("-messages").flatMap(Int.init) { chats.insert(SampleBrain.month(count), at: 0) }
        guard !arguments.contains("-no-brain") else { return }
        model.agent.connect(SampleBrain(isFast: arguments.contains("-fast"), isAgreed: model.door == .open && !arguments.contains("-ask-first")), candles: candles, chats: chats)
        if arguments.contains("-messages"), let long = chats.first { model.agent.show(long) }
        guard let words = value("-say") else { return }
        model.tab = .agent
        Task {
            // Once the page is there, as if somebody had typed it.
            try? await Task.sleep(for: .milliseconds(900))
            model.agent.send(words)
        }
    }
}
#endif
