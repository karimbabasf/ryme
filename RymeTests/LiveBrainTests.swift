import Foundation
import Testing
@testable import Ryme

/// The agent in the live app: it is only there with a server, it sees the real wallet, and it leaves with it.
@MainActor
@Suite(.serialized) struct LiveBrainTests {
    private let net = PretendNetwork(), store = MemoryStore(), suite = freshSuite()
    private let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    private var memory: URL { folder.appending(path: "agent.json") }

    /// One door for the first few questions, and another one from there on.
    private final class FirstThen: ModelDoor, @unchecked Sendable {
        private let lock = NSLock(), first: ScriptedDoor, next: ScriptedDoor
        private var left: Int

        init(_ first: ScriptedDoor, _ count: Int, _ next: ScriptedDoor) { (self.first, left, self.next) = (first, count, next) }
        func warmUp() async {}
        func ask(_ ask: ModelAsk) -> AsyncThrowingStream<ModelPiece, any Error> {
            let isFirst = lock.withLock { () -> Bool in left -= 1; return left >= 0 }
            return (isFirst ? first : next).ask(ask)
        }
    }

    private func opened(_ door: (any ModelDoor)?) async throws -> LiveWallet {
        _ = try await Vault(store: store, suite: suite).restore(phrase: phrase, password: password)
        (net.holdings, net.now) = ([PretendNetwork.usdcNear: 100_000_000], Date())
        let live = try await start(door)
        live.brain?.settings.isAgreed = true
        return live
    }

    private func start(_ door: (any ModelDoor)?, in place: URL? = nil) async throws -> LiveWallet {
        let place = place ?? folder
        return try await LiveWallet(net.wallet(Vault(store: store, suite: suite), folder: place), door: door, memory: ChatStore(file: place.appending(path: "agent.json")))
    }

    @Test func withoutAServerThereIsNoAgent() async throws {
        // Whatever address ryme.json holds by then.
        #expect(try await LiveWallet(net.wallet(Vault(store: MemoryStore(), suite: freshSuite())), door: nil, memory: ChatStore(file: memory)).brain == nil)
        let agent = AgentModel()
        agent.send("hi")
        #expect(agent.open?.turns.last?.answer.source.contains("not switched on") == true && !agent.isWorking)
    }

    @Test func itTalksAboutTheRealBalance() async throws {
        let door = ScriptedDoor([ScriptedDoor.call("balance")], [.text("You have $100.")], [.text("Yes.")]), live = try await opened(door), brain = try #require(live.brain)
        // Nobody has read the balance yet, so the agent does.
        let shown = await listen(brain.answer("what do I have?", in: UUID()))
        #expect(shown.text == "You have $100." && shown.trouble == nil && door.asks[0].messages[1].text.contains("USDC 100 = $100.00"))
        // Half a minute later it is still good, and no service is asked again.
        let asked = net.requests.count
        _ = await listen(brain.answer("sure?", in: UUID()))
        #expect(net.requests.count == asked)
    }

    @Test func aNetworkThatIsAwayDoesNotSilenceIt() async throws {
        let door = ScriptedDoor([.text("Hello.")]), live = try await opened(door)
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org", "1click.chaindefuser.com", "api.hyperliquid.xyz", "api.kraken.com"]
        #expect(await listen(try #require(live.brain).answer("hi", in: UUID())).text == "Hello.")
        #expect(door.asks[0].messages[1].text.contains("can't be read right now"))
    }

    @Test func aLogOutTakesChatsAndFactsAlong() async throws {
        let door = ScriptedDoor([ScriptedDoor.call("remember", #"{"fact":"I buy ETH every friday"}"#)], [.text("Noted.")]), live = try await opened(door), brain = try #require(live.brain)
        try await live.unlock(.faceID)
        _ = await listen(brain.answer("remember that I buy ETH every friday", in: UUID()))
        for _ in 0..<200 where (try? String(contentsOf: memory, encoding: .utf8).contains("friday")) != true { try await Task.sleep(for: .milliseconds(5)) }
        #expect(brain.facts.count == 1 && FileManager.default.fileExists(atPath: memory.path()))
        try await live.logOut(.faceID)
        // The yes goes too: whoever is next is asked again.
        #expect(!FileManager.default.fileExists(atPath: memory.path()) && brain.facts.isEmpty && !brain.settings.isAgreed)
        #expect(await brain.saved().isEmpty)
    }

    /// The answer that would have kept a fact is still being written while its owner logs out.
    @Test func anAnswerUnderWayLeavesNothingBehind() async throws {
        let gate = Gate(), door = ScriptedDoor([ScriptedDoor.call("remember", #"{"fact":"I buy ETH every friday"}"#)], [.text("Noted.")]), live = try await opened(door), brain = try #require(live.brain)
        try await live.unlock(.faceID)
        door.gate = gate
        let talking = Task { await listen(brain.answer("remember that I buy ETH every friday", in: UUID())) }
        await gate.arrival()
        try await live.logOut(.faceID)
        await gate.open()
        _ = await talking.value
        try await Task.sleep(for: .milliseconds(100))
        #expect(brain.facts.isEmpty && (try? String(contentsOf: memory, encoding: .utf8).contains("friday")) != true)
        #expect(await brain.saved().isEmpty)
    }

    /// The app was killed between the key and the chats. The next start finishes it, before anybody else's wallet is here.
    @Test func aLogOutThatWasCutShortIsFinished() async throws {
        let live = try await opened(ScriptedDoor([.text("Hi.")])), brain = try #require(live.brain)
        _ = await listen(brain.answer("my secret plan", in: UUID()))
        for _ in 0..<200 where !FileManager.default.fileExists(atPath: memory.path()) { try await Task.sleep(for: .milliseconds(5)) }
        store.items = [:]
        _ = try await start(ScriptedDoor())
        #expect(!FileManager.default.fileExists(atPath: memory.path()))
    }

    // MARK: A card pays once

    enum Move: CaseIterable { case swap, send }
    /// Where iOS ends the app while a card is being approved.
    enum Kill: CaseIterable { case beforeTheFace, signedAndNotSent, sentAndNotAnswered, answeredAndNotSaved, saved }

    /// Once the key has signed, the card it signed for never comes back open, the agent knows of the yes, and there is no second payment for it.
    @Test(arguments: Move.allCases, Kill.allCases) func aCardPaysOnceWhereverTheAppIsEnded(_ move: Move, _ kill: Kill) async throws {
        let (live, agent, slot) = try await carded(move), gate = Gate(), before = try Data(contentsOf: memory), left: URL
        try await price(slot, live)
        switch kill {
        case .beforeTheFace:
            net.slow["quote"] = gate
            async let tapped = tap(slot, live, agent)
            await gate.arrival()
            left = try files()
            callOff(slot)
            await gate.open()
            await tapped
        case .signedAndNotSent:
            net.submit = .lost
            await tap(slot, live, agent)
            left = try files(chat: before)
            net.submit = .accepted
        case .sentAndNotAnswered:
            net.slow["submit-intent"] = gate
            async let tapped = tap(slot, live, agent)
            await gate.arrival()
            left = try files()
            await gate.open()
            await tapped
        case .answeredAndNotSaved:
            await tap(slot, live, agent)
            left = try files(chat: before)
        case .saved:
            await tap(slot, live, agent)
            try await until { (try? String(contentsOf: memory, encoding: .utf8).contains("approved")) == true }
            left = try files()
        }

        let door = ScriptedDoor([.text("Let me see.")]), next = try await start(door, in: left), reopened = AgentModel(), brain = try #require(next.brain)
        brain.settings.isAgreed = true
        _ = try await next.snapshot()
        reopened.connect(brain)
        try await until { reopened.chats.count == 1 }
        let card = try #require(reopened.chats[0].card(slot.id)), paid = net.submitted.count
        if kill == .beforeTheFace {
            // Nothing was signed, so it is as open as it was, and goes once.
            #expect(card.past == nil && !card.hasMovedMoney && paid == 0)
            try await price(card, next)
            await tap(card, next, reopened)
            #expect(card.hasMovedMoney && net.submitted.count == 1)
            return
        }
        let record = try #require(await next.moves().first)
        #expect(card.past?.outcome == .approved(record.id) && card.hasMovedMoney)
        _ = await listen(brain.answer("did it go?", in: reopened.chats[0].id))
        let told = door.asks[0].messages.map(\.text).joined(separator: "\n")
        #expect(told.contains("they approved it") && !told.contains("not approved yet"))
        // Even a screen that shows it open by mistake can't pay again, however often it is tapped. The engine's own warning is said only once.
        let stray = CardSlot(id: slot.id, card: Self.card(move), candles: nil)
        for _ in 0..<2 {
            try await price(stray, next)
            await tap(stray, next, reopened)
            #expect(problem(stray) == .alreadySent)
        }
        #expect(net.submitted.count == paid && net.sent.filter { $0 == "submit-intent" }.count == 1)
    }

    /// The money came back, so the same card may go once more. What it stands for after a restart is the second one, also when the chat only knew of the first.
    @Test(arguments: Move.allCases) func aCardWhoseMoneyCameBackCanGoAgain(_ move: Move) async throws {
        let (live, agent, slot) = try await carded(move)
        try await price(slot, live)
        await tap(slot, live, agent)
        let first = try #require(tracked(slot))
        net.report(try #require(net.submitted.last?["intents"]?.list?[0]["receiver_id"]?.text), "REFUNDED", ["refundedAmount": "9990000"])
        for await update in live.updates(to: first) { track(update, on: slot, agent) }
        #expect(tracked(slot)?.status == .refunded)
        try await until { (try? String(contentsOf: memory, encoding: .utf8).contains("failed")) == true }
        let before = try Data(contentsOf: memory)
        #expect(try await outcome(of: slot, in: files()) == .failed, "Back in the balance, and the chat says so")

        again(slot)
        try await price(slot, live)
        await tap(slot, live, agent)
        let second = try #require(tracked(slot))
        #expect(second.id != first.id && net.submitted.count == 2)
        #expect(try await outcome(of: slot, in: files(chat: before)) == .approved(second.id))
    }

    /// Ten dollars go as six and four, the six get through and the four come back. Another try is about the four, or the six would go twice.
    @Test(arguments: Move.allCases) func tryingAgainOffersOnlyWhatCameBack(_ move: Move) async throws {
        let (live, agent, slot) = try await carded(move, holding: [PretendNetwork.usdcNear: 6_000_000, PretendNetwork.usdcBase: 4_000_000]), chat = agent.chats[0]
        try await price(slot, live)
        await tap(slot, live, agent)
        try #require(net.submitted.count == 2)
        for (intent, units) in net.submitted.map({ ($0, $0["intents"]!.list![0]["tokens"]!.stableText) }) {
            let address = try #require(intent["intents"]?.list?[0]["receiver_id"]?.text)
            if units.contains("6000000") { net.report(address, "SUCCESS", ["amountOut": move == .swap ? "2990000000000000" : "5990000", "destinationChainTxHashes": [["hash": "0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041", "explorerUrl": ""]]]) } else {
                net.report(address, "REFUNDED", ["refundedAmount": "4000000"])
            }
        }
        for await update in live.updates(to: try #require(tracked(slot))) { track(update, on: slot, agent) }
        #expect(tracked(slot)?.status == .refunded && tracked(slot)?.back == 4 && tracked(slot)?.arrived != nil)

        again(slot)
        #expect(amount(slot) == 4)
        // Money has moved, so the chat keeps saying so: no way back to before it, and no second go at the whole wish.
        #expect(slot.hasMovedMoney && !chat.canDrop(from: chat.turns[0]))
        // The six that arrived are not the sender's any more, and what came back is.
        net.holdings = [PretendNetwork.usdcBase: 104_000_000]
        _ = try await live.snapshot()
        try await price(slot, live)
        await tap(slot, live, agent)
        #expect(net.submitted.count == 3 && net.submitted.last?["intents"]?.list?[0]["tokens"]?.stableText.contains("\"4000000\"") == true, "\(net.submitted.last?.stableText ?? "")")
    }

    /// Deleted while the answer was on its way, and brought back before it came or after.
    @Test(arguments: [true, false]) func aChatThatWasGoneForAMomentKnowsOfTheYes(isBackInTime: Bool) async throws {
        let (live, agent, slot) = try await carded(.swap), gate = Gate(), chat = agent.chats[0]
        try await price(slot, live)
        net.slow["submit-intent"] = gate
        async let tapped = tap(slot, live, agent)
        await gate.arrival()
        agent.delete(chat)
        if isBackInTime { agent.bringBack() }
        await gate.open()
        await tapped
        if !isBackInTime { agent.bringBack() }
        let move = try #require(tracked(slot)).id
        #expect(agent.chats.count == 1 && slot.hasMovedMoney)
        #expect(await live.brain?.saved().first?.turns.last?.cards.first?.outcome == .approved(move))
        #expect(try await outcome(of: slot, in: files()) == .approved(move))
    }

    /// 1Click takes its time, and somebody asks meanwhile.
    @Test func whileTheAnswerIsOnItsWayTheAgentKnowsOfTheYes() async throws {
        let (live, agent, slot) = try await carded(.send), gate = Gate(), door = ScriptedDoor([.text("Let me see.")])
        try await price(slot, live)
        net.slow["submit-intent"] = gate
        async let tapped = tap(slot, live, agent)
        await gate.arrival()
        #expect(slot.hasMovedMoney, "Nobody can take it back any more")
        // The same chat and the same record, with a door to listen at.
        let other = try await start(door), brain = try #require(other.brain)
        // A brain alone has no wallet to look at.
        defer { withExtendedLifetime(other) {} }
        brain.settings.isAgreed = true
        _ = await listen(brain.answer("did it go?", in: agent.chats[0].id))
        let told = door.asks[0].messages.map(\.text).joined(separator: "\n")
        #expect(told.contains("they approved it") && !told.contains("not approved yet"))
        await gate.open()
        await tapped
    }

    // MARK: One wish, one payment

    /// "Make it 5" while the card for 10 is open. After that the 10 can't be approved, not here and not after the app was closed, and the 5 goes once.
    @Test(arguments: Move.allCases) func aReplacedCardCantBeApproved(_ move: Move) async throws {
        let (live, agent, slot, newer) = try await changed(move)
        try await price(newer, live)
        #expect(isReplaced(slot) && !isOpen(slot) && !isReplaced(newer) && isOpen(newer))
        await tap(slot, live, agent)
        #expect(net.submitted.isEmpty && tracked(slot) == nil)

        let next = try await start(ScriptedDoor(), in: files()), reopened = AgentModel()
        _ = try await next.snapshot()
        reopened.connect(try #require(next.brain))
        try await until { reopened.chats.count == 1 }
        let old = try #require(reopened.chats[0].card(slot.id)), new = try #require(reopened.chats[0].card(newer.id))
        #expect(old.past == nil && isReplaced(old) && !isOpen(old) && new.past == nil && !isReplaced(new))
        await tap(old, next, reopened)
        #expect(net.submitted.isEmpty)
        try await price(new, next)
        await tap(new, next, reopened)
        #expect(net.submitted.count == 1 && new.hasMovedMoney)
        // Even a screen that shows the old one open by mistake can't pay for it. The engine knows that both were one wish.
        let stray = CardSlot(id: slot.id, card: Self.card(move), candles: nil)
        try await price(stray, next)
        await tap(stray, next, reopened)
        #expect(problem(stray) == .alreadySent && net.submitted.count == 1)
    }

    /// The 10 are on their way when the card for 5 comes in. They go on and stay in sight, and the 5 don't follow them, until the 10 are back.
    @Test(arguments: Move.allCases) func anApprovalUnderWayIsLeftAlone(_ move: Move) async throws {
        let gate = Gate()
        var tapped: Task<Void, Never>?
        let (live, agent, slot, newer) = try await changed(move) { slot, live, agent in
            net.slow["submit-intent"] = gate
            tapped = Task { await tap(slot, live, agent) }
            await gate.arrival()
        }
        #expect(isReplaced(slot) && isUnderWay(slot))
        await gate.open()
        await tapped?.value
        let first = try #require(tracked(slot))
        #expect(net.submitted.count == 1 && slot.hasMovedMoney)
        #expect(await live.brain?.saved().first?.turns[1].cards.first?.outcome == .approved(first.id))
        _ = try await live.snapshot()
        try await price(newer, live)
        await tap(newer, live, agent)
        #expect(problem(newer) == .alreadySent && net.submitted.count == 1, "One wish was paid twice")

        net.report(try #require(net.submitted[0]["intents"]?.list?[0]["receiver_id"]?.text), "REFUNDED", ["refundedAmount": "10000000"])
        for await update in live.updates(to: first) { track(update, on: slot, agent) }
        try await price(newer, live)
        await tap(newer, live, agent)
        #expect(net.submitted.count == 2 && newer.hasMovedMoney)
    }

    /// The face said no to the 10 while the card for 5 came in. Nothing went, so the 10 are closed now.
    @Test func anApprovalThatCameToNothingLeavesItClosed() async throws {
        let gate = Gate()
        var tapped: Task<Void, Never>?
        let (_, _, slot, _) = try await changed(.swap) { slot, live, agent in
            net.slow["quote"] = gate
            tapped = Task { await tap(slot, live, agent) }
            await gate.arrival()
        }
        #expect(isUnderWay(slot))
        callOff(slot)
        await gate.open()
        await tapped?.value
        #expect(net.submitted.isEmpty && !isUnderWay(slot) && isReplaced(slot) && !isOpen(slot))
    }

    /// Somebody changes the amount while the face is still being asked for. What would have gone is not on the card any more, so nothing goes, and the new amount needs a yes of its own.
    @Test func aChangeCallsTheApprovalOff() async throws {
        let (live, agent, slot) = try await carded(.send), gate = Gate()
        try await price(slot, live)
        guard case .send(let card) = slot.live else { return }
        net.slow["quote"] = gate
        async let tapped = tap(slot, live, agent)
        await gate.arrival()
        card.send?.entry.take(percent: 100, of: 7)
        card.edited()
        await gate.open()
        await tapped
        #expect(net.submitted.isEmpty && tracked(slot) == nil && !card.isReady && card.isOpen)
        try await price(slot, live)
        await tap(slot, live, agent)
        #expect(net.submitted.count == 1 && net.submitted[0]["intents"]?.list?[0]["tokens"]?.stableText.contains("\"7000000\"") == true)
    }

    /// Two moves they want are two cards that work, also the older one, which is not in the last answer any more.
    @Test(arguments: Move.allCases) func twoWishesArePaidBoth(_ move: Move) async throws {
        let (live, agent, slot, newer) = try await changed(move, says: move == .swap ? "also swap 5 USDC to NEAR" : "also send 5 USDC on Base to \(TestWallet.new)", card: move == .swap ? "NEAR" : "A2")
        #expect(!isReplaced(slot) && isOpen(slot) && isOpen(newer))
        for card in [slot, newer] {
            _ = try await live.snapshot()
            try await price(card, live, isLast: card === newer)
            await tap(card, live, agent)
            let sent = try #require(tracked(card))
            net.settle()
            for await update in live.updates(to: sent) { track(update, on: card, agent) }
        }
        #expect(net.submitted.count == 2 && slot.hasMovedMoney && newer.hasMovedMoney)
    }

    /// The card with its price, then a message that changes it, and the card for that. `meanwhile` runs while the model is still thinking about the message.
    private func changed(_ move: Move, says: String = "make it 5", card: String? = nil, meanwhile: (CardSlot, LiveWallet, AgentModel) async throws -> Void = { _, _, _ in }) async throws -> (LiveWallet, AgentModel, CardSlot, CardSlot) {
        let call = switch move {
        case .swap: ScriptedDoor.call("swap", #"{"from":"USDC","to":"\#(card ?? "ETH")","amount":"5"}"#)
        case .send: ScriptedDoor.call("send", #"{"coin":"USDC","to":"\#(card ?? "A1")","network":"base","amount":"5"}"#)
        }
        let door = ScriptedDoor([call], [.text("Changed.")]), thought = Gate(), (live, agent, slot) = try await carded(move, then: door)
        try await price(slot, live)
        door.gate = thought
        agent.send(says)
        await thought.arrival()
        try await meanwhile(slot, live, agent)
        await thought.open()
        try await until { !agent.isWorking }
        return (live, agent, slot, try #require(agent.chats.first?.turns.last?.answer.cards.first))
    }

    private func isReplaced(_ slot: CardSlot) -> Bool {
        switch slot.live {
        case .swap(let card): card.isReplaced
        case .send(let card): card.isReplaced
        default: false
        }
    }

    private func isOpen(_ slot: CardSlot) -> Bool {
        switch slot.live {
        case .swap(let card): card.isOpen
        case .send(let card): card.isOpen
        default: false
        }
    }

    private func isUnderWay(_ slot: CardSlot) -> Bool {
        switch slot.live {
        case .swap(let card): card.swap?.approving.isUnderWay == true
        case .send(let card): card.send?.approving.isUnderWay == true
        default: false
        }
    }

    private static func card(_ move: Move) -> AgentCard {
        switch move {
        case .swap: .swap(.init(from: "USDC", to: "ETH", pay: 10, slippage: Decimal(string: "0.005")!))
        case .send: .send(.init(coin: "USDC", network: WalletNetwork(.base), address: TestWallet.friend, amount: 10))
        }
    }

    /// Somebody asked, and the card is in the chat and on file.
    private func carded(_ move: Move, holding: [String: UInt128]? = nil, then next: ScriptedDoor = ScriptedDoor()) async throws -> (LiveWallet, AgentModel, CardSlot) {
        let call = switch move {
        case .swap: ScriptedDoor.call("swap", #"{"from":"USDC","to":"ETH","amount":"10"}"#)
        case .send: ScriptedDoor.call("send", #"{"coin":"USDC","to":"A1","network":"base","amount":"10"}"#)
        }
        let live = try await opened(FirstThen(ScriptedDoor([call], [.text("Ready.")]), 2, next)), agent = AgentModel()
        if let holding { net.holdings = holding }
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        agent.connect(try #require(live.brain))
        agent.send(move == .swap ? "swap 10 USDC to ETH" : "send 10 USDC on Base to \(TestWallet.friend)")
        try await until { !agent.isWorking }
        let slot = try #require(agent.chats.first?.turns.first?.answer.cards.first)
        try await until { (try? String(contentsOf: memory, encoding: .utf8).contains(slot.id.uuidString)) == true }
        return (live, agent, slot)
    }

    /// All that is left when iOS ends the app: the files as they are right now. `chat` stands in for a chat that had not been written again yet.
    private func files(chat: Data? = nil) throws -> URL {
        let copy = URL.temporaryDirectory.appending(path: UUID().uuidString), record = "activity.json"
        try FileManager.default.createDirectory(at: copy, withIntermediateDirectories: true)
        try (chat ?? Data(contentsOf: memory)).write(to: copy.appending(path: "agent.json"))
        try? Data(contentsOf: folder.appending(path: record)).write(to: copy.appending(path: record))
        return copy
    }

    /// What the card says after a start with these files.
    private func outcome(of slot: CardSlot, in place: URL) async throws -> AgentCardOutcome? {
        let next = try await start(ScriptedDoor(), in: place), reopened = AgentModel()
        reopened.connect(try #require(next.brain))
        try await until { reopened.chats.count == 1 }
        return reopened.chats[0].card(slot.id)?.past?.outcome
    }

    /// Waits for a new price, as the card does while somebody looks at it.
    private func price(_ slot: CardSlot, _ live: LiveWallet, isLast: Bool = true) async throws {
        let find: (WalletCoin.ID) -> WalletCoin? = { id in live.lastSnapshot?.coins.first { $0.id == id } }, asking: Task<Void, Never>
        switch slot.live {
        case .swap(let card):
            card.prepare(find, isLoaded: true)
            let old = card.swap?.quote?.id
            card.renew()
            try #require(card.watch(balance: 100, isLast: isLast).isOn, "It doesn't ask for a price")
            asking = Task { await card.swap?.keepQuoted(balance: 100, service: live) }
            try await until { card.isReady && card.swap?.quote?.id != old }
        case .send(let card):
            card.prepare(find, isLoaded: true, service: live)
            let old = card.send?.quote?.id
            card.renew()
            try #require(card.watch(balance: 100, isLast: isLast).isOn, "It doesn't ask for a price")
            asking = Task { await card.keepQuoted(balance: 100) }
            try await until { card.isReady && card.send?.quote?.id != old }
        default:
            Issue.record("no card about money")
            return
        }
        asking.cancel()
    }

    /// What its button does.
    private func tap(_ slot: CardSlot, _ live: LiveWallet, _ agent: AgentModel) async {
        switch slot.live {
        case .swap(let card): _ = await card.approve(.faceID, service: live) { agent.noted($0, on: slot) }
        case .send(let card): _ = await card.approve(.faceID) { agent.noted($0, on: slot) }
        default: break
        }
    }

    private func callOff(_ slot: CardSlot) {
        if case .swap(let card) = slot.live { card.swap?.approving.callOff() }
        if case .send(let card) = slot.live { card.send?.approving.callOff() }
    }

    private func tracked(_ slot: CardSlot) -> WalletActivity? {
        switch slot.live {
        case .swap(let card): card.swap?.tracked
        case .send(let card): card.send?.tracked
        default: nil
        }
    }

    private func amount(_ slot: CardSlot) -> Decimal? {
        switch slot.live {
        case .swap(let card): card.swap?.entry.amount
        case .send(let card): card.send?.entry.amount
        default: nil
        }
    }

    private func track(_ update: WalletActivity, on slot: CardSlot, _ agent: AgentModel) {
        switch slot.live {
        case .swap(let card):
            card.swap?.track(update)
            card.checkForFailure { agent.noted($0, on: slot) }
        case .send(let card):
            card.send?.track(update)
            card.checkForFailure { agent.noted($0, on: slot) }
        default: break
        }
    }

    private func problem(_ slot: CardSlot) -> WalletProblem? {
        switch slot.live {
        case .swap(let card): card.swap?.problem
        case .send(let card): card.trouble
        default: nil
        }
    }

    private func again(_ slot: CardSlot) {
        if case .swap(let card) = slot.live { card.again() }
        if case .send(let card) = slot.live { card.again() }
    }

    private func until(_ isTrue: () async -> Bool) async throws {
        for _ in 0..<1000 {
            if await isTrue() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        Issue.record("it never happened")
    }
}
