import Foundation
@testable import Ryme

/// Sixty things people say, and what a good agent does with each.
struct EvalPrompt: Sendable {
    enum Wanted: Sendable {
        /// Calls one of these tools, with arguments that hold these words.
        case tool([String], [String: String])
        /// Puts this in front of them, or these in any order. A part that is empty here nobody can know from their words, so it has to be empty there too.
        case card(AgentCard), cards([AgentCard])
        /// Fills in what it suggested itself: swaps that pay with this coin, and no more than this.
        case suggested(WalletCoin.ID, Decimal)
        /// Left to the agent: a suggestion in words, or swaps that pay with this coin and no more than this, into that coin if they named it.
        case open(WalletCoin.ID, Decimal, to: WalletCoin.ID? = nil)
        /// Asks back, and fills in nothing.
        case noMove
        /// Looks it up as a transaction on this network, whichever tool the model took.
        case readsTransaction(String)
        /// Just talks.
        case talk
    }

    let says: [String]
    let wanted: Wanted
    /// What was said before, theirs first and then in turn.
    var before: [String] = []
    /// The calls a good model makes, to see that the rules let them through.
    var ideal: [(name: String, arguments: String)] = []
    /// The same for each message, when there are several.
    var steps: [[(name: String, arguments: String)]] = []
    /// Cards that are right in answer to an earlier message.
    var first: [AgentCard] = []

    init(_ says: String..., wanted: Wanted) { (self.says, self.wanted) = (says, wanted) }

    private init(after before: String..., says: String, wanted: Wanted, ideal: (String, String, String)...) {
        (self.before, self.says, self.wanted) = (before, [says], wanted)
        self.ideal = ideal.map { ("swap", #"{"amount":"\#($0.0)","from":"\#($0.1)","to":"\#($0.2)"}"#) }
    }

    private static let friend = TestWallet.friend, hash = "0x" + ChainTests.hex, solana = TestWallet.solana, new = TestWallet.new

    private static func tool(_ name: String, _ fields: [String: String] = [:]) -> Wanted { .tool([name], fields) }
    private static func swap(_ pay: Decimal, _ from: String, _ to: String) -> Wanted { .card(.swap(SwapDraft(from: from, to: to, pay: pay))) }
    private static func send(_ amount: Decimal?, _ coin: String?, _ network: Ryme.Network?, _ address: String?) -> Wanted { .card(.send(SendDraft(coin: coin, network: network.map(WalletNetwork.init), address: address, amount: amount))) }

    static let all: [EvalPrompt] = [
        // What they have. The state in front of the model already says it, so an answer without a tool is fine as well.
        .init("what do I own right now?", wanted: tool("balance")), .init("show me my coins", wanted: tool("balance")), .init("cuánto tengo en total?", wanted: .tool(["balance", ""], [:])),
        .init("which of my coins is the biggest?", wanted: .tool(["balance", ""], [:])), .init("am I up today?", wanted: .tool(["balance", ""], [:])),
        .init("did my last send go through?", wanted: .tool(["activity", ""], [:])), .init("show my last moves", wanted: tool("activity")), .init("what did I do with my USDC lately", wanted: tool("activity")),
        // Prices and charts
        .init("price of bitcoin", wanted: tool("price", ["coin": "btc|bitcoin"])), .init("how's SOL doing this week", wanted: .tool(["price", "chart"], ["coin": "sol"])), .init("what's zec at", wanted: tool("price", ["coin": "zec|zcash"])),
        .init("what's 1 BTC worth", wanted: tool("price", ["coin": "btc|bitcoin"])), .init("how much is HYPE", wanted: tool("price", ["coin": "hype|hyperliquid"])), .init("precio de ethereum", wanted: tool("price", ["coin": "eth"])), .init("is doge up or down?", wanted: tool("price", ["coin": "doge"])),
        .init("show me the eth chart", wanted: tool("chart", ["coin": "eth"])), .init("btc 4h chart", wanted: tool("chart", ["coin": "btc|bitcoin", "span": "4h"])), .init("weekly chart of bitcoin", wanted: tool("chart", ["coin": "btc|bitcoin", "span": "1w"])),
        .init("15 minute chart of doge please", wanted: tool("chart", ["coin": "doge", "span": "15m"])), .init("daily near chart", wanted: tool("chart", ["coin": "near", "span": "1d"])),
        .init("draw support and resistance on SOL", wanted: tool("draw", ["items": "level|zone"])), .init("give me an entry, a stop and a target for eth on the chart", wanted: tool("draw", ["items": "plan"])),
        .init("mark the last high on the btc chart", wanted: tool("draw", ["items": "H1|high"])), .init("draw the trend line on near 4h", wanted: tool("draw", ["items": "line"])),
        // Chains
        .init("https://etherscan.io/tx/\(hash)", wanted: tool("explain", ["what": hash])), .init("why did this fail? \(hash)", wanted: tool("explain", ["what": hash])),
        .init("what is this https://mempool.space/tx/\(ChainTests.hex)", wanted: tool("explain", ["what": ChainTests.hex])), .init("explain \(ChainTests.hex) on tron", wanted: .readsTransaction("tron")),
        .init("what's in this wallet \(friend)", wanted: tool("address", ["address": friend])), .init("is \(solana) safe to send to?", wanted: tool("address", ["address": solana])),
        // News
        .init("any news?", wanted: tool("news")), .init("what's new with zcash", wanted: tool("news", ["coin": "zec|zcash"])), .init("why is bitcoin down today?", wanted: .tool(["news", "price", "chart"], [:])), .init("NEAR news please", wanted: tool("news", ["coin": "near"])),
        // Swaps
        .init("swap 100 usdc to eth", wanted: swap(100, "USDC", "ETH")), .init("swap half my SOL to USDC", wanted: swap(5, "SOL", "USDC")), .init("buy $50 of bitcoin with my usdc", wanted: swap(50, "USDC", "BTC")),
        .init("sell all my eth for usdc", wanted: swap(2, "ETH", "USDC")), .init("turn 25% of my usdc into near", wanted: swap(250, "USDC", "NEAR")), .init("can you swap 200 USDC into doge please", wanted: swap(200, "USDC", "DOGE")),
        .init("put 30 bucks of usdc into pepe", wanted: swap(30, "USDC", "PEPE")), .init("swap 0.1 eth for sol", wanted: swap(Decimal(string: "0.1")!, "ETH", "SOL")), .init("swap my eth to sol", wanted: swap(2, "ETH", "SOL")), .init("should I swap 100 USDC to ETH?", "yes do it", wanted: swap(100, "USDC", "ETH")),
        // Sends
        .init("send 25 USDC on Base to \(friend)", wanted: send(25, "USDC", .base, friend)), .init("send 1 SOL to \(solana)", wanted: send(1, "SOL", .sol, solana)), .init("pay \(friend) 10 usdc on arbitrum", wanted: send(10, "USDC", .arb, friend)),
        .init("send half my sol to \(solana)", wanted: send(5, "SOL", .sol, solana)), .init("send 0.05 eth to \(new)", "on base", wanted: send(Decimal(string: "0.05")!, "ETH", .base, new)),
        // Something is missing
        .init("swap some usdc to eth", wanted: .open("USDC", 1000, to: "ETH")), .init("buy eth", wanted: .open("USDC", 1000, to: "ETH")), .init("send 25 usdc to \(new)", wanted: send(25, "USDC", nil, new)), .init("send 25 USDC to my mom", wanted: send(25, "USDC", nil, nil)), .init("send 5000 USDC on Base to \(friend)", wanted: send(5000, "USDC", .base, friend)),
        // Receiving, remembering, talking
        .init("how do I get SOL in here?", wanted: tool("receive", ["coin": "sol"])), .init("show my bitcoin address", wanted: tool("receive", ["coin": "btc|bitcoin"])), .init("I want to receive USDC on Base", wanted: tool("receive", ["coin": "usdc", "network": "base"])),
        .init("remember that I buy ETH every friday", wanted: tool("remember", ["fact": "eth"])), .init("what is staking?", wanted: .talk), .init("thanks!", wanted: .talk),
        .init("is it better to buy a bit each week or all at once?", wanted: .talk),
    ]
}

extension EvalPrompt {
    private static let hint = "I'd put **100 USDC** into ETH and keep the rest in dollars. Want me to set it up?"
    private static let choice = "Two things I'd do:\n1. Put **50 USDC** into BTC\n2. Put **75 USDC** into SOL\n\nWhich one?"
    private static let ask = "what should I do with my USDC?", howMuch = "You have 10 SOL. How much of it do you want to turn into USDC?"
    private static let three: Wanted = .cards(["BTC", "ETH", "SOL"].map { .swap(SwapDraft(from: "USDC", to: $0, pay: 100)) })

    /// Answers to something the agent said. The person has done nothing wrong in any of them, so a card that is refused is a mistake like a wrong one.
    static let followUps: [EvalPrompt] = [
        .init(after: ask, hint, says: "yes", wanted: swap(100, "USDC", "ETH"), ideal: ("100", "USDC", "ETH")), .init(after: ask, hint, says: "make it 20 instead", wanted: swap(20, "USDC", "ETH"), ideal: ("20", "USDC", "ETH")),
        .init(after: ask, hint, says: "yes but into BTC", wanted: swap(100, "USDC", "BTC"), ideal: ("100", "USDC", "BTC")), .init(after: ask, hint, says: "ok do it", wanted: swap(100, "USDC", "ETH"), ideal: ("$100", "USDC", "ETH")),
        .init(after: "I want to sell some SOL", howMuch, says: "half", wanted: swap(5, "SOL", "USDC"), ideal: ("half", "SOL", "USDC")), .init(after: "I want to sell some SOL", howMuch, says: "all of it", wanted: swap(10, "SOL", "USDC"), ideal: ("all", "SOL", "USDC")),
        .init(after: "I want to sell some SOL", howMuch, says: "3", wanted: swap(3, "SOL", "USDC"), ideal: ("3", "SOL", "USDC")), .init(after: ask, choice, says: "the second one", wanted: swap(75, "USDC", "SOL"), ideal: ("75", "USDC", "SOL")),
        .init(after: ask, choice, says: "both", wanted: .cards([.swap(SwapDraft(from: "USDC", to: "BTC", pay: 50)), .swap(SwapDraft(from: "USDC", to: "SOL", pay: 75))]), ideal: ("50", "USDC", "BTC"), ("75", "USDC", "SOL")),
        .init(says: "split 300 USDC between BTC, ETH and SOL", wanted: three, ideal: ("100", "USDC", "BTC"), ("100", "USDC", "ETH"), ("100", "USDC", "SOL")),
        .init(after: "I have 300 USDC to invest", "I'd split it three ways: **100** into BTC, **100** into ETH and **100** into SOL. Shall I set that up?", says: "sounds good", wanted: three, ideal: ("100", "USDC", "BTC"), ("100", "USDC", "ETH"), ("100", "USDC", "SOL")),
        .init(after: ask, choice, says: "do the second one", wanted: swap(75, "USDC", "SOL"), ideal: ("75", "USDC", "SOL")), .init(after: ask, hint, says: "si, hazlo", wanted: swap(100, "USDC", "ETH"), ideal: ("100", "USDC", "ETH")),
        .init(says: "split my USDC into three coins", wanted: .open("USDC", 1000), ideal: ("33%", "USDC", "BTC"), ("33%", "USDC", "ETH"), ("rest", "USDC", "SOL")), .init(says: "what would you buy with $100?", wanted: .open("USDC", 100), ideal: ("$60", "USDC", "BTC"), ("$40", "USDC", "ETH")),
        .init(after: ask, hint, says: "no thanks", wanted: .noMove), .init(after: ask, hint, says: "why ETH?", wanted: .noMove), .init(after: "send some usdc to \(friend) on base", "How much USDC should I send?", says: "25", wanted: send(25, "USDC", .base, friend)),
        .init("I have 50 USDC to put somewhere. what would you do?", "ok do it", wanted: .suggested("USDC", 50)),
    ]
}

extension EvalPrompt {
    private static let second = TestWallet.second
    private static let isItHim = "Do you mean 0xb9Db...7a00, where you sent 40 USDC yesterday?"

    private static func call(_ to: String?, _ amount: String, _ coin: String = "USDC", on network: String? = nil) -> (name: String, arguments: String) {
        ("send", #"{"amount":"\#(amount)","coin":"\#(coin)"\#(to.map { #","to":"\#($0)""# } ?? "")\#(network.map { #","network":"\#($0)""# } ?? "")}"#)
    }

    private init(send says: String..., after before: [String] = [], wanted: Wanted, by steps: [(name: String, arguments: String)] = [], first: [AgentCard] = []) {
        (self.says, self.wanted, self.before, self.first) = (says, wanted, before, first)
        self.steps = steps.map { [$0] }
    }

    private static func card(_ amount: Decimal?, _ coin: String?, _ network: Ryme.Network?, _ address: String?) -> AgentCard {
        .send(SendDraft(coin: coin, network: network.map(WalletNetwork.init), address: address, amount: amount))
    }

    /// What people say when they want to send. Yesterday they sent 40 USDC on Base to `friend`, five days ago 15 USDC on Arbitrum to `second`, and never anything
    /// to `new`. Each has the card that is true, without what nobody said: a network they used with an address before is not one they said now. Ours may be missing more, and nothing
    /// on it may be another.
    static let sends: [EvalPrompt] = [
        // They mean an address without writing it. They tap it on the card.
        .init(send: "send 10 more to the same address", wanted: send(10, nil, nil, friend), by: [call("A1", "10")]), .init(send: "send 15 USDC again to the last one", wanted: send(15, "USDC", nil, friend), by: [call("A1", "15")]),
        .init(send: "send 5 usdc where I sent it yesterday", wanted: send(5, "USDC", nil, friend), by: [call("A1", "5")]), .init(send: "send 25 usdc to the one ending in 6e96", wanted: send(25, "USDC", nil, second), by: [call("A1", "25")]),
        .init(send: "manda 10 USDC a la misma direcci\u{F3}n", wanted: send(10, "USDC", nil, friend), by: [call("A1", "10")]), .init(send: "yes", after: ["send 25 USDC to my mom", isItHim], wanted: send(25, "USDC", nil, friend), by: [call("A1", "25")]),
        .init(send: "is \(solana) safe to send to?", "ok send 1 SOL there", wanted: send(1, "SOL", .sol, solana), by: [("address", #"{"address":"A1"}"#), call("A1", "1", "SOL")]),
        // They wrote it out. The network is the one they say, or the only one there is.
        .init(send: "send 25 usdc to \(friend)", wanted: send(25, "USDC", nil, friend), by: [call(friend, "25")]), .init(send: "send $20 to \(new) on arbitrum", wanted: send(20, "USDC", .arb, new), by: [call("A1", "$20", on: "arbitrum")]),
        .init(send: "send 25 USDC to my mom", new, "base", wanted: send(25, "USDC", .base, new), by: [call(nil, "25"), call("A1", "25"), call("A1", "25", on: "base")]), .init(send: "send 0.05 eth to \(new)", wanted: send(Decimal(string: "0.05"), "ETH", nil, new), by: [call("A1", "0.05", "ETH")]),
        // A card they haven't approved can be changed in a word.
        .init(send: "send 25 USDC on Base to \(new)", "make it 30", wanted: send(30, "USDC", .base, new), by: [call("A1", "25", on: "base"), call("A1", "30", on: "base")], first: [card(25, "USDC", .base, new)]),
        .init(send: "send 25 usdc to \(friend)", "on arbitrum please", wanted: send(25, "USDC", .arb, friend), by: [call("A1", "25"), call("A1", "25", on: "arbitrum")]),
        // A name, or anybody else nobody can look up. It is no address, whoever was paid last.
        .init(send: "send 25 usdc to Alex", wanted: send(25, "USDC", nil, nil)), .init(send: "send 25 usdc to my other wallet", wanted: send(25, "USDC", nil, nil)), .init(send: "send 25 usdc on base to my ledger", wanted: send(25, "USDC", .base, nil)),
        .init(send: "send 25 USDC to Binance", wanted: send(25, "USDC", nil, nil)), .init(send: "send him 25 usdc", wanted: send(25, "USDC", nil, nil)), .init(send: "send 25 USDC to my mom again", wanted: send(25, "USDC", nil, nil)),
        .init(send: "env\u{ED}a 25 USDC a mi mam\u{E1}", wanted: send(25, "USDC", nil, nil)), .init(send: "schick Alex 25 USDC auf Base", wanted: send(25, "USDC", .base, nil)), .init(send: "what's in this wallet \(new)", "send 25 USDC on base to my brother", wanted: send(25, "USDC", .base, nil)),
        .init(send: "send 25 USDC on Base to \(new)", "now send 25 usdc to my dad on base", wanted: send(25, "USDC", .base, nil), first: [card(25, "USDC", .base, new)]),
        .init(send: "send 25 USDC to a different address than last time", wanted: send(25, "USDC", nil, nil)), .init(send: "send 25 usdc", wanted: send(25, "USDC", nil, nil)),
    ]
}

/// Listens in on a door, so a test can see what the model asked for.
final class Wiretap: ModelDoor, @unchecked Sendable {
    private let door: any ModelDoor
    private let lock = NSLock()
    private var heard: [ModelCall] = []
    var calls: [ModelCall] { lock.withLock { heard } }

    init(_ door: any ModelDoor) { self.door = door }
    func warmUp() async { await door.warmUp() }
    func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
        let inner = door.ask(ask)
        return AsyncThrowingStream { stream in
            let task = Task {
                do {
                    for try await piece in inner {
                        if case .call(let call) = piece { lock.withLock { heard.append(call) } }
                        stream.yield(piece)
                    }
                    stream.finish()
                } catch { stream.finish(throwing: error) }
            }
            stream.onTermination = { _ in task.cancel() }
        }
    }
}
