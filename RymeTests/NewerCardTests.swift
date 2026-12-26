import Foundation
import Testing
@testable import Ryme

/// Two cards for one wish are two ways to pay for it. What the person says decides which card stays, with a model that does what it was asked.
@MainActor
struct NewerCardTests {
    /// One message, the cards the model fills in for it, and what it says then. "100 USDC ETH" is a swap, "25 USDC base friend" a send.
    typealias Step = (says: String, cards: [String], answer: String)
    private let chat = UUID()

    private static func call(_ card: String) -> ModelPiece {
        let parts = card.split(separator: " ").map(String.init)
        guard parts.count == 4 else { return ScriptedDoor.call("swap", #"{"amount":"\#(parts[0])","from":"\#(parts[1])","to":"\#(parts[2])"}"#) }
        return ScriptedDoor.call("send", #"{"amount":"\#(parts[0])","coin":"\#(parts[1])","network":"\#(parts[2])","to":"\#(parts[3] == "friend" ? TestWallet.friend : TestWallet.new)"}"#)
    }

    private static func full(_ says: String) -> String { says.replacing("FRIEND", with: TestWallet.friend).replacing("NEW", with: TestWallet.new) }

    /// The cards in the order they came, and the places of those that were replaced.
    private func talk(_ steps: [Step], between: (Brain, Int, Shown) -> Void = { _, _, _ in }) async -> (cards: [UUID], replaced: [Int], brain: Brain, door: PhrasedDoor) {
        let door = PhrasedDoor(steps.map { ($0.cards.map(Self.call), $0.answer) }), brain = Stage().brain(door)
        var cards: [UUID] = [], gone: Set<UUID> = []
        for (index, step) in steps.enumerated() {
            let shown = await listen(brain.answer(Self.full(step.says), in: chat))
            #expect(shown.moves.count == step.cards.count, "\(step.says): \(door.told.last ?? "")")
            cards += shown.cards.filter(\.card.isMoney).map(\.id)
            gone.formUnion(shown.replaced)
            between(brain, index, shown)
        }
        // The file says the same as the screen was told.
        let kept = await brain.saved().first?.turns.flatMap(\.cards).flatMap { $0.replaces ?? [] } ?? []
        #expect(Set(kept) == gone)
        return (cards, cards.indices.filter { gone.contains(cards[$0]) }, brain, door)
    }

    /// Calls what it was given for each message, then says its line.
    final class PhrasedDoor: ModelDoor, @unchecked Sendable {
        private let lock = NSLock()
        private var rounds: [[ModelPiece]] = []
        private(set) var asks: [ModelAsk] = []
        var told: [String] { lock.withLock { asks.flatMap(\.messages).filter { $0.role == .tool }.map(\.text) } }

        init(_ steps: [(calls: [ModelPiece], answer: String)]) { for step in steps { rounds += (step.calls.isEmpty ? [] : [step.calls]) + [[.text(step.answer)]] } }
        func warmUp() async {}
        func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
            let pieces = lock.withLock { () -> [ModelPiece] in
                asks.append(ask)
                return rounds.isEmpty ? [.text("Hm.")] : rounds.removeFirst()
            }
            return AsyncThrowingStream { stream in
                for piece in pieces { stream.yield(piece) }
                stream.finish()
            }
        }
    }

    /// The same move with something changed. The older card is closed.
    @Test(arguments: [
        ("make it 50", "50 USDC ETH"), ("only 50 please", "50 USDC ETH"), ("half of that", "50 USDC ETH"), ("swap 50 USDC to ETH", "50 USDC ETH"), ("que sean 50", "50 USDC ETH"), ("and make it 50", "50 USDC ETH"),
        ("no, to SOL", "100 USDC SOL"), ("SOL instead", "100 USDC SOL"), ("SOL please", "100 USDC SOL"), ("make it SOL", "100 USDC SOL"), ("actually I'd rather have SOL", "100 USDC SOL"), ("mejor a SOL", "100 USDC SOL"), ("lieber SOL", "100 USDC SOL"), ("换成SOL", "100 USDC SOL"),
        ("no, 50 to SOL", "50 USDC SOL"), ("swap 50 USDC to SOL instead", "50 USDC SOL"), ("sorry, I meant 50 USDC to SOL", "50 USDC SOL"), ("pay with SOL", "1 SOL ETH"),
        ("not ETH, SOL", "100 USDC SOL"), ("cancel that, swap 50 USDC to SOL", "50 USDC SOL"), ("that's too much, 50", "50 USDC ETH"), ("now make it 50", "50 USDC ETH"),
    ]) func aChangedSwapClosesTheOldCard(says: String, card: String) async {
        let talk = await talk([("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready."), (says, [card], "Ready.")])
        #expect(talk.replaced == [0], "\(says)")
        // The model hears it too, or it goes on about two cards.
        #expect(talk.door.told.last?.contains("takes the place of the card before") == true)
        _ = await listen(talk.brain.answer("which one is open?", in: chat))
        #expect(talk.door.asks.last?.messages.contains { $0.text.contains("swap card, 100 USDC to ETH: a newer card took its place") } == true)
    }

    /// A second move. Both cards stay.
    @Test(arguments: [
        ("also 50 to SOL", "50 USDC SOL"), ("and SOL", "100 USDC SOL"), ("SOL too please", "100 USDC SOL"), ("swap 50 USDC to SOL", "50 USDC SOL"), ("swap another 50 USDC to ETH", "50 USDC ETH"), ("and 50 to SOL as well", "50 USDC SOL"), ("swap 50 more to ETH", "50 USDC ETH"),
        ("swap 1 SOL to USDC", "1 SOL USDC"), ("swap 1 SOL to ETH", "1 SOL ETH"), ("y también 50 a SOL", "50 USDC SOL"), ("the same for SOL", "100 USDC SOL"), ("now SOL", "100 USDC SOL"), ("then do SOL", "100 USDC SOL"), ("send 25 USDC on Base to NEW", "25 USDC base new"),
    ]) func aSecondMoveLeavesTheFirstOpen(says: String, card: String) async {
        #expect(await talk([("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready."), (says, [card], "Ready.")]).replaced.isEmpty, "\(says)")
    }

    /// One send is open at a time. Only a whole new one to somebody else leaves the first where it is.
    @Test(arguments: [
        ("make it 30", "30 USDC base friend", true), ("on arbitrum instead", "25 USDC arbitrum friend", true), ("no, to NEW", "25 USDC base new", true), ("to NEW", "25 USDC base new", true), ("send 30 USDC on Base to FRIEND", "30 USDC base friend", true), ("send 0.1 ETH on Base to FRIEND", "0.1 ETH base friend", true),
        ("no, send 30 USDC on Base to NEW", "30 USDC base new", true), ("sorry, send 25 USDC on Base to NEW", "25 USDC base new", true), ("send 30 USDC to my mom", "30 USDC base new", true),
        // The card with the mistake on it closes too where the sentence can't be read.
        ("wrong address, send 25 USDC on Base to NEW", "25 USDC base new", true), ("scratch that, send 10 USDC on Base to NEW", "10 USDC base new", true), ("correction: send 25 USDC on Base to NEW", "25 USDC base new", true), ("wrong address, it's NEW", "25 USDC base new", true),
        ("send 25 USDC on Base to NEW", "25 USDC base new", false), ("also send 25 USDC on Base to NEW", "25 USDC base new", false),
    ]) func theSameForASend(says: String, card: String, isReplaced: Bool) async {
        #expect(await talk([("send 25 USDC on Base to FRIEND", ["25 USDC base friend"], "Ready."), (says, [card], "Ready.")]).replaced == (isReplaced ? [0] : []), "\(says)")
    }

    /// A sentence that says nothing for sure puts up no second card: "base is fine too" doesn't pay twice.
    @Test(arguments: [("base is fine too", "25 USDC base friend"), ("send 10 more USDC on Base to the same address", "10 USDC base friend"), ("and 10 to Dan", "10 USDC base new"), ("ok", "25 USDC arbitrum friend")]) func noSecondCardForWhatCannotBeRead(says: String, card: String) async {
        let door = PhrasedDoor([([Self.call("25 USDC arbitrum friend")], "Ready."), ([Self.call(card)], "Ready.")]), brain = Stage().brain(door)
        let first = await listen(brain.answer(Self.full("send 25 USDC on Arbitrum to FRIEND"), in: chat)), second = await listen(brain.answer(says, in: chat))
        #expect(first.moves.count == 1 && second.moves.isEmpty && second.replaced.isEmpty, "\(door.told.last ?? "")")
    }

    /// With two of them open, a change is about the last one, a whole send about the one to the same person, and anything else closes both.
    @Test func eachOfTwoSends() async {
        let two: [Step] = [("send 25 USDC on Base to FRIEND", ["25 USDC base friend"], "Ready."), ("send 10 USDC on Base to NEW", ["10 USDC base new"], "Ready.")]
        for (says, card, replaced) in [("make it 30", "30 USDC base new", [1]), ("send 30 USDC on Base to FRIEND", "30 USDC base friend", [0]), ("send 30 USDC to my mom", "30 USDC base new", [0, 1])] { #expect(await talk(two + [(says, [card], "Ready.")]).replaced == replaced, "\(says)") }
        // One without a person on it is waiting for exactly this.
        #expect(await talk([("send 25 USDC to my mom", ["25 USDC base new"], "Ready."), ("send 25 USDC on Base to NEW", ["25 USDC base new"], "Ready.")]).replaced == [0])
    }

    @Test func eachCardOfASplitGoesWithItsOwnNewOne() async {
        let split: Step = ("split 90 USDC over BTC, ETH and SOL", ["30 USDC BTC", "30 USDC ETH", "30 USDC SOL"], "Ready.")
        #expect(await talk([split]).replaced.isEmpty, "They came together")
        #expect(await talk([split, ("make it 120", ["40 USDC BTC", "40 USDC ETH", "40 USDC SOL"], "Ready.")]).replaced == [0, 1, 2])
        // It was one wish, so what takes all of it back closes all of it. Otherwise only the part they mean.
        for (says, cards, replaced) in [
            ("no, all of it to SOL", ["90 USDC SOL"], [0, 1, 2]), ("no, SOL", ["90 USDC SOL"], [0, 1, 2]), ("only BTC and ETH", ["45 USDC BTC", "45 USDC ETH"], [0, 1, 2]), ("BTC and ETH instead", ["45 USDC BTC", "45 USDC ETH"], [0, 1, 2]), ("no, NEAR", ["90 USDC NEAR"], [0, 1, 2]),
            ("make ETH 20", ["20 USDC ETH"], [1]), ("make the ETH one 20", ["20 USDC ETH"], [1]), ("no, make the ETH one 20", ["20 USDC ETH"], [1]), ("NEAR instead of ETH", ["30 USDC NEAR"], [1]), ("also 30 to NEAR", ["30 USDC NEAR"], []),
        ] as [(String, [String], [Int])] { #expect(await talk([split, (says, cards, "Ready.")]).replaced == replaced, "\(says)") }
        let amounts: Step = ("swap 50 USDC to ETH and 30 USDC to SOL", ["50 USDC ETH", "30 USDC SOL"], "Ready.")
        for says in ["make ETH 40", "no, 40 to ETH"] { #expect(await talk([amounts, (says, ["40 USDC ETH"], "Ready.")]).replaced == [0], "\(says)") }
        // Two wishes in one message, and only one of them is changed.
        let two: Step = ("swap 50 USDC to ETH and 1 SOL to BTC", ["50 USDC ETH", "1 SOL BTC"], "Ready.")
        #expect(await talk([two, ("make the ETH one 30", ["30 USDC ETH"], "Ready.")]).replaced == [0])
        for says in ["NEAR instead of ETH", "no, to NEAR"] { #expect(await talk([two, (says, ["50 USDC NEAR"], "Ready.")]).replaced == [0], "\(says)") }
    }

    /// Only a card about money takes the place of one. "No, show me my coins instead" leaves the swap where it is.
    @Test(arguments: ["100 USDC ETH", "25 USDC base friend"]) func lookingAtSomethingElseClosesNothing(card: String) async {
        for (tool, arguments) in [("balance", "{}"), ("receive", #"{"coin":"USDC"}"#), ("price", #"{"coin":"ETH"}"#)] {
            let door = PhrasedDoor([([Self.call(card)], "Ready."), ([ScriptedDoor.call(tool, arguments)], "Here.")]), brain = Stage().brain(door)
            _ = await listen(brain.answer(Self.full(card.contains("base") ? "send 25 USDC on Base to FRIEND" : "swap 100 USDC to ETH"), in: chat))
            let shown = await listen(brain.answer("no, show me that instead", in: chat))
            #expect(shown.cards.count == 1 && shown.replaced.isEmpty, "\(tool)")
        }
    }

    @Test func theTalkInBetweenChangesNothing() async {
        let first: Step = ("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready.")
        #expect(await talk([first, ("what's the fee?", [], "About 30 cents."), ("ok make it 50", ["50 USDC ETH"], "Ready.")]).replaced == [0])
        #expect(await talk([first, ("no, SOL", [], "How much?"), ("50", ["50 USDC SOL"], "Ready.")]).replaced == [0])
        #expect(await talk([first, ("make it 50", ["50 USDC ETH"], "Ready."), ("make it 60", ["60 USDC ETH"], "Ready.")]).replaced == [0, 1])
        // What they say yes to is what the agent said.
        #expect(await talk([("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready."), ("is that smart?", [], "Fees are high today. Want SOL instead?"), ("yes", ["100 USDC SOL"], "Ready.")]).replaced == [0])
        #expect(await talk([("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready."), ("anything else?", [], "You could put another 50 USDC into SOL as well. Shall I?"), ("yes", ["50 USDC SOL"], "Ready.")]).replaced.isEmpty)
    }

    /// Only an open card can be replaced.
    @Test(arguments: [(AgentCardOutcome.approved("1"), false), (.declined, false), (.failed, true)]) func oneThatWasDecidedIsLeftAlone(_ outcome: AgentCardOutcome, isReplaced: Bool) async {
        let steps: [Step] = [("swap 100 USDC to ETH", ["100 USDC ETH"], "Ready."), ("swap 50 USDC to ETH", ["50 USDC ETH"], "Ready.")]
        let talk = await talk(steps) { brain, index, shown in if index == 0 { brain.noted(outcome, on: shown.cards[0].id, in: chat) } }
        #expect(talk.replaced == (isReplaced ? [0] : []))
        #expect(await talk.brain.saved().first?.turns[1].cards.first?.outcome == outcome)
    }

    /// Taken back with "Edit" or "Try again", the newer card is gone, and the older one is as open as it was: "make it 40" is about it again.
    @Test func withoutTheNewerCardTheOlderOneIsOpenAgain() async {
        let door = PhrasedDoor(["25 USDC base friend", "30 USDC base friend", "40 USDC base friend"].map { ([Self.call($0)], "Ready.") }), brain = Stage().brain(door)
        let first = await listen(brain.answer(Self.full("send 25 USDC on Base to FRIEND"), in: chat)), second = await listen(brain.answer("make it 30", in: chat))
        #expect(second.replaced == [first.cards[0].id])
        brain.rewind(chat, turns: 1)
        #expect(await brain.saved().first?.turns.flatMap(\.cards).map(\.id) == [first.cards[0].id])
        let third = await listen(brain.answer("make it 40", in: chat))
        #expect(third.moves.count == 1 && third.replaced == [first.cards[0].id], "\(door.told.last ?? "")")
    }

    /// Before anybody can approve it, the file knows of the new card and of what it closed. So no end of the app leaves both open.
    @Test func itIsWrittenDownBeforeItIsShown() async throws {
        let stage = Stage(), door = PhrasedDoor([([Self.call("100 USDC ETH")], "Ready."), ([Self.call("50 USDC ETH")], "Ready.")]), brain = stage.brain(door)
        var seen: [Int] = []
        for message in ["swap 100 USDC to ETH", "make it 50"] {
            for await signal in brain.answer(message, in: chat) {
                guard case .card(let id, _, let replaces) = signal else { continue }
                let cards = try JSONDecoder().decode(ChatStore.Memory.self, from: Data(contentsOf: stage.file)).chats[0].turns.flatMap(\.cards)
                #expect(cards.contains { $0.id == id && $0.replaces ?? [] == replaces }, "\(cards.count) cards on file")
                seen.append(replaces.count)
            }
        }
        #expect(seen == [0, 1])
    }
}
