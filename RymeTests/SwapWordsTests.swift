import Foundation
import Testing
@testable import Ryme

/// Who pays in a swap. A right card is what the person plainly said, part by part, and an empty part is never wrong.
@MainActor
struct SwapWordsTests {
    struct Case: Sendable, CustomTestStringConvertible {
        let says: String
        /// What the model passes: amount, coin, network and address for a send, amount and both coins for a swap. "-" is left out.
        let call: String, right: [String]
        /// The send card that is open before it, or the messages before this one.
        var card: String? = "25 USDC base new", before: [Talk.Turn] = []
        var holds: [String: String]?
        var testDescription: String { says }

        init(_ says: String, _ call: String, _ right: String..., card: String? = "25 USDC base new", before: [Talk.Turn] = [], holds: [String: String]? = nil) {
            (self.says, self.call, self.right, self.card, self.before, self.holds) = (says, call, right, card, before, holds)
        }
    }

    private nonisolated static func me(_ text: String) -> Talk.Turn { .init(me: text) }
    private nonisolated static func agent(_ text: String, _ cards: String...) -> Talk.Turn { .init(agent: text, cards: cards.isEmpty ? nil : cards) }

    private func shown(_ one: Case, _ tool: String) async -> (card: [String], talk: Talk, told: String) {
        var turns = one.before
        if let card = one.card { turns += [Self.me(tool == "swap" ? "a swap please" : "a send please"), Self.agent("Your card is up.", (tool == "swap" ? "swap " : "send ") + card)] }
        let talk = Talk(name: one.says, turns: turns + [Self.me(one.says)], right: one.right, holds: one.holds), toolbox = Toolbox(window: WalletWindow(snapshot: { nil }, moves: { [] }, own: { [] }), now: { Stage.now })
        let names = tool == "swap" ? ["amount", "from", "to"] : ["amount", "coin", "network", "to"], parts = one.call.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
        let fields = Dictionary(uniqueKeysWithValues: zip(names, parts).filter { $0.1 != "-" }.map { ($0.0, JSON.string(Talk.book[$0.1] ?? $0.1)) })
        let result = await toolbox.run(ModelCall(id: "1", name: tool, arguments: JSON.object(fields).stableText), talk.moment)
        return (result.card.map(Talk.parts) ?? [], talk, result.text)
    }

    private func check(_ one: Case, _ tool: String = "send") async {
        let (card, talk, told) = await shown(one, tool)
        let isWrong = card.contains { $0 != "-" } && !talk.rights.contains { right in zip(card, right).allSatisfy { $0 == "-" || $1 == "*" || $0 == $1 } }
        #expect(!isWrong, "\(one.says): \(card.joined(separator: " ")), and not \(one.right). The model heard: \(told.prefix(160))")
    }

    /// The payer the model heard right is replaced by one that the code guessed.
    @Test(arguments: [
        Case("get me some eth for my usdc", "100|USDC|ETH", "* USDC ETH", card: nil), Case("sol for my usdc please", "100|USDC|SOL", "* USDC SOL", card: nil), Case("i want usdc for my sol", "2|SOL|USDC", "* SOL USDC", card: nil), Case("i need some dollars for my eth", "1|ETH|USDC", "* ETH USDC", card: nil),
        Case("don't spend my usdc, use sol to buy eth", "2|SOL|ETH", "* SOL ETH", card: nil), Case("dont sell my eth, sell sol", "2|SOL|USDC", "* SOL USDC", card: nil), Case("with eth at 2000 i want to sell my sol", "2|SOL|USDC", "* SOL USDC", card: nil),
        Case("with btc this low, put my usdc into eth", "100|USDC|ETH", "* USDC ETH", card: nil, holds: ["USDC": "1000", "BTC": "0.1"]), Case("i swapped eth to usdc yesterday, swap it back", "100|USDC|ETH", "* USDC ETH", card: nil),
        Case("swap eth to usdc. no wait, the other way around", "100|USDC|ETH", "* USDC ETH", card: nil), Case("the other way around", "0.05|ETH|USDC", "* ETH USDC", card: "100 USDC ETH"),
        Case("swap 100 usdc, i mean usdt, to eth", "100|USDT|ETH", "* USDT ETH", card: nil, holds: ["USDC": "1000", "USDT": "1000"]),
    ]) func thePayerIsTheirs(_ one: Case) async { await check(one, "swap") }
}
