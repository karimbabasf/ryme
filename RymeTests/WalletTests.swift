import Foundation
import Testing
import WalletCore
@testable import Ryme

/// Whole moves, from the balance on screen to the balance after, on the pretend network.
struct WalletTests {
    let net = PretendNetwork()
    let store = MemoryStore()
    let vault: Vault
    let wallet: Ryme.Wallet
    let face = Vault.Unlock.face(reason: "Test")
    let usdc = try! #require(CoinTable.coin("USDC"))
    let eth = try! #require(CoinTable.coin("ETH"))
    let nearCoin = try! #require(CoinTable.coin("NEAR"))

    init() async throws {
        vault = Vault(store: store, suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        wallet = net.wallet(vault)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
    }

    private func amount(_ text: String, _ decimals: Int = 18) -> Amount { Amount(text, decimals: decimals)! }
    private func swap(_ text: String? = "10", into coin: Coin? = nil) -> Spend { Spend(from: "USDC", amount: text.map { amount($0) }, goal: .swap(into: coin ?? eth)) }
    private func send(_ text: String? = "10", to address: String = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", on network: Ryme.Network = .base) -> Spend {
        Spend(from: "USDC", amount: text.map { amount($0) }, goal: .send(to: address, on: network))
    }
    private func held(_ symbol: String) async throws -> String? {
        let coins = try await wallet.balances().coins
        return coins.first { $0.id == symbol }?.amount?.text
    }

    /// The way the screens do it: a price to look at, then the offer for that price.
    private func live(_ spend: Spend, _ other: Ryme.Wallet? = nil) async throws -> Offer {
        let wallet = other ?? wallet
        return try await wallet.prepare(try await wallet.estimate(spend))
    }

    // MARK: Swaps

    @Test func onlyASwapPaysRyme() async throws {
        let wallet = net.wallet(vault, fee: Fee(account: "ryme.near"))
        let offer = try await wallet.prepare(try await wallet.estimate(swap()))
        // 0.50% asked, half of it Ryme's, on top of the 0.2% everybody loses here.
        let share = try #require(offer.share)
        #expect(abs(offer.loss - 0.007) < 1e-9 && abs(share - 0.025) < 1e-9)
        #expect(offer.gets.amount.text == "0.004965")
        _ = try await wallet.estimate(send())
        _ = try await wallet.receive(usdc, on: .base)
        let quotes = try net.requests.filter { $0.url!.lastPathComponent == "quote" }.map { try JSON($0.httpBody!) }
        #expect(quotes.count >= 4)
        for quote in quotes {
            let isSwap = quote["recipientType"] == "INTENTS" && quote["depositType"] == "INTENTS"
            #expect((quote["appFees"] != nil) == isSwap)
        }
    }

    @Test func aSwapMovesExactlyWhatTheScreenSaid() async throws {
        let estimate = try await wallet.estimate(swap())
        #expect(!estimate.isLive && estimate.pays.amount.text == "10" && estimate.gets.amount.text == "0.00499")
        let offer = try await wallet.prepare(estimate)
        #expect(offer.isLive && abs(offer.loss - 0.002) < 1e-9)
        #expect(try #require(offer.cost) > 0.019 && offer.fee == nil)

        let activity = try await wallet.confirm(offer, with: face)
        #expect(activity.state == .moving && activity.kind == .swap && activity.atLeast == offer.atLeast)
        #expect(net.submitted.count == 1)
        #expect(net.submitted[0]["intents"]?.list?[0]["tokens"] == .object([PretendNetwork.usdcNear: "10000000"]))
        #expect(activity.legs[0].hash == SignedTransfer.hash(of: net.submitted[0].stableText))

        net.settle()
        let done = try #require(try await wallet.refresh().first)
        #expect(done.state == .done && done.into.amount == offer.gets.amount && done.legs[0].receipt != nil)
        #expect(try await held("USDC") == "90")
        #expect(try await held("ETH") == "0.00499")
    }

    /// USDC held on two chains, one Face ID, two transfers that add up to exactly what was typed.
    @Test func aCoinHeldInTwoPlacesIsSpentWithOneApproval() async throws {
        net.holdings = [PretendNetwork.usdcNear: 7_000_000, PretendNetwork.usdcBase: 5_000_000]
        #expect(try await held("USDC") == "12")
        let offer = try await live(swap("11.999999"))
        #expect(offer.legs.count == 2)
        let activity = try await wallet.confirm(offer, with: face)
        #expect(activity.state == .moving)
        #expect(net.submitted.count == 2 && net.usedNonces.count == 2)
        #expect(net.holdings.values.reduce(0, +) == 1)
        net.settle()
        #expect(try await wallet.refresh().first?.state == .done)
        #expect(try await wallet.refresh().first?.into.amount == offer.gets.amount)
    }

    @Test func spendingEverythingLeavesNothing() async throws {
        net.holdings = [PretendNetwork.usdcNear: 7_123_457, PretendNetwork.usdcBase: 5_000_001]
        _ = try await wallet.confirm(try await live(swap(nil)), with: face)
        #expect(net.holdings.values.allSatisfy { $0 == 0 })
        #expect(try await held("USDC") == "0")
    }

    /// Whatever the price does in between, what is signed never promises less than what was on screen.
    @Test func theMinimumOnScreenIsTheMinimumThatIsSigned() async throws {
        let seen = try await wallet.estimate(swap())
        for (loss, asks) in [(0.001, 1), (0.002, 1), (0.0029, 1), (0.004, 2), (0.0065, 2)] {
            net.loss = loss
            let before = net.sent.filter { $0 == "quote" }.count, offer = try await wallet.prepare(seen)
            #expect(offer.atLeast.units >= seen.atLeast.units && offer.pays == seen.pays, "\(loss)")
            #expect(net.sent.filter { $0 == "quote" }.count - before == asks, "\(loss)")
        }
        net.loss = 0.0071
        await #expect(throws: SpendProblem.priceMoved) { try await wallet.prepare(seen) }
    }

    /// Money that lands between the price and the tap is not swept along.
    @Test func everythingMeansWhatWasOnScreen() async throws {
        let seen = try await wallet.estimate(swap(nil))
        net.holdings[PretendNetwork.usdcNear, default: 0] += 500_000_000
        let offer = try await wallet.prepare(seen)
        #expect(offer.pays.amount.text == "100")
        _ = try await wallet.confirm(offer, with: face)
        #expect(net.holdings[PretendNetwork.usdcNear] == 500_000_000)
    }

    @Test func aLossOverThreePercentIsRefused() async throws {
        net.loss = 0.0299
        _ = try await live(swap())
        net.loss = 0.0301
        await #expect { try await live(swap()) } throws: { error in
            guard case .tooMuchLoss(let share)? = error as? SpendProblem else { return false }
            return abs(share - 0.0301) < 1e-6
        }
        #expect(net.submitted.isEmpty)
    }

    @Test func aSwapNobodyCanPutAPriceOnIsRefused() async throws {
        net.assets[PretendNetwork.eth] = .init(symbol: "ETH", chain: "eth", decimals: 18, price: nil, contract: nil)
        await #expect(throws: SpendProblem.noPrice) { try await live(swap()) }
    }

    /// The same answer, changed after 1Click signed it and then signed for something else.
    @Test func aQuoteThatWasTamperedWithNeverReachesAFaceID() async throws {
        net.tamper = { $0.setting(["quote", "depositAddress"], to: .string(String(repeating: "e", count: 64))) }
        await #expect(throws: QuoteProblem.badSignature) { try await live(swap()) }
        net.tamper = { $0 }
        net.bend = { $0.setting(["quoteRequest", "recipient"], to: .string(String(repeating: "e", count: 64))) }
        await #expect(throws: QuoteProblem.notWhatWasAsked("recipient")) { try await live(swap()) }
        #expect(!net.sent.contains("submit-intent"))
    }

    // MARK: Approval

    @Test func aWrongPasswordSignsNothingAndTheRightOneStillCan() async throws {
        let offer = try await live(swap())
        await #expect(throws: VaultError.wrongPassword) { try await wallet.confirm(offer, with: .password("wrong horse")) }
        #expect(!net.sent.contains("submit-intent"))
        #expect(try await wallet.activity().isEmpty)
        #expect(try await wallet.confirm(offer, with: .password(password)).state == .moving)
    }

    @Test func oneOfferIsSignedOnceWhateverTheButtonDoes() async throws {
        let offer = try await live(swap())
        let results = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<5 { group.addTask { (try? await wallet.confirm(offer, with: face)) != nil } }
            return await group.reduce(into: 0) { $0 += $1 ? 1 : 0 }
        }
        #expect(results == 1 && net.submitted.count == 1)
        await #expect(throws: SpendProblem.alreadySent) { try await wallet.confirm(offer, with: face) }
    }

    @Test func anEstimateCannotBeConfirmed() async throws {
        let estimate = try await wallet.estimate(swap())
        await #expect(throws: SpendProblem.stale) { try await wallet.confirm(estimate, with: face) }
    }

    @Test func whatCannotBeWrittenDownIsNotSent() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o500])
        let wallet = net.wallet(vault, folder: folder)
        let offer = try await live(swap())
        await #expect(throws: (any Error).self) { try await wallet.confirm(offer, with: face) }
        #expect(!net.sent.contains("submit-intent"))
        // Nothing went out, so once there is room again the same offer still can.
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        #expect(try await wallet.confirm(offer, with: face).state == .moving)
    }

    // MARK: No answer

    /// The transfer ran and the answer got lost. It is never called failed, and NEAR gives the truth.
    @Test func aSubmitWithNoAnswerIsCheckingAndThenTheTruth() async throws {
        net.submit = .acceptedButSilent
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        #expect(activity.state == .checking)
        net.report(activity.legs[0].address, "PENDING_DEPOSIT")
        #expect(try await wallet.refresh().first?.state == .moving)
        net.report(activity.legs[0].address, "PROCESSING")
        net.settle()
        #expect(try await wallet.refresh().first?.state == .done)
    }

    /// Nothing ever arrived. Only once no block can run it any more may the app say the money never left.
    @Test func aTransferThatNeverRanIsOnlyCalledDeadWithProof() async throws {
        net.submit = .lost
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        #expect(activity.state == .checking)
        net.now += 200
        #expect(try await wallet.refresh().first?.state == .checking)
        net.now += 15
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        #expect(try await wallet.refresh().first?.state == .checking)
        net.silent = []
        net.validSalts = []
        #expect(try await wallet.refresh().first?.state == .checking)
        net.validSalts = ["252812b3"]
        #expect(try await wallet.refresh().first?.state == .neverLeft)
        #expect(try await held("USDC") == "100")
    }

    /// intents.near forgets a nonce after its own date, and from then on "unused" proves nothing.
    @Test func anUnusedNonceProvesNothingAfterItsOwnDate() async throws {
        net.submit = .lost
        _ = try await wallet.confirm(try await live(swap()), with: face)
        net.now += 31 * 86_400
        #expect(try await wallet.refresh().first?.state == .checking)
    }

    @Test func aRefusedSubmitIsNotCalledFailedEither() async throws {
        net.submit = .refused
        #expect(try await wallet.confirm(try await live(swap()), with: face).state == .checking)
    }

    /// Two reads of the same status, the older one last to arrive.
    @Test func aSlowStatusReadCannotUndoANewerOne() async throws {
        _ = try await wallet.confirm(try await live(swap()), with: face)
        let gate = Gate()
        net.slowStatus = gate
        async let slow = wallet.refresh()
        await gate.arrival()
        net.settle()
        #expect(try await wallet.refresh().first?.state == .done)
        await gate.open()
        #expect(try await slow.first?.state == .done)
    }

    @Test func aRestartForgetsNothing() async throws {
        let folder = URL.temporaryDirectory.appending(path: UUID().uuidString), first = net.wallet(vault, folder: folder)
        _ = try await first.confirm(try await live(swap(), first), with: face)
        net.settle()
        #expect(try await net.wallet(vault, folder: folder).refresh().first?.state == .done)
    }

    // MARK: Refunds

    @Test func aRefundSaysWhatCameBack() async throws {
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        net.report(activity.legs[0].address, "FAILED")
        #expect(try await wallet.refresh().first?.state == .held)
        net.report(activity.legs[0].address, "REFUNDED", ["refundedAmount": "9999000"])
        let back = try #require(try await wallet.refresh().first)
        #expect(back.state == .returned && back.legs[0].refunded?.text == "9.999" && back.legs[0].received == nil)
        #expect(back.into.amount == activity.into.amount)
    }

    /// 1Click signed for a minimum. A "success" with less in it is not done, or the rest would never be asked for. The Telegram app says the same of the same move.
    @Test func lessThanWasSignedForIsNotDone() async throws {
        let activity = try await wallet.confirm(try await live(swap()), with: face), address = activity.legs[0].address, least = try #require(activity.legs[0].atLeast)
        net.report(address, "SUCCESS", ["amountOut": .string(String(least.units - 1))])
        let short = try #require(try await wallet.refresh().first)
        #expect(short.state == .held && short.legs[0].received?.units == least.units - 1 && short.legs[0].isFailed == nil)
        net.report(address, "FAILED")
        #expect(try await wallet.refresh().first?.legs[0].isFailed == true)
        net.report(address, "SUCCESS", ["amountOut": .string(String(least.units))])
        let done = try #require(try await wallet.refresh().first)
        #expect(done.state == .done && done.legs[0].isFailed == nil && done.into.amount.units == least.units)
    }

    @Test func aFailureBeforeTheMoneyLeftWaitsForNearToSaySo() async throws {
        net.submit = .refused
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        net.report(activity.legs[0].address, "FAILED")
        #expect(try await wallet.refresh().first?.state == .checking)
        net.now += 211
        #expect(try await wallet.refresh().first?.state == .neverLeft)
    }

    @Test func aWordNobodyKnowsDecidesNothing() async throws {
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        net.report(activity.legs[0].address, "REJUVENATED")
        #expect(try await wallet.refresh().first?.state == .moving)
    }

    // MARK: Sends

    @Test func aSendIsDoneWhenThePaymentIsThereAndNotBefore() async throws {
        let offer = try await live(send())
        #expect(offer.fee?.text == "0.02" && offer.gets.amount.text == "9.98")
        let activity = try await wallet.confirm(offer, with: face)
        #expect(activity.kind == .send && activity.network == .base)
        net.settle(payout: nil)
        #expect(try await wallet.refresh().first?.state == .moving)
        net.report(activity.legs[0].address, "SUCCESS", ["amountOut": "9980000", "destinationChainTxHashes": [["hash": "0x99e026548446c044", "explorerUrl": ""]]])
        let done = try #require(try await wallet.refresh().first)
        #expect(done.state == .done && done.legs[0].link?.absoluteString == "https://basescan.org/tx/0x99e026548446c044")
        #expect(done.recipient == "0xb9Dbe955A7384beFB90E42860B754a02102B7a00")
    }

    /// What somebody needs to show that a payment was made: both transactions, their pages, and what it cost.
    @Test func aSendLeavesATrail() async throws {
        let activity = try await wallet.confirm(try await live(send()), with: face)
        net.settle()
        _ = try await wallet.refresh()
        let trail = try #require(await wallet.trail(of: activity.id))
        #expect(trail.marks.map(\.step) == [.settled, .paidOut] && trail.marks.map(\.network) == [.near, .base])
        #expect(trail.marks[0].page?.absoluteString.contains(trail.marks[0].hash) == true)
        #expect(trail.marks[1].page?.absoluteString == "https://basescan.org/tx/0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041")
        #expect(trail.references == [activity.legs[0].address] && trail.pages.count == 1 && trail.network == .base)
        #expect(try #require(trail.paid) > #require(trail.got))
    }

    /// Stellar's one-time addresses are all the same one, so the memo is what tells them apart.
    @Test func aReferenceHasItsMemo() async throws {
        var activity = try await wallet.confirm(try await live(swap()), with: face)
        let address = activity.legs[0].address
        #expect(activity.references == [address])
        activity.legs[0].memo = "42"
        #expect(activity.references == ["\(address) (memo 42)"] && Trail(activity).references == activity.references)
        #expect(WalletActivity(activity)?.references == activity.references, "the screen has it without asking anybody")
    }

    /// A move from before the hashes were kept: they are asked for when somebody looks, and then kept.
    @Test func anOldMoveFindsItsHashesWhenSomebodyLooks() async throws {
        let activity = try await wallet.confirm(try await live(swap()), with: face), address = activity.legs[0].address
        net.report(address, "SUCCESS", ["amountOut": "1"])
        _ = try await wallet.refresh()
        #expect(await wallet.trail(of: activity.id)?.marks.isEmpty == true)
        // Not a hash, so it is not shown and leads nowhere.
        net.report(address, "SUCCESS", ["amountOut": "1", "nearTxHashes": ["../../evil?x=<b>"]])
        #expect(await wallet.trail(of: activity.id)?.marks.isEmpty == true)
        #expect(await wallet.trail(of: UUID()) == nil)
    }

    @Test func placesThatLoseMoneyAreRefusedBeforeAnythingIsAsked() async throws {
        func refused(_ problem: SpendProblem, _ spend: Spend) async { await #expect(throws: problem) { try await live(spend) } }
        await refused(.badAddress, send(to: "0xB9Dbe955A7384beFB90E42860B754a02102B7a00"))
        await refused(.tokenContract, send(to: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"))
        await refused(.badAddress, send(to: "nobody-has-this.near", on: .near))
        await refused(.networkNotSupported, Spend(from: "USDC", amount: amount("1"), goal: .send(to: "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa", on: .xrp)))
        let own = try await wallet.receive(usdc, on: .base)
        await refused(.ownDepositAddress, send(to: own.address.lowercased()))
        #expect(!net.sent.contains("submit-intent"))
        _ = try await live(send(to: "root.near", on: .near))
    }

    /// A person's address on TON is paid. An exchange's needs a memo that 1Click can't carry, and with nobody to ask nothing is sent.
    @Test func aSendOnTonAsksWhetherTheAddressNeedsAMemo() async throws {
        let gram = try #require(CoinTable.coin("GRAM")).received, person = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", exchange = "EQBfAN7LfaUYgXZNw5Wc7GBgkEX2yhuJ5ka95J1JJwXXf4a8"
        net.assets[gram.id] = .init(symbol: "GRAM", chain: "ton", decimals: 9, price: 0.72, contract: nil)
        net.holdings[gram.id] = 100_000_000_000
        net.exchanges = [exchange]
        func send(to address: String) -> Spend { Spend(from: "GRAM", amount: amount("50", 9), goal: .send(to: address, on: .ton)) }
        let offer = try await live(send(to: person))
        #expect(offer.legs.count == 1 && offer.legs[0].quote.request.recipient == person)
        await #expect(throws: SpendProblem.networkNotSupported) { try await live(send(to: exchange)) }
        net.refusal = "Quoting for this pair is not available"
        await #expect(throws: SpendProblem.paused(.ton)) { try await live(send(to: person)) }
        net.refusal = nil
        net.silent = ["tonapi.io"]
        await #expect(throws: HTTP.NoAnswer.self) { try await live(send(to: "UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_p0p")) }
    }

    @Test func thereIsNoSpendingWhatIsNotThere() async throws {
        await #expect(throws: SpendProblem.notEnough) { try await wallet.estimate(swap("100.000001")) }
        await #expect(throws: SpendProblem.nothingToSpend) { try await wallet.estimate(swap("0")) }
        await #expect(throws: SpendProblem.sameCoin) { try await wallet.estimate(swap("1", into: usdc)) }
        await #expect(throws: SpendProblem.nothingToSpend) { try await wallet.estimate(Spend(from: "ETH", amount: nil, goal: .swap(into: usdc))) }
        await #expect(throws: SpendProblem.nothingToSpend) { try await wallet.estimate(Spend(from: "nep141:unheard-of.near", amount: nil, goal: .swap(into: usdc))) }
    }

    // MARK: Receiving

    /// Opening Receive twice shows the same address. Half an hour later somebody may have paid it, so there is a new one.
    @Test func aOneTimeAddressIsKeptOnlyForAWhile() async throws {
        let first = try await wallet.receive(usdc, on: .base)
        #expect(first.isOneTime && first.minimum?.text == "0.16" && first.expires == net.now + 24 * 3600)
        #expect(try await wallet.receive(usdc, on: .base) == first)
        #expect(net.sent.filter { $0 == "quote" }.count == 3)
        net.now += 1800
        #expect(try await wallet.receive(usdc, on: .base).expires == net.now + 24 * 3600)
    }

    @Test func aDepositIsWatchedUntilItLands() async throws {
        let place = try await wallet.receive(usdc, on: .base)
        #expect(try await wallet.refresh().first?.state == .waiting)
        net.report(place.address, "KNOWN_DEPOSIT_TX")
        #expect(try await wallet.refresh().first?.state == .moving)
        net.report(place.address, "SUCCESS", ["amountOut": "25000000", "depositedAmount": "25000000"])
        let done = try #require(try await wallet.refresh().first)
        #expect(done.state == .done && done.into.amount.text == "25")
    }

    @Test func aDepositThatIsTooSmallSaysWhatIsMissingAndKeepsItsAddress() async throws {
        let place = try await wallet.receive(usdc, on: .base)
        net.report(place.address, "INCOMPLETE_DEPOSIT", ["depositedAmount": "100000"])
        let short = try #require(try await wallet.refresh().first)
        #expect(short.state == .short && short.legs[0].received?.text == "0.1" && short.legs[0].missing.text == "0.06")
        net.now += 23 * 3600
        let again = try await wallet.receive(usdc, on: .base)
        #expect(again.address == place.address && again.minimum?.text == "0.06")
        net.report(place.address, "REFUNDED", ["refundedAmount": "100000"])
        #expect(try await wallet.refresh().first?.into.amount.text == "0.1")
    }

    /// Exchanges pay out late. The address closes on screen after a day and is watched until 1Click's own end.
    @Test func aLateDepositIsStillFound() async throws {
        let place = try await wallet.receive(usdc, on: .base)
        net.now += 25 * 3600
        #expect(try await wallet.refresh().first?.state == .expired)
        net.report(place.address, "SUCCESS", ["amountOut": "5000000"])
        #expect(try await wallet.refresh().first?.state == .done)
    }

    @Test func aDepositAddressThatIsNotOneOnThatNetworkIsNeverShown() async throws {
        net.bend = { $0["quoteRequest"]?["dry"] == true ? $0 : $0.setting(["quote", "depositAddress"], to: "t1QtW2PV1Upo17LX4bJYqJbXEWzrFqAWTmH") }
        await #expect(throws: QuoteProblem.strangeAddress) { try await wallet.receive(usdc, on: .base) }
        #expect(try await wallet.activity().isEmpty)
    }

    @Test func bitcoinIsCreditedAsTheKindThatCanBeTraded() async throws {
        net.leastDeposit = 2000
        let place = try await wallet.receive(try #require(CoinTable.coin("BTC")), on: .btc)
        #expect(place.address.hasPrefix("1"))
        let quote = try #require(net.quotes[place.address]?["quoteRequest"])
        #expect(quote["originAsset"] == "1cs_v1:btc:native:coin" && quote["destinationAsset"] == "nep141:nbtc.bridge.near")
    }

    // MARK: Plain NEAR

    @Test func nearComesToTheWalletsOwnAddressAndOneFaceIDBringsItIn() async throws {
        let place = try await wallet.receive(nearCoin, on: .near)
        #expect(!place.isOneTime && place.expires == nil && place.address == WalletKey.sample.accountId)
        #expect(try await wallet.waitingNear() == nil)
        await #expect(throws: SpendProblem.nothingToSpend) { try await wallet.bringInNear(with: face) }

        net.accounts[place.address] = Amount("3.15", decimals: 24)!.units
        #expect(try await wallet.waitingNear()?.text == "3")
        let checking = try await wallet.bringInNear(with: face)
        #expect(checking.state == .checking)
        // While nobody knows, a second one is refused and the same bytes go out again.
        await #expect(throws: SpendProblem.alreadySent) { try await wallet.bringInNear(with: face) }
        let units = Amount("3", decimals: 24)!.units
        net.transaction = ["status": ["SuccessValue": .string(Data("\"\(units)\"".utf8).base64EncodedString())]]
        #expect(try await wallet.refresh().first?.state == .done)
        #expect(Set(net.broadcasts).count == 1 && net.broadcasts.count == 2)
    }

    @Test func aDoubleTapBringsItInOnce() async throws {
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        let went = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<4 { group.addTask { (try? await wallet.bringInNear(with: face)) != nil } }
            return await group.reduce(into: 0) { $0 += $1 ? 1 : 0 }
        }
        #expect(went == 1 && Set(net.broadcasts).count == 1)
        #expect(try await wallet.activity().count == 1)
    }

    /// The nonce was used, by this or by the same words in another wallet, and no node remembers the transaction.
    @Test func aUsedNonceIsNotProofThatThisWasTheTransaction() async throws {
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        _ = try await wallet.bringInNear(with: face)
        net.height += NearDeposit.validBlocks + 1
        net.keyNonce += 1
        #expect(try await wallet.refresh().first?.state == .neverLeft)

        _ = try await wallet.bringInNear(with: face)
        net.height += NearDeposit.validBlocks + 1
        net.keyNonce += 1
        net.accounts[WalletKey.sample.accountId] = Amount("0.149", decimals: 24)!.units
        #expect(try await wallet.refresh().first?.state == .done)
    }

    @Test func aNearTransactionNoBlockCanTakeAnyMoreNeverLeft() async throws {
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        _ = try await wallet.bringInNear(with: face)
        net.height += NearDeposit.validBlocks
        #expect(try await wallet.refresh().first?.state == .checking)
        net.height += 1
        #expect(try await wallet.refresh().first?.state == .neverLeft)
    }

    // MARK: Reads that fail

    @Test func aFailedReadIsNeverZero() async throws {
        let good = try await wallet.balances()
        #expect(good.coins.count == 25 && good.coins[0].id == "USDC")
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        await #expect(throws: HTTP.NoAnswer.self) { try await wallet.balances() }
        #expect(await wallet.lastBalances() == good)
        net.silent = ["api.hyperliquid.xyz"]
        let eth = try #require(try await wallet.balances().coins.first { $0.id == "ETH" })
        #expect(eth.price == 2000 && eth.change == nil)
    }

    @Test func noPriceIsNotAPriceOfZero() async throws {
        net.silent = ["api.hyperliquid.xyz", "tokens"]
        let sheet = try await wallet.balances()
        #expect(sheet.coins[0].amount?.text == "100" && sheet.coins[0].price == nil && sheet.coins[0].dollars == nil)
    }

    @Test func updatesFollowAMoveToItsEnd() async throws {
        let activity = try await wallet.confirm(try await live(swap()), with: face)
        var states: [Activity.State] = []
        for await next in wallet.updates(to: activity) {
            states.append(next.state)
            net.settle()
        }
        #expect(states.first == .moving && states.last == .done && !states.contains(.checking))
    }

    /// Every quote says it comes from Ryme, and nothing else does. Nothing at all says who is asking.
    @Test func requestsNameTheAppInQuotesOnlyAndNeverThePerson() async throws {
        _ = try await wallet.confirm(try await live(send()), with: face)
        _ = try await wallet.balances()
        for request in net.requests {
            let text = (String(decoding: request.httpBody ?? Data(), as: UTF8.self) + request.url!.absoluteString + "\(request.allHTTPHeaderFields ?? [:])").lowercased()
            for word in ["plain", "authorization", "api-key"] { #expect(!text.contains(word), "\(word)") }
            #expect(text.contains(#""referral":"ryme""#) == (request.url!.lastPathComponent == "quote"))
        }
    }
}
