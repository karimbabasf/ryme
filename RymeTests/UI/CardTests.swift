import Foundation
import Testing
@testable import Ryme

/// Cards only fill in what the wallet's own pages do. These are the ways one could still get it wrong.
@MainActor
struct CardTests {
    private let wallet = SampleWallet(arguments: ["-sample", "full", "-fast"])
    private var find: (WalletCoin.ID) -> WalletCoin? { { id in SampleData.coins.first { $0.id == id }.map { coin in
        var coin = coin
        coin.balance = SampleData.balances[id] ?? 0
        return coin
    } } }

    private func swapCard(_ pay: Decimal = 4) -> SwapCardModel {
        let card = SwapCardModel(.init(from: "sol", to: "usdc", pay: pay, slippage: 0.005))
        card.prepare(find, isLoaded: true)
        return card
    }

    @Test func theAmountIsExactlyWhatWasAsked() {
        let exact = Decimal(string: "1.250400000000000001")!
        let card = SwapCardModel(.init(from: "eth", to: "usdc", pay: exact, slippage: 0.01))
        card.prepare(find, isLoaded: true)
        #expect(card.swap?.entry.amount == exact)
        #expect(card.swap?.slippage == .loose)
    }

    @Test func turnedAroundItPaysWithWhatWouldHaveComeIn() async {
        let card = swapCard(), balance = find("sol")!.balance
        let asking = Task { await card.swap?.keepQuoted(balance: balance, service: wallet) }
        for _ in 0..<200 where card.swap?.quote == nil { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
        let get = card.swap!.quote!.get
        card.flip(find)
        #expect(card.swap?.from == "usdc" && card.swap?.to == "sol")
        #expect(card.swap?.entry.amount == min(get, find("usdc")!.balance).rounded(2, .down))
        #expect(card.swap?.quote == nil, "The old price must not stand on the new swap")
    }

    @Test func dollarsAreSaidToTheCentAndNeverRoundedUp() {
        let usdc = find("usdc")!, sol = find("sol")!
        #expect(usdc.said(Decimal(string: "785.8982")!) == "785.89 USDC" && usdc.said(Decimal(string: "785.899999")!) == "785.89 USDC")
        #expect(usdc.said(1200) == "1,200.00 USDC" && usdc.said(0) == "0 USDC" && usdc.said(Decimal(string: "0.004")!) == "0.004 USDC")
        #expect(sol.said(Decimal(string: "2.09243")!) == "2.0924 SOL")
    }

    @Test func turnedAroundItNeverPaysMoreThanThereIs() {
        let card = swapCard(8)
        card.flip(find)
        #expect(card.swap!.entry.amount <= find("usdc")!.balance)
    }

    @Test func aPriceThatRanOutCantBeApproved() async {
        let card = swapCard(), wallet = SampleWallet(arguments: ["-sample", "full", "-fast", "-short-prices"]), balance = find("sol")!.balance
        let asking = Task { await card.swap?.keepQuoted(balance: balance, service: wallet) }
        for _ in 0..<200 where card.swap?.quote == nil { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
        #expect(card.isReady)
        await card.expire()
        #expect(card.isOld && !card.isReady)
        #expect(await card.approve(.faceID, service: wallet) { _ in } == .noPrice)
        #expect(card.swap?.tracked == nil)
    }

    @Test func onlyTheNewestAnswerAsksForPrices() {
        let card = swapCard()
        #expect(card.watch(balance: 10, isLast: true).isOn)
        #expect(!card.watch(balance: 10, isLast: false).isOn)
        #expect(card.decline())
        #expect(!card.watch(balance: 10, isLast: true).isOn)
    }

    @Test func aCoinNobodyKnowsIsNoSwap() {
        let card = SwapCardModel(.init(from: "sol", to: "made-up", pay: 1))
        card.prepare(find, isLoaded: false)
        #expect(!card.isUnknown)
        card.prepare(find, isLoaded: true)
        #expect(card.isUnknown && card.swap == nil)
        var notes: [AgentCardOutcome] = []
        card.checkForFailure { notes.append($0) }
        card.checkForFailure { notes.append($0) }
        #expect(notes == [.failed])
    }

    // MARK: A send, part by part

    // On two lines: in one `static let` the second closure comes out as the first one (Swift 6.4).
    private static let base = SampleData.coins.first { $0.id == "usdc" }!.networks[0]
    private static let solana = SampleData.coins.first { $0.id == "sol" }!.networks[0]
    private static let home = SampleData.address(on: base), other = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359"
    private static let whole = SendDraft(coin: "usdc", network: base, address: home, amount: 25)

    private func sendCard(_ draft: SendDraft) -> SendCardModel {
        let card = SendCardModel(draft)
        card.prepare(find, isLoaded: true, service: wallet)
        return card
    }

    /// Asks for a price the way the view does, as long as the card wants one.
    private func price(_ card: SendCardModel, balance: Decimal = 800) async {
        guard card.watch(balance: balance, isLast: true).isOn else { return }
        let asking = Task { await card.keepQuoted(balance: balance) }
        for _ in 0..<200 where !card.isReady && card.send?.problem == nil { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
    }

    @Test func aSendGoesNowhereButToItsAddress() async {
        let address = SampleData.address(on: Self.solana), card = sendCard(SendDraft(coin: "sol", network: Self.solana, address: address, amount: 1))
        #expect(!card.isReady)
        await price(card)
        #expect(card.isReady && card.send?.quote?.request == WalletSendRequest(coin: "sol", network: Self.solana, address: address, amount: 1))
        // Another amount needs another quote first.
        card.send?.entry.type("2")
        #expect(!card.isReady)
    }

    private enum Part: CaseIterable { case coin, network, address, amount }

    private static func without(_ parts: [Part]) -> SendDraft {
        SendDraft(coin: parts.contains(.coin) ? nil : "usdc", network: parts.contains(.network) ? nil : base, address: parts.contains(.address) ? nil : home, amount: parts.contains(.amount) ? nil : 25)
    }

    private func fill(_ part: Part, _ card: SendCardModel) {
        switch part {
        case .coin: card.pick(find("usdc")!, service: wallet)
        case .network: card.pick(Self.base)
        case .address:
            card.send?.address = Self.home
            card.readAddress()
        case .amount: card.send?.entry.type("25")
        }
    }

    /// Whatever is missing, and in whatever order it is filled in: there is no price and no yes before all of it is there, and then for exactly that.
    @Test func nothingCanBeApprovedBeforeEveryPartIsThere() async {
        let sets = (1..<16).map { mask in Part.allCases.enumerated().filter { mask & (1 << $0.offset) != 0 }.map(\.element) }
        for parts in sets {
            let card = sendCard(Self.without(parts))
            #expect(card.draft == Self.without(parts), "\(parts): it filled something in by itself")
            for part in parts {
                #expect(card.request == nil && !card.isReady && !card.watch(balance: 800, isLast: true).isOn, "\(parts) without \(part)")
                #expect(await card.approve(.faceID) { _ in } == .noPrice)
                fill(part, card)
            }
            #expect(card.draft == Self.whole && card.request == WalletSendRequest(coin: "usdc", network: Self.base, address: Self.home, amount: 25), "\(parts): \(card.draft)")
            await price(card)
            #expect(card.isReady && card.send?.quote?.request == card.request, "\(parts)")
        }
    }

    /// Each change by hand ends the price that was there, and with it the yes to it.
    @Test func aPriceIsForWhatIsOnTheCard() async {
        let changes: [(String, (SendCardModel) -> Void)] = [
            ("amount", { $0.send?.entry.type("26") }), ("network", { $0.pick(find("usdc")!.networks[3]) }), ("coin", { $0.pick(find("eth")!, service: wallet) }),
            ("address", { $0.send?.address = Self.other; $0.readAddress() }), ("no address", { $0.send?.address = ""; $0.readAddress() }),
        ]
        for (name, change) in changes {
            let card = sendCard(Self.whole)
            await price(card)
            #expect(card.isReady)
            change(card)
            #expect(!card.isReady, "\(name)")
            #expect(await card.approve(.faceID) { _ in } == .noPrice, "\(name)")
            #expect(card.send?.tracked == nil)
        }
    }

    /// The network they said stays while the address is missing, and for another address that has it. One it can't be reached over goes.
    @Test func theNetworkTheySaidStaysWhereItFits() {
        let card = sendCard(Self.whole), usdc = find("usdc")!
        func to(_ address: String) -> WalletNetwork? {
            card.send?.address = address
            card.readAddress()
            return card.draft.network
        }
        #expect(to("") == Self.base && to(Self.other) == Self.base)
        // On Solana there is only one, and it comes back to theirs after that.
        #expect(to(SampleData.address(on: Self.solana)) == Self.solana && to(Self.home) == Self.base)
        card.pick(usdc.networks[3])
        #expect(to(Self.other) == usdc.networks[3], "The one they tapped counts from then on")
        // Nobody named one: it is asked for each time.
        let open = sendCard(SendDraft(coin: "usdc", address: Self.home, amount: 25))
        #expect(open.draft.network == nil && open.send?.choices.count == 3)
        // One that the coin doesn't go over is none.
        #expect(sendCard(SendDraft(coin: "sol", network: Self.base, amount: 1)).draft.network == nil)
        // They said "on Base", and Solana can't go there. The only other network waits for a tap too, also when the page tells of the address once more.
        let named = sendCard(SendDraft(coin: "sol", address: SampleData.address(on: Self.solana), amount: 1))
        named.readAddress()
        #expect(named.draft.network == nil && named.request == nil && named.send?.choices == [Self.solana])
        named.pick(Self.solana)
        #expect(named.request?.network == Self.solana)
        named.send?.address = ""
        named.readAddress()
        named.send?.address = SampleData.address(on: Self.solana)
        named.readAddress()
        #expect(named.draft.network == Self.solana, "An address they give themselves has only this one")
    }

    /// Both can be changed, and the card says what is wrong, where it once was a dead end.
    @Test func aCoinThatCantGoToThatAddressSaysSo() async {
        let card = sendCard(SendDraft(coin: "btc", address: SampleData.address(on: Self.solana), amount: 1))
        #expect(card.request == nil && card.isOpen && card.send?.addressNote?.contains("Bitcoin can't go to this address. It is on the Solana network") == true)
        card.pick(find("sol")!, service: wallet)
        #expect(card.send?.addressNote == nil && card.draft == SendDraft(coin: "sol", network: Self.solana, address: SampleData.address(on: Self.solana)), "One Bitcoin is not one Solana")
        // One this wallet doesn't have is asked for again.
        let unknown = sendCard(SendDraft(coin: "made-up", address: Self.home, amount: 25))
        #expect(unknown.isPrepared && unknown.send == nil && unknown.draft == SendDraft(address: Self.home, amount: 25))
    }

    @Test func onlyPeopleTheyPaidWhereTheirSettingsSaySo() async {
        let card = sendCard(Self.whole)
        card.onlyTo = [Self.other]
        #expect(card.request == nil && !card.isAllowed)
        card.onlyTo = [Self.home.lowercased()]
        #expect(card.request != nil)
        await price(card)
        #expect(card.isReady)
        card.onlyTo = []
        #expect(!card.isReady)
    }

    /// What can be tapped: their own words first, then people who really got something. Never one that can't get this coin, and no more than four.
    @Test func whoIsOffered() {
        let usdc = find("usdc")!, refunded = SampleData.history.first { $0.id == "a4" }!, history = SampleData.paid + [refunded]
        func offers(_ draft: SendDraft, _ coin: WalletCoin, onlyPaid: Bool = false) -> [String] {
            AddressOffer.all(draft, coin, history: history, onlyPaid: onlyPaid, find: find, networks: wallet.networks).map(\.address)
        }
        let third = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", known = [third, Self.home, SampleData.address(on: Self.solana), "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"]
        #expect(offers(SendDraft(known: known), usdc) == [third, Self.home, SampleData.address(on: Self.solana), Self.other])
        #expect(offers(SendDraft(network: Self.base, known: known), usdc) == [third, Self.home, Self.other], "Solana can't be reached over Base")
        #expect(offers(SendDraft(known: known), usdc, onlyPaid: true) == [Self.home, Self.other])
        #expect(offers(SendDraft(known: []), find("sol")!) == [], "That one came back, so nobody got it")
        let notes = AddressOffer.all(SendDraft(known: known), usdc, history: history, onlyPaid: false, find: find, networks: wallet.networks).map(\.note)
        #expect(notes[0] == "From this chat" && notes[1].hasPrefix("Sent 40 USDC"))
        #expect(history.sends(to: Self.home.lowercased()).count == 1 && history.sends(to: third).isEmpty && history.sends(to: SampleData.address(on: Self.solana)).isEmpty)
    }

    /// An address in capitals, as some codes write it, comes back in small letters. They mean the same, and every other difference doesn't.
    @Test func anAddressInCapitalsIsTheSameOne() async throws {
        let store = MemoryStore(), suite = freshSuite(), net = PretendNetwork(), folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        _ = try await Vault(store: store, suite: suite).restore(phrase: phrase, password: "long enough")
        (net.holdings, net.now) = (["nep141:btc.omft.near": 100_000_000], Date())
        let live = try await LiveWallet(net.wallet(Vault(store: store, suite: suite), folder: folder), door: nil, memory: ChatStore(file: folder.appending(path: "agent.json")))
        try await live.unlock(.faceID)
        let coins = try await live.snapshot().coins, bitcoin = try #require(coins.first { $0.id == "BTC" && $0.balance > 0 }), card = SendCardModel(SendDraft(coin: "BTC", amount: Decimal(string: "0.01")!))
        card.prepare({ id in coins.first { $0.id == id } }, isLoaded: true, service: live)
        card.send?.address = "BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ"
        card.readAddress()
        #expect(card.draft.network?.id == "btc")
        await price(card, balance: bitcoin.balance)
        #expect(card.send?.quote?.request.address == "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq" && card.isReady, "\(String(describing: card.send?.problem))")
    }

    // MARK: A swap without its coin

    @Test func aSwapWithoutItsCoinAsksForIt() async {
        let card = SwapCardModel(.init(from: "usdc", to: nil, pay: 100))
        card.prepare(find, isLoaded: true)
        #expect(card.picksCoin && !card.isUnknown && !card.isReady && card.watch(balance: 800, isLast: true).ask?.request == nil && !card.canFlip(find))
        card.pick(find("eth")!)
        #expect(card.draft == SwapDraft(from: "usdc", to: "eth", pay: 100) && !card.isReady)
        let asking = Task { await card.swap?.keepQuoted(balance: 800, service: wallet) }
        for _ in 0..<200 where !card.isReady { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
        #expect(card.isReady && card.swap?.quote?.request.to == "eth")
        card.pick(find("sol")!)
        #expect(!card.isReady, "The old price must not stand for another coin")
        #expect(SwapCardModel(.init(from: "usdc", to: "eth", pay: nil)).draft.pay == nil)
    }

    /// What they change by hand reaches the brain, for the chat the card is in.
    @Test func whatTheyTapIsNoted() {
        final class Listener: AgentBrain {
            let settings = AgentSettings.fresh(isAgreed: true)
            var heard: [(AgentCard, UUID, UUID)] = []
            func warmUp() {}
            func answer(_ text: String, in chat: UUID) -> AsyncStream<AgentSignal> { AsyncStream { $0.finish() } }
            func noted(_ outcome: AgentCardOutcome, on card: UUID, in chat: UUID) {}
            func changed(_ card: AgentCard, _ id: UUID, in chat: UUID) { heard.append((card, id, chat)) }
            func rewind(_ chat: UUID, turns: Int) {}
            func forget(_ chat: UUID) {}
        }
        let agent = AgentModel(), brain = Listener(), answer = Answer(), slot = CardSlot(id: UUID(), card: .send(Self.without([.address])), candles: nil)
        answer.add(slot)
        let chat = ChatThread(title: "A", turns: [Turn("One", answer: answer)])
        agent.connect(brain, chats: [chat])
        agent.changed(.send(Self.whole), on: slot)
        #expect(brain.heard.count == 1 && brain.heard[0] == (.send(Self.whole), slot.id, chat.id))
        agent.changed(.send(Self.whole), on: CardSlot(id: UUID(), card: .balance, candles: nil))
        #expect(brain.heard.count == 1, "A card in no chat is nobody's")
    }

    /// The pages of the wallet and the cards in a chat, after all of it came back, all but a fee, a part, and an amount that nobody named.
    @Test(arguments: [(4, nil, 4), (3.5, nil, 3.5), (1.5, 2, 1.5), (nil, nil, 4), (0, nil, 4), (0, 2, 0)] as [(Decimal?, Decimal?, Decimal)], [WalletActivity.Status.refunded, .neverLeft])
    func anotherTryIsAboutWhatCameBack(_ ends: (back: Decimal?, arrived: Decimal?, offered: Decimal), _ status: WalletActivity.Status) {
        let coin = find("sol")!, solana = coin.networks[0], address = SampleData.address(on: solana)
        func ended(_ kind: WalletActivity.Kind) -> WalletActivity { WalletActivity(id: "1", kind: kind, date: .now, status: status, arrived: ends.arrived, back: ends.back) }
        let swap = SwapModel(from: coin, to: "usdc")
        swap.entry.take(percent: 100, of: 4)
        swap.track(ended(.swap(paid: 4, from: "sol", got: 500, to: "usdc")))
        swap.again()
        #expect(swap.entry.amount == ends.offered && swap.tracked == nil)

        let send = SendModel(coin: coin, service: wallet)
        send.address = address
        send.readAddress()
        send.entry.take(percent: 100, of: 4)
        send.track(ended(.sent(4, coin: "sol", to: address, network: solana)))
        send.again()
        #expect(send.entry.amount == ends.offered && send.tracked == nil && send.address == address && send.step == .edit)

        let card = swapCard(4)
        card.swap?.track(ended(.swap(paid: 4, from: "sol", got: 500, to: "usdc")))
        card.again()
        #expect(card.swap?.entry.amount == ends.offered && card.isOpen && card.wasApproved == (ends.arrived != nil))
        let sendCard = SendCardModel(.init(coin: "sol", network: solana, address: address, amount: 4))
        sendCard.prepare(find, isLoaded: true, service: wallet)
        sendCard.send?.track(ended(.sent(4, coin: "sol", to: address, network: solana)))
        sendCard.again()
        #expect(sendCard.send?.entry.amount == ends.offered && sendCard.isOpen && sendCard.wasApproved == (ends.arrived != nil))
    }

    @Test func approvedMoneyStaysInTheChat() async {
        let agent = AgentModel(), answer = Answer(), slot = CardSlot(id: UUID(), card: .swap(.init(from: "sol", to: "usdc", pay: 1, slippage: 0.005)), candles: nil)
        answer.add(slot)
        let chat = ChatThread(title: "A", turns: [Turn("One", answer: Answer("Hi")), Turn("Two", answer: answer)])
        agent.connect(SampleBrain(isFast: true), chats: [chat])
        #expect(chat.canDrop(from: chat.turns[0]))
        guard case .swap(let card) = slot.live else { return }
        card.prepare(find, isLoaded: true)
        let asking = Task { await card.swap?.keepQuoted(balance: 8, service: wallet) }
        for _ in 0..<200 where !card.isReady { try? await Task.sleep(for: .milliseconds(10)) }
        asking.cancel()
        #expect(await card.approve(.faceID, service: wallet) { agent.noted($0, on: slot) } == nil)
        #expect(card.wasApproved && answer.hasMovedMoney)
        #expect(!chat.canDrop(from: chat.turns[0]) && !chat.canDrop(from: chat.turns[1]))
    }
}
