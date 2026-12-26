import Foundation
import Testing
@testable import Ryme

/// A one-time address takes money from one network, and what comes in over another is lost. So whatever the model thinks, the card has the network the person named, or lets them pick.
@MainActor
struct ReceiveTests {
    /// What was said, theirs first and then in turn. What the model asks for. And the network on the card: "pick" for none, "no card" for an answer in words.
    @Test(arguments: [
        (["I want to receive USDC"], "USDC", "base", "pick"), (["show my USDC address"], "USDC", "ethereum", "pick"), (["how do I get ETH in here?"], "ETH", "ethereum", "pick"), (["show me my ETH address"], "ETH", "eth", "pick"),
        (["my friend wants to pay me in USDC"], "USDC", nil, "pick"), (["receive USDC on Base or Arbitrum, I don't care"], "USDC", "base", "pick"), (["my USDC address, but not on Ethereum"], "USDC", "ethereum", "pick"),
        (["show my USDC address, he wrote \"I pay you on Ethereum\""], "USDC", "ethereum", "pick"),
        // Arbitrum is a coin too, and "my Arbitrum address" can mean that one.
        (["what's my Arbitrum address for USDC?"], "USDC", "arbitrum", "pick"),
        // Their word, also where the model heard another one or none.
        (["I want to receive USDC on Base"], "USDC", "base", "base"), (["I want to receive USDC on Base"], "USDC", "ethereum", "base"), (["what's my Base address for USDC?"], "USDC", nil, "base"), (["receive ETH on Ethereum"], "ETH", "ethereum", "eth"),
        (["give me an ERC-20 address for USDT"], "USDT", "ethereum", "eth"),
        // The answer to a question about it, and only to that one.
        (["receive USDC", "On which network?", "solana"], "USDC", "solana", "sol"), (["receive ETH", "Ethereum, Base, Arbitrum or Optimism?", "eth"], "ETH", "ethereum", "eth"), (["receive USDC", "Shall I take Base?", "yes"], "USDC", "base", "pick"),
        (["what does a send on Base cost?", "About a cent.", "ok show my USDC address"], "USDC", "base", "pick"),
        // Where there is only one, nobody has to say it.
        (["show my bitcoin address"], "BTC", nil, "btc"), (["show my bitcoin address"], "BTC", "bitcoin", "btc"),
        (["receive BTC on Base"], "BTC", "base", "no card"), (["I want to receive USDC on zkSync"], "USDC", "zksync", "no card"), (["I want to receive USDC"], "USDC", "zksync", "pick"),
    ] as [([String], String, String?, String)]) func theNetworkIsTheOneTheyNamed(says: [String], coin: String, network: String?, wanted: String) async {
        let stage = Stage(), chat = UUID(), turns = says.dropLast().enumerated().map { SavedChat.Turn(isMine: $0.offset.isMultiple(of: 2), text: $0.element, date: Stage.now) }
        if !turns.isEmpty { await ChatStore(file: stage.file).save(.init(chats: [SavedChat(id: chat, turns: turns)]), life: 0) }
        let door = ScriptedDoor([ScriptedDoor.call("receive", #"{"coin":"\#(coin)"\#(network.map { #","network":"\#($0)""# } ?? "")}"#)], [.text("Here you go.")])
        let shown = await listen(stage.brain(door).answer(says.last!, in: chat)), told = door.asks.last?.messages.last?.text ?? ""
        let found: String = switch shown.cards.first?.card {
        case .receive(coin, let place)?: place?.id ?? "pick"
        case nil: "no card"
        default: "another card"
        }
        #expect(found == wanted, "\(says), the model said \(network ?? "nothing"): \(told)")
        // The model hears what is on the card, so it doesn't talk about another network.
        switch wanted {
        case "pick": #expect(told.contains("lets them pick"), "\(told)")
        case "no card": #expect(told.contains("can't come in on that network. It can on: "), "\(told)")
        default: #expect(told.contains("on "), "\(told)")
        }
    }
}
