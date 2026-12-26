import Foundation
import Testing
import WalletCore
@testable import Ryme

/// What a person approves is what gets signed, and it gets signed once.
struct ApprovalTests {
    let net = PretendNetwork()
    let vault: Vault
    let wallet: Ryme.Wallet
    let face = Vault.Unlock.face(reason: "Test")
    let usdc = try! #require(CoinTable.coin("USDC"))
    let eth = try! #require(CoinTable.coin("ETH"))
    let nearCoin = try! #require(CoinTable.coin("NEAR"))

    init() async throws {
        vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: password)
        wallet = net.wallet(vault)
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
    }

    private func swap(_ text: String = "10", of symbol: String = "USDC", into coin: Coin? = nil) -> Spend {
        Spend(from: symbol, amount: Amount(text, decimals: CoinTable.coin(symbol)!.decimals)!, goal: .swap(into: coin ?? eth))
    }

    private func isUnsettled(_ error: any Error) -> Bool { if case .unsettled? = error as? SpendProblem { true } else { false } }

    private var submits: Int { net.sent.filter { $0 == "submit-intent" }.count }

    // MARK: The minimum

    /// The price slips a little between the screen and the signature. What is signed still promises the minimum shown.
    @Test(arguments: [0.002, 0.0021, 0.003, 0.0045, 0.0069]) func theMinimumSignedIsNeverUnderTheOneOnScreen(loss: Double) async throws {
        let seen = try await wallet.estimate(swap())
        net.loss = loss
        let offer = try await wallet.prepare(seen)
        #expect(offer.isLive && offer.atLeast.units >= seen.atLeast.units)
        let activity = try await wallet.approve(seen, with: face)
        #expect(try #require(activity.atLeast).units >= seen.atLeast.units)
        let signed = try #require(net.quotes[activity.legs[0].address]?["quote"]?["minAmountOut"]?.units)
        #expect(signed >= seen.atLeast.units)
    }

    @Test func aPriceUnderTheMinimumOnScreenStopsBeforeAFaceID() async throws {
        let seen = try await wallet.estimate(swap())
        net.loss = 0.0071
        await #expect(throws: SpendProblem.priceMoved) { try await wallet.approve(seen, with: .password("wrong horse")) }
        #expect(submits == 0)
        #expect(try await wallet.activity().isEmpty)
    }

    @Test func aPriceThatKeepsFallingIsNotChasedForever() async throws {
        let seen = try await wallet.estimate(swap()), before = net.sent.count
        net.loss = 0.0045
        net.bend = { [net] in net.loss += 0.0012; return $0 }
        await #expect(throws: SpendProblem.priceMoved) { try await wallet.approve(seen, with: face) }
        #expect(net.sent.dropFirst(before).filter { $0 == "quote" }.count <= 3 && submits == 0)
    }

    // MARK: Once

    @Test func oneOfferOnScreenIsSentOnceHoweverOftenItIsTapped() async throws {
        let seen = try await wallet.estimate(swap())
        let sent = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<6 { group.addTask { [wallet, face] in (try? await wallet.approve(seen, with: face)) != nil } }
            return await group.reduce(into: 0) { $0 += $1 ? 1 : 0 }
        }
        #expect(sent == 1 && submits == 1 && net.submitted.count == 1)
        await #expect(throws: SpendProblem.alreadySent) { try await wallet.approve(seen, with: face) }
        #expect(submits == 1)
    }

    @Test func anApprovalThatSignedNothingCanBeGivenAgain() async throws {
        let seen = try await wallet.estimate(swap())
        await #expect(throws: VaultError.wrongPassword) { try await wallet.approve(seen, with: .password("wrong horse")) }
        #expect(submits == 0)
        #expect(try await wallet.approve(seen, with: .password(password)).state == .moving)
        #expect(submits == 1)
    }

    /// The answer got lost. Until somebody knows whether the first one ran, asking again must not be a second one.
    @Test func nothingMoreLeavesACoinWhileItsLastMoveCouldStillRun() async throws {
        net.holdings[PretendNetwork.eth] = 1_000_000_000_000_000_000
        net.submit = .lost
        let first = try await wallet.approve(try await wallet.estimate(swap()), with: face)
        #expect(first.state == .checking)
        net.submit = .accepted
        let again = try await wallet.estimate(swap()), ends = first.legs[0].deadline + Ryme.Wallet.deadlineMargin
        await #expect(throws: SpendProblem.unsettled(until: ends)) { try await wallet.approve(again, with: face) }
        net.now = ends
        await #expect(throws: SpendProblem.unsettled(until: ends)) { try await wallet.approve(again, with: face) }
        #expect(net.submitted.isEmpty)
        // Another coin is not the same money.
        #expect(try await wallet.approve(try await wallet.estimate(swap("0.1", of: "ETH", into: usdc)), with: face).state == .moving)
        // Past the deadline no block takes the first one any more, so the second is the only one.
        net.now += 1
        #expect(try await wallet.approve(try await wallet.estimate(swap()), with: face).state == .moving)
        #expect(net.submitted.count == 2 && net.holdings[PretendNetwork.usdcNear] == 90_000_000)
    }

    /// It ran and only the answer was lost. The next move says so once. After that it is a new decision.
    @Test func aLostAnswerThatIsFoundOutIsToldOnce() async throws {
        net.submit = .acceptedButSilent
        _ = try await wallet.approve(try await wallet.estimate(swap()), with: face)
        net.submit = .accepted
        net.silent = ["status"]
        let next = try await wallet.estimate(swap())
        await #expect { try await wallet.approve(next, with: face) } throws: { isUnsettled($0) }
        #expect(net.submitted.count == 1)
        net.silent = []
        await #expect(throws: SpendProblem.lastMayHaveGone) { try await wallet.approve(next, with: face) }
        #expect(net.submitted.count == 1)
        #expect(try await wallet.approve(next, with: face).state == .moving)
        #expect(net.submitted.count == 2)
    }

    /// Two different offers of one coin, approved at the same moment.
    @Test func twoOffersOfOneCoinDoNotGoAtOnce() async throws {
        let one = try await wallet.estimate(swap()), other = try await wallet.estimate(swap("11")), gate = Gate()
        net.slow["submit-intent"] = gate
        async let first = wallet.approve(one, with: face)
        await gate.arrival()
        await #expect { try await wallet.approve(other, with: face) } throws: { isUnsettled($0) }
        await gate.open()
        #expect(try await first.state == .moving)
        #expect(net.submitted.count == 1)
    }

    @Test func bringingNearInTwiceAtOnceSignsOnce() async throws {
        net.accounts[WalletKey.sample.accountId] = Amount("3.15", decimals: 24)!.units
        let brought = await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<4 { group.addTask { [wallet, face] in (try? await wallet.bringInNear(with: face)) != nil } }
            return await group.reduce(into: 0) { $0 += $1 ? 1 : 0 }
        }
        #expect(brought == 1 && Set(net.broadcasts).count == 1)
        #expect(try await wallet.activity().count == 1)
    }

    // MARK: Everything

    /// Max is sent as the exact number on screen. A scrap nobody quotes stays behind instead of stopping the rest.
    @Test func everythingByItsExactAmountIsStillEverything() async throws {
        net.holdings = [PretendNetwork.usdcNear: 7_123_457, PretendNetwork.usdcBase: 5_000_001]
        _ = try await wallet.approve(try await wallet.estimate(swap("12.123458")), with: face)
        #expect(net.holdings.values.allSatisfy { $0 == 0 })

        net.holdings = [PretendNetwork.usdcNear: 7_123_457, PretendNetwork.usdcBase: 9]
        net.leastSwap = 10
        let offer = try await wallet.estimate(swap("7.123466"))
        #expect(offer.pays.amount.text == "7.123457")
    }

    // MARK: What arrived

    /// USDC has 6 decimals on most chains and 18 on one, so the coin has 18. What arrives is counted in the asset's own.
    @Test func whatArrivedIsCountedInTheAssetItArrivedAs() async throws {
        net.holdings[PretendNetwork.eth] = 1_000_000_000_000_000_000
        let bought = try await wallet.approve(try await wallet.estimate(swap("0.01", of: "ETH", into: usdc)), with: face)
        #expect(bought.into.amount.text == "19.96")
        net.settle()
        let done = try #require(try await wallet.refresh().first)
        #expect(done.state == .done && done.into.amount.text == "19.96" && done.legs[0].received?.text == "19.96")

        let spend = Spend(from: "USDC", amount: Amount("25.5", decimals: 18)!, goal: .send(to: "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", on: .base))
        _ = try await wallet.approve(try await wallet.estimate(spend), with: face)
        net.settle()
        #expect(try await wallet.refresh().first?.into.amount.text == "25.449")
    }

    /// The record says where the money went, which is not always letter for letter what was typed.
    @Test func theRecordHoldsTheAddressThatWasSigned() async throws {
        let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"
        let spend = Spend(from: "USDC", amount: Amount("5", decimals: 18)!, goal: .send(to: "  \(friend)\n", on: .base))
        #expect(try await wallet.approve(try await wallet.estimate(spend), with: face).recipient == friend)
    }

    // MARK: Addresses

    /// Money came to the address and nobody has asked 1Click since. It works once, so it is never shown again.
    @Test func anAddressThatWasUsedIsNeverShownAgain() async throws {
        let fresh = ["0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97", "0xdAC17F958D2ee523a2206206994597C13D831ec7", "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2"]
        for word in ["KNOWN_DEPOSIT_TX", "PROCESSING", "SUCCESS", "REFUNDED", "FAILED", "REJUVENATED"] {
            net.depositAddresses = fresh
            let first = try await wallet.receive(usdc, on: .base)
            net.report(first.address, word, ["amountOut": "5000000", "refundedAmount": "5000000"])
            let second = try await wallet.receive(usdc, on: .base)
            #expect(second.address != first.address, "\(word)")
            // The next word starts from an address nobody used.
            net.report(second.address, "SUCCESS", ["amountOut": "5000000"])
        }
        #expect(try await wallet.activity().contains { $0.state == .done })
    }

    @Test func anAddressNobodyCanVouchForIsNotShownAgain() async throws {
        net.depositAddresses = ["0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97", "0xdAC17F958D2ee523a2206206994597C13D831ec7"]
        let first = try await wallet.receive(usdc, on: .base)
        #expect(try await wallet.receive(usdc, on: .base).address == first.address)
        net.silent = ["status"]
        #expect(try await wallet.receive(usdc, on: .base).address != first.address)
    }

    /// What came and what is missing go together, or a top-up would be a guess.
    @Test func aShortDepositSaysWhatCame() async throws {
        let place = try await wallet.receive(usdc, on: .base)
        #expect(place.came == nil)
        net.report(place.address, "INCOMPLETE_DEPOSIT", ["depositedAmount": "100000"])
        let again = try await wallet.receive(usdc, on: .base)
        #expect(again.address == place.address && again.came?.text == "0.1" && again.minimum?.text == "0.06")
    }
}
