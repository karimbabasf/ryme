import Foundation
import Testing
import WalletCore
@testable import Ryme

/// The findings of the security review of 2026-12-19, each as the promise it broke.
@MainActor
struct SecurityTests {
    let net = PretendNetwork()
    let store = MemoryStore()
    let suite = freshSuite()
    let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
    let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"

    private func vault() -> Vault { Vault(store: store, suite: suite) }
    private func start() async throws -> LiveWallet { try await LiveWallet(net.wallet(vault(), folder: folder)) }
    private func opened(_ holdings: [String: UInt128] = [PretendNetwork.usdcNear: 100_000_000]) async throws -> LiveWallet {
        _ = try await vault().restore(phrase: phrase, password: password)
        net.holdings = holdings
        let live = try await start()
        try await live.unlock(.faceID)
        _ = try await live.snapshot()
        return live
    }

    private func coin(_ id: String, _ live: LiveWallet) throws -> WalletCoin { try #require(live.lastSnapshot?.coins.first { $0.id == id }) }
    private var submits: Int { net.sent.filter { $0 == "submit-intent" }.count }

    private func readySend(_ live: LiveWallet, to address: String, on network: Ryme.Network = .base, _ amount: String = "25") async throws -> SendModel {
        let send = SendModel(coin: try coin("USDC", live), service: live)
        send.address = address
        send.readAddress()
        send.pick(WalletNetwork(network))
        send.entry.type(amount)
        await send.review()
        #expect(send.step == .review && send.quote != nil)
        return send
    }

    // MARK: Going back does not stop an approval

    /// The owner taps "Send with Face ID", sees the wrong address while the price is being fetched, and taps Back.
    @Test func goingBackBeforeFaceIDStopsTheSend() async throws {
        let live = try await opened()
        let send = try await readySend(live, to: friend), gate = Gate()
        net.slow["quote"] = gate
        let approval = Task { await send.submit(.faceID) }
        await gate.arrival()
        // Nothing is signed yet and Face ID has not been asked for. This is what the Back button does.
        send.edit()
        #expect(send.step == .edit)
        await gate.open()
        _ = await approval.value
        #expect(submits == 0, "Back was tapped before Face ID was even asked, and the send still went out")
        #expect(net.holdings[PretendNetwork.usdcNear] == 100_000_000)
        #expect(send.problem == nil && send.tracked == nil && !send.approving.isUnderWay)
        // Nothing is stuck: the same send can be looked at and approved again.
        await send.review()
        #expect(await send.submit(.faceID) == nil && submits == 1)
    }

    /// The key has signed and the transfer is on the wire. Back is too late, and the screen says so instead of losing it.
    @Test func goingBackAfterTheSignatureStillShowsTheSend() async throws {
        let live = try await opened()
        let send = try await readySend(live, to: friend), gate = Gate()
        net.slow["submit-intent"] = gate
        let approval = Task { await send.submit(.faceID) }
        await gate.arrival()
        send.edit()
        await gate.open()
        _ = await approval.value
        #expect(submits == 1 && send.tracked?.status == .moving)
    }

    /// The amount changes while Face ID is being asked for.
    @Test func changingTheAmountStopsTheSwap() async throws {
        let live = try await opened()
        let swap = SwapModel(from: try coin("USDC", live))
        swap.to = "ETH"
        swap.entry.type("100")
        let first = Task { await swap.keepQuoted(balance: 100, service: live) }
        while !swap.isReady { try await Task.sleep(for: .milliseconds(20)) }
        let gate = Gate()
        net.slow["quote"] = gate
        let approval = Task { await swap.submit(.faceID, service: live) }
        await gate.arrival()
        first.cancel()
        swap.entry.type("10")
        let second = Task { await swap.keepQuoted(balance: 100, service: live) }
        while swap.approving.isUnderWay, !swap.isQuoting { await Task.yield() }
        await gate.open()
        _ = await approval.value
        second.cancel()
        #expect(submits == 0 && swap.tracked == nil)
    }

    // MARK: The password confirms a price that is no longer on screen

    /// Face ID said no, so the bar takes the password. The owner lowers the amount and taps Confirm while the new price is on its way.
    @Test func thePasswordSignsTheAmountOnScreen() async throws {
        let live = try await opened()
        let swap = SwapModel(from: try coin("USDC", live))
        swap.to = "ETH"
        swap.entry.type("100")
        let first = Task { await swap.keepQuoted(balance: 100, service: live) }
        while swap.quote == nil || swap.isQuoting { try await Task.sleep(for: .milliseconds(20)) }
        #expect(swap.quote?.request.pay == 100)
        store.faceAnswer = .faceUnavailable
        #expect(await swap.submit(.faceID, service: live) == .faceIDRefused)

        // The amount changes. SwiftUI cancels the old task and starts a new one, which shows "getting a price".
        first.cancel()
        let gate = Gate()
        net.slow["quote"] = gate
        swap.entry.type("10")
        let second = Task { await swap.keepQuoted(balance: 100, service: live) }
        await gate.arrival()
        #expect(swap.isQuoting && swap.entry.amount == 10)
        // "Confirm" is live: ApproveBar switches it off only for an empty password.
        let problem = await swap.submit(.password(password), service: live)
        await gate.open()
        second.cancel()
        let paid = net.submitted.compactMap { $0["intents"]?.list?[0]["tokens"]?[PretendNetwork.usdcNear]?.text }
        #expect(paid.isEmpty || paid == ["10000000"], "The screen said 10 USDC and \(paid) units were signed, problem \(String(describing: problem))")
    }

    // MARK: A lost answer and a retry pay twice

    /// The send ran and its answer got lost. The owner does the same send again. The app finds out that the first one went
    /// and sends the second without a word.
    @Test func theSameSendAfterALostAnswerDoesNotGoTwice() async throws {
        let live = try await opened()
        net.submit = .acceptedButSilent
        net.silent = ["status"]
        let first = try await live.send(try await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 25)), approval: .faceID)
        #expect(first.status == .checking)
        // The app is killed, the network comes back, and the owner starts over.
        net.submit = .accepted
        net.silent = []
        let next = try await start()
        _ = try await next.snapshot()
        let again = try await next.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 25))
        await #expect(throws: WalletProblem.lastMayHaveGone) { try await next.send(again, approval: .faceID) }
        #expect(net.submitted.count == 1, "25 USDC went to the same address \(net.submitted.count) times")
        #expect(net.holdings[PretendNetwork.usdcNear] == 75_000_000)
        // Told once. Asking again is a decision.
        _ = try await next.send(again, approval: .faceID)
        #expect(net.submitted.count == 2)
    }

    /// Somebody watched the lost one until it was found, so the next send of that coin is not held up.
    @Test func aLostAnswerSomebodySawIsNotBroughtUpAgain() async throws {
        let live = try await opened()
        net.submit = .acceptedButSilent
        net.silent = ["status"]
        let request = WalletSendRequest(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 25)
        let first = try await live.send(try await live.sendQuote(request), approval: .faceID)
        (net.submit, net.silent) = (.accepted, [])
        for await next in live.updates(to: first) where next.status != .checking {
            await live.saw(next)
            break
        }
        _ = try? await live.send(try await live.sendQuote(request), approval: .faceID)
        #expect(net.submitted.count == 2)
    }

    // MARK: A new face gets the key without a question

    /// Somebody who knows the phone's passcode adds a face in Settings. The owner types the password once. Now that face opens the wallet.
    @Test func aFaceAddedWithThePasscodeDoesNotGetTheKey() async throws {
        let live = try await opened()
        store.face = 2
        await #expect(throws: WalletProblem.faceIDRefused) { try await live.unlock(.faceID) }
        try await live.unlock(.password(password))
        // Nobody was asked and nobody was told.
        let quote = try await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 100))
        _ = try? await live.send(quote, approval: .faceID)
        #expect(submits == 0, "The new set of faces signed for everything")
        #expect(live.lacksFace)
        // Only the owner, in Settings, with the password.
        await #expect(throws: WalletProblem.wrongPassword) { try await live.turnOnFace(password: "wrong horse") }
        try await live.turnOnFace(password: password)
        #expect(!live.lacksFace)
        try await live.unlock(.faceID)
    }

    // MARK: A payment QR code turns into the token's contract

    /// The code MetaMask makes for "pay me 25 USDC on Base" (EIP-681). The contract comes first and the person comes later.
    @Test func aTokenPaymentCodeNeverBecomesTheContract() async throws {
        let contract = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
        let code = "ethereum:\(contract)@8453/transfer?address=\(friend)&uint256=25000000"
        let live = try await opened()
        let send = SendModel(coin: try coin("USDC", live), service: live)
        send.address = code
        send.readAddress()
        #expect(send.address == friend && send.network?.id == "base" && send.choices.map(\.id) == ["base"])
        // The form reads its own text again after every change, and the network has to survive that.
        send.readAddress()
        send.pick(WalletNetwork(.arb))
        #expect(send.address == friend && send.network?.id == "base")
        send.address = "0x52908400098527886E0F7030069857D2E4169EE7"
        send.readAddress()
        #expect(send.choices.count > 1, "Another address is not tied to the old code's network")
    }

    @Test(arguments: [
        "ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/approve?address=0xb9Dbe955A7384beFB90E42860B754a02102B7a00&uint256=1",
        "ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?uint256=25000000",
        "ethereum:0xb9Dbe955A7384beFB90E42860B754a02102B7a00@99999",
    ])
    func aPaymentCodeThisAppCannotDoIsNoAddress(code: String) async throws {
        let live = try await opened(), send = SendModel(coin: try coin("USDC", live), service: live)
        send.address = code
        send.readAddress()
        #expect(send.isUnknownAddress && send.network == nil)
    }

    /// The contract USDC has on Base, typed in as a place on Arbitrum.
    @Test func aContractOnAnotherNetworkIsNoPlaceToSendTo() async throws {
        let live = try await opened()
        net.assets["nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near"] = .init(symbol: "USDC", chain: "arb", decimals: 6, price: 1, contract: "0xaf88d065e77c8cc2239327c5edb3a432268e5831")
        let request = WalletSendRequest(coin: "USDC", network: WalletNetwork(.arb), address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: 25)
        await #expect(throws: WalletProblem.coinAddress) { try await live.sendQuote(request) }
    }

    // MARK: The wallet's own NEAR address is a place the app cannot see

    @Test func tokensAreNotSentWhereTheAppCannotShowThem() async throws {
        let live = try await opened(), own = WalletKey.sample.accountId
        let quote = try? await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.near), address: own, amount: 25))
        #expect(quote == nil, "USDC can be sent to the wallet's own NEAR address, where only NEAR can be brought in from")
    }

    // MARK: Two payments, and the review shows one

    @Test func theReviewSaysWhenASendArrivesInParts() async throws {
        let live = try await opened([PretendNetwork.usdcNear: 9_000_000, PretendNetwork.usdcBase: 8_000_000])
        let quote = try await live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: friend, amount: 16))
        #expect(quote.payments == 2)
        _ = try await live.send(quote, approval: .faceID)
        #expect(net.submitted.count == 2)
    }

    // MARK: A new phone with the old phone's files

    /// iCloud or Quick Start brings the app, its settings and its files. The key stays behind. The app knows that a wallet was here.
    @Test func aPhoneThatLostItsKeyInAMoveIsNotANewPhone() async throws {
        _ = try await opened()
        let moved = Vault(store: MemoryStore(), suite: suite)
        #expect(try await moved.state() == .keyStayedBehind, "The app offers \"Create a wallet\" and says nothing about the key on the old phone")
        let live = try await LiveWallet(net.wallet(moved, folder: folder))
        #expect(!live.hasWallet && live.isKeyBehind)
        try await live.restore(words: phrase.split(separator: " ").map(String.init), password: password)
        #expect(live.hasWallet)
    }

    // MARK: Money that is owed has no place on Home

    /// Everything of a coin went out and 1Click owes an answer. The coin has no balance, so Home does not list it, and its activity is the
    /// only place that says where the money is.
    @Test func moneyThatIsOwedCanBeFoundFromHome() async throws {
        let live = try await opened([PretendNetwork.usdcNear: 25_000_000, PretendNetwork.near: Amount("3", decimals: 24)!.units])
        let model = WalletModel(service: live, startsOpen: true)
        let quote = try await live.swapQuote(.init(from: "USDC", to: "ETH", pay: 25, slippage: Decimal(5) / 1000))
        let sent = try await live.swap(quote, approval: .faceID)
        net.report(try #require(net.submitted[0]["intents"]?.list?[0]["receiver_id"]?.text), "FAILED")
        for await next in live.updates(to: sent) where next.status == .held { break }
        await model.refresh()
        let shown = model.listed.map(\.id)
        #expect(shown.contains("USDC") || shown.contains("ETH"), "Home lists \(shown) and the 25 USDC that 1Click owes are nowhere")
    }
}
