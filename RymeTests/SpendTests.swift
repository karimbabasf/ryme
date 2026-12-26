import Foundation
import Testing
@testable import Ryme

struct SpendTests {
    private func part(_ asset: String, _ units: UInt128, _ decimals: Int = 6) -> CoinBalance.Part { .init(asset: asset, amount: Amount(units: units, decimals: decimals)) }

    @Test func oneAssetPaysWhenItCanAndThePreferredOneFirst() throws {
        let parts = [part("a", 50), part("b", 90), part("c", 70)]
        #expect(try Spend.split(parts, Amount(units: 40, decimals: 6), preferred: []) == [part("b", 40)])
        #expect(try Spend.split(parts, Amount(units: 40, decimals: 6), preferred: ["c", "a"]) == [part("c", 40)])
        #expect(try Spend.split(parts, Amount(units: 60, decimals: 6), preferred: ["a"]) == [part("b", 60)])
    }

    /// Whatever is held and typed: the parts add up to what was typed, none is more than is held there, none is empty.
    @Test func theSharesAlwaysAddUp() throws {
        for _ in 0..<20_000 {
            let decimals = (0..<Int.random(in: 1...5)).map { _ in [6, 8, 18].randomElement()! }
            let parts = decimals.enumerated().map { index, places in part("\(index)", UInt128.random(in: 1...10_000_000) * UInt128.powerOfTen(places - 6)! + UInt128.random(in: 0...(places > 6 ? 99 : 0)), places) }
            let held = try #require(CoinBalance.total(parts.map(\.amount), 18))
            let typed = Amount(units: UInt128.random(in: 1...held.units) / 1_000_000_000_000 * 1_000_000_000_000, decimals: 18)
            guard !typed.isZero else { continue }
            let shares = try Spend.split(parts, typed, preferred: [])
            #expect(CoinBalance.total(shares.map(\.amount), 18) == typed)
            for share in shares {
                let source = try #require(parts.first { $0.asset == share.asset })
                #expect(!share.amount.isZero && share.amount.units <= source.amount.units)
            }
            #expect(try Spend.split(parts, held, preferred: []).count == parts.count)
        }
    }

    @Test func moreThanThereIsAndNothingAtAll() {
        let parts = [part("a", 50), part("b", 49)]
        #expect(throws: SpendProblem.notEnough) { try Spend.split(parts, Amount(units: 100, decimals: 6), preferred: []) }
        #expect(throws: SpendProblem.nothingToSpend) { try Spend.split(parts, Amount(units: 0, decimals: 6), preferred: []) }
        // Less than the coin's smallest unit cannot be spent, and is not rounded up to one.
        #expect(throws: SpendProblem.nothingToSpend) { try Spend.split(parts, Amount(units: 1, decimals: 18), preferred: []) }
    }

    /// 1Click's words, recorded on 2026-12-19, and what they mean here.
    @Test func whatOneClickSaysWhenItRefuses() {
        func means(_ words: String, _ status: Int = 400) -> SpendProblem? { OneClick.Problem.refused(status, words).spendProblem(decimals: 6) }
        #expect(means("Amount is too low for bridge, try at least 301509") == .tooSmall(Amount(units: 301_509, decimals: 6)))
        #expect(means("Failed to get quote") == .noPrice)
        #expect(means("No liquidity available") == .noPrice)
        #expect(means("Quoting for this pair is not available") == .noPrice)
        #expect(means("recipient is not valid") == .badAddress)
        #expect(means("Internal server error") == nil)
        #expect(means("Amount is too low for bridge, try at least 1", 500) == nil)
        // A number written another way is not guessed at.
        for odd in ["0.5", "1,000", "1_000", "soon", "-5", "99999999999999999999999999999999999999999"] {
            #expect(means("Amount is too low for bridge, try at least \(odd)") == .tooSmall(nil), "\(odd)")
        }
    }
}

struct DepositTests {
    let now = Date(timeIntervalSince1970: 1_797_665_415)

    private func leg(_ state: Activity.State) -> Activity.Leg {
        .init(address: "a", out: Amount(units: 160_000, decimals: 6), deadline: now + 86_400, closes: now + 4 * 86_400, state: state)
    }

    @Test(arguments: [(150_000, 6, 160_000), (1_980_000, 6, 2_000_000), (2212, 8, 2300), (1, 6, 1100), (0, 18, 1_100_000_000_000)] as [(UInt128, Int, UInt128)])
    func theFloorIsLiftedByTheBandAndRoundedToANumberAPersonCanType(floor: UInt128, decimals: Int, least: UInt128) throws {
        let lifted = try #require(Deposit.above(floor, decimals))
        #expect(lifted == least)
        #expect(lifted * 99 / 100 >= floor)
        #expect(Deposit.above(.max / 2, decimals) == nil)
    }

    @Test func theFloorIsFoundInOneClicksOwnWords() async throws {
        var asked: [UInt128] = []
        let least = try await Deposit.least(6) { units in
            asked.append(units)
            if units < 151_516 { throw OneClick.Problem.refused(400, "Amount is too low for bridge, try at least 150000") }
        }
        #expect(least == 160_000 && asked == [1, 160_000])
        await #expect(throws: SpendProblem.noPrice) { try await Deposit.least(8) { _ in throw OneClick.Problem.refused(400, "No liquidity available") } }
        await #expect(throws: HTTP.NoAnswer.self) { try await Deposit.least(8) { _ in throw HTTP.NoAnswer() } }
    }

    /// "Found" and "confirmed" are two things to somebody who waits for their money.
    @Test func aDepositSaysWhatWasSeenAndWhenItIsSure() {
        let now = Date()
        let start = Activity.Leg(address: "a", out: Amount(units: 2_000_000, decimals: 6), deadline: now.addingTimeInterval(3600), state: .waiting)
        let seen = Deposit.learned(SwapStatus(stage: .seen), start, decimals: 6, now: now)
        #expect(seen.state == .moving && seen.found == nil && seen.isConfirmed == nil && seen.landed == now)
        let sure = Deposit.learned(SwapStatus(stage: .processing, deposited: 25_000_000), seen, decimals: 6, now: now)
        #expect(sure.state == .moving && sure.found?.units == 25_000_000 && sure.isConfirmed == true)
        #expect(sure.received == nil, "What was seen is not yet what arrived")
    }

    @Test func everyWordOneClickHasForADeposit() {
        let soon = now + 60, late = now + 86_401
        #expect(Deposit.state(.waiting, leg: leg(.waiting), now: soon) == .waiting)
        #expect(Deposit.state(.waiting, leg: leg(.waiting), now: late) == .expired)
        #expect(Deposit.state(nil, leg: leg(.moving), now: late) == .moving)
        #expect(Deposit.state(.seen, leg: leg(.expired), now: late) == .moving)
        #expect(Deposit.state(.short, leg: leg(.waiting), now: soon) == .short)
        #expect(Deposit.state(.failed, leg: leg(.moving), now: soon) == .held)
        #expect(Deposit.state(.done, leg: leg(.moving), now: soon) == .done)
        // A refund goes to the balance too, so it is an arrival.
        #expect(Deposit.state(.refunded, leg: leg(.short), now: soon) == .done)
        #expect(leg(.expired).isOpen(at: late) && !leg(.expired).isOpen(at: now + 5 * 86_400))
    }

    @Test func aDepositQuoteIsCheckedBeforeItsAddressIsShown() throws {
        let answer = try JSON(fixture("quote-deposit")), now = try #require(answer["timestamp"]?.text.flatMap(Date.init(iso:)))
        let request = try QuoteRequest(echo: #require(answer["quoteRequest"])), venue = SigningKey()
        func check(_ path: [String], _ value: JSON?, on network: Ryme.Network = .base) throws {
            try Deposit.check(try Quote(venue.sign(answer.setting(path, to: value)), for: request, now: now, key: venue.publicKey), on: network, now: now)
        }
        #expect(throws: Never.self) { try check(["correlationId"], "x") }
        #expect(throws: QuoteProblem.strangeAddress) { try check(["correlationId"], "x", on: .sol) }
        #expect(throws: QuoteProblem.strangeAddress) { try check(["correlationId"], "x", on: .stellar) }
        #expect(throws: QuoteProblem.strangeAddress) { try check(["quote", "depositMemo"], "1234") }
        #expect(throws: QuoteProblem.missing("deadline")) { try check(["quote", "deadline"], .string((now + 29 * 60).iso)) }
        #expect(throws: QuoteProblem.missing("deadline")) { try check(["quote", "deadline"], nil) }
        #expect(throws: SpendProblem.self) { try check(["quote", "amountOutUsd"], "0.1") }
    }
}

struct NearDepositTests {
    private let tera = UInt128(1_000_000_000_000)
    private func rpc(_ net: PretendNetwork) -> NearRPC { NearRPC(http: net.http) }

    /// 0.15 NEAR stays for the gas, which is paid up front, and registering with wrap.near costs 0.00125 once.
    @Test func whatIsWorthBringingIn() async throws {
        let net = PretendNetwork(), me = WalletKey.sample.accountId
        func waiting(_ near: String?) async throws -> NearDeposit.Waiting? {
            net.accounts[me] = near.map { Amount($0, decimals: 24)!.units }
            return try await NearDeposit.waiting(rpc(net), me)
        }
        #expect(try await waiting(nil) == nil)
        #expect(try await waiting("0.1599") == nil)
        #expect(try await waiting("0.16")?.amount.text == "0.01")
        net.isRegistered = false
        #expect(try await waiting("0.16") == nil)
        #expect(try await waiting("1")?.amount.text == "0.84875")
        // What the receive page asks for is enough, also the first time.
        #expect(try await waiting(NearDeposit.least.text) != nil)
        net.wrapped = Amount("2", decimals: 24)!.units
        // After an attempt that gave everything back there is still enough for the next one.
        let left = try #require(try await waiting("0.149"))
        #expect(left.plain == 0 && left.amount.text == "2" && left.needsRegistration)
        #expect(try await waiting("0.12") == nil)
        net.silent = ["free.rpc.fastnear.com", "near.drpc.org"]
        await #expect(throws: HTTP.NoAnswer.self) { try await waiting("1") }
    }

    /// NEAR takes 0.001 NEAR for each Tgas a transaction may use before it runs (protocol 89). Bytes and actions cost under 5 more.
    @Test(arguments: [true, false], [("0.17", "0"), ("5", "0"), ("5000", "0"), ("0.126", "1")])
    func theGasNearTakesUpFrontIsAlwaysLeft(isRegistered: Bool, held: (near: String, wrapped: String)) async throws {
        let net = PretendNetwork(), me = WalletKey.sample.accountId, balance = Amount(held.near, decimals: 24)!.units
        net.isRegistered = isRegistered
        net.wrapped = Amount(held.wrapped, decimals: 24)!.units
        net.accounts[me] = balance
        let found = try #require(try await NearDeposit.waiting(rpc(net), me))
        let calls = NearDeposit.transaction(found, account: me, nonce: 1, blockHash: Data(count: 32)).actions.map(\.functionCall)
        let gas = calls.reduce(UInt128(5) * tera) { $0 + UInt128($1.gas) }
        let deposits = calls.reduce(UInt128(0)) { sum, call in sum + call.deposit.reversed().reduce(UInt128(0)) { $0 << 8 | UInt128($1) } }
        // Without wrapped NEAR the registration is paid too, so it all has to fit.
        #expect(balance >= deposits + gas * 1_000_000_000, "\(held) \(isRegistered)")
    }

    /// Money that is there was not brought in, also when too little is beside it to try again.
    @Test func wrappedNearBesideTooLittleGasStillCountsAsHere() async throws {
        let net = PretendNetwork(), me = WalletKey.sample.accountId, two = Amount("2", decimals: 24)!.units
        net.accounts[me] = Amount("0.05", decimals: 24)!.units
        net.wrapped = two
        #expect(try await NearDeposit.waiting(rpc(net), me) == nil)
        #expect(try await NearDeposit.stillHolds(two, rpc(net), me))
        net.wrapped = 0
        #expect(try await !NearDeposit.stillHolds(two, rpc(net), me))
        // Another wallet with the same words paid a fee since.
        net.accounts[me] = Amount("2.149", decimals: 24)!.units
        #expect(try await NearDeposit.stillHolds(two, rpc(net), me))
    }

    @Test func whatAFinishedTransactionSays() {
        func outcome(_ status: JSON) -> Activity.State? { NearDeposit.outcome(["status": status], units: 5) }
        func value(_ text: String) -> JSON { ["SuccessValue": .string(Data(text.utf8).base64EncodedString())] }
        #expect(outcome(value("\"5\"")) == .done)
        // intents.near took none, or only some, and the rest went back to the NEAR address.
        #expect(outcome(value("\"0\"")) == .returned)
        #expect(outcome(value("\"4\"")) == .returned)
        #expect(outcome(["Failure": ["ActionError": ["index": 0]]]) == .returned)
        #expect(outcome("Started") == nil)
        #expect(outcome(value("")) == nil)
        #expect(NearDeposit.outcome([:], units: 5) == nil)
    }
}
