import Foundation
import Testing
import WalletCore
@testable import Ryme

/// One wish, two cards with different coins, and the price of the first one is slow. Both are past the first look at the record by then, and only one of them may be written down.
@MainActor
struct SlowPriceTests {
    static let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"

    /// The wallet alone: the first approval waits for its price, the card that took its place goes through, and then the first one signs as well.
    @Test func theWalletPaysAWishOnceWhateverTheCoin() async throws {
        let net = PretendNetwork(), vault = Vault(store: MemoryStore(), suite: freshSuite()), face = Vault.Unlock.face(reason: "Test")
        _ = try await vault.restore(phrase: phrase, password: "long enough")
        let wallet = net.wallet(vault), old = UUID(), new = UUID(), gate = Gate()
        net.holdings = [PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000]
        let first = try await wallet.estimate(Spend(from: "USDC", amount: Amount("25", decimals: 18)!, goal: .send(to: Self.friend, on: .base)))
        let second = try await wallet.estimate(Spend(from: "ETH", amount: Amount("0.0125", decimals: 18)!, goal: .send(to: Self.friend, on: .eth)))
        net.slow["quote"] = gate
        let slow = Task { try await wallet.approve(first, with: face, card: old) }
        await gate.arrival()
        _ = try await wallet.approve(second, with: face, card: new, instead: [old])
        await gate.open()
        let late = await slow.result
        #expect(net.submitted.count == 1, "One wish was paid \(net.submitted.count) times. The older card: \(late)")
    }

    /// The same from the chat, with the words of a person and a model that does right.
    @Test func aChangedWishIsPaidOnceWhileThePriceIsSlow() async throws {
        let store = MemoryStore(), suite = freshSuite(), net = PretendNetwork(), folder = URL.temporaryDirectory.appending(path: UUID().uuidString), gate = Gate()
        _ = try await Vault(store: store, suite: suite).restore(phrase: phrase, password: "long enough")
        (net.holdings, net.now) = ([PretendNetwork.usdcBase: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000], Date())
        let door = ScriptedDoor(
            [ScriptedDoor.call("send", #"{"amount":"25","coin":"USDC","network":"base","to":"\#(Self.friend)"}"#)], [.text("Your card is up.")],
            [ScriptedDoor.call("send", #"{"amount":"0.0125","coin":"ETH","network":"eth"}"#)], [.text("Your card is up.")]
        )
        let live = try await LiveWallet(net.wallet(Vault(store: store, suite: suite), folder: folder), door: door, memory: ChatStore(file: folder.appending(path: "agent.json")))
        try await live.unlock(.faceID)
        let brain = try #require(live.brain), agent = AgentModel(), coins = try await live.snapshot().coins
        brain.settings.isAgreed = true
        agent.connect(brain)

        func priced() async throws -> (slot: CardSlot, card: SendCardModel) {
            for _ in 0..<800 where agent.isWorking { try? await Task.sleep(for: .milliseconds(10)) }
            let slot = try #require(agent.open?.turns.last?.answer.cards.first)
            guard case .send(let card) = slot.live else { throw WalletProblem.noPrice }
            card.prepare({ id in coins.first { $0.id == id } }, isLoaded: true, service: live)
            let asking = Task { await card.keepQuoted(balance: 100) }
            for _ in 0..<500 where !card.isReady && card.send?.problem == nil { try? await Task.sleep(for: .milliseconds(10)) }
            asking.cancel()
            return (slot, card)
        }
        agent.send("send 25 usdc on base to \(Self.friend)")
        let first = try await priced()
        #expect(first.card.isReady, "\(String(describing: first.card.send?.problem))")
        // Send was tapped, and the price for the signature takes its time.
        net.slow["quote"] = gate
        let approving = Task { await first.card.approve(.faceID) { agent.noted($0, on: first.slot) } }
        await gate.arrival()
        agent.send("make it 0.0125 eth on ethereum")
        let second = try await priced()
        #expect(first.card.isReplaced && second.slot.replaces == [first.slot.id], "The app knows that it is the same wish")
        _ = await second.card.approve(.faceID) { agent.noted($0, on: second.slot) }
        await gate.open()
        _ = await approving.value
        #expect(net.submitted.count == 1, "One wish was paid \(net.submitted.count) times")
    }
}
