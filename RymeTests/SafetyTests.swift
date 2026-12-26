import Foundation
import Testing
import UIKit
@testable import Ryme

/// 1Click signs both dollar figures, and not `appFees`. So somebody on the way can ask with a fee of his own and empty the field on the way back.
struct HiddenFeeTests {
    static let friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"
    private let net = PretendNetwork(), face = Vault.Unlock.face(reason: "Test")

    /// Keeps a share of what comes out, and says nothing of it.
    private func hide(_ share: Double) {
        net.bend = { answer in
            ["amountOut", "minAmountOut"].reduce(answer) { answer, name in
                answer.setting(["quote", name], to: .string(String(answer["quote"]![name]!.units!.part(UInt128((1 - share) * 1_000_000), of: 1_000_000))))
            }
        }
    }

    private func opened() async throws -> Ryme.Wallet {
        let vault = Vault(store: MemoryStore(), suite: freshSuite())
        _ = try await vault.restore(phrase: phrase, password: "long enough")
        net.holdings = [PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000, PretendNetwork.near: 100_000_000_000_000_000_000_000_000]
        net.loss = 0
        return net.wallet(vault)
    }

    private static func swap(_ amount: String, _ from: String, _ into: String) -> Spend {
        Spend(from: from, amount: Amount(amount, decimals: 18)!, goal: .swap(into: CoinTable.coin(into)!))
    }

    /// Neither has a market, and both are a dollar for as long as 1Click lists them as one.
    @Test func betweenTwoDollarCoinsTooAndNobodyIsAskedForIt() async throws {
        let usdt = CoinTable.coin("USDT")!
        net.assets[usdt.receives] = .init(symbol: "USDT", chain: "near", decimals: 6, price: 1, contract: nil)
        let wallet = try await opened(), spend = Self.swap("25", "USDC", "USDT")
        hide(0.4)
        await #expect { _ = try await wallet.estimate(spend) } throws: { error in
            guard case .tooMuchLoss(let share)? = error as? SpendProblem else { return false }
            return abs(share - 0.4) < 0.0001
        }
        #expect(!net.requests.contains { $0.url?.host() == "api.hyperliquid.xyz" })
    }

    private static let spends = [
        swap("25", "USDC", "ETH"), swap("0.01", "ETH", "USDC"), swap("0.01", "ETH", "NEAR"),
        Spend(from: "USDC", amount: Amount("25", decimals: 18)!, goal: .send(to: friend, on: .base)),
    ]

    @Test(arguments: 0..<spends.count) func showsOnTheFirstLookAndStopsTheApproval(_ index: Int) async throws {
        let wallet = try await opened(), spend = Self.spends[index]
        hide(0.029)
        #expect(abs(try await wallet.estimate(spend).loss - 0.029) < 0.0001)
        hide(0.1)
        await #expect { _ = try await wallet.estimate(spend) } throws: { error in
            guard case .tooMuchLoss(let share)? = error as? SpendProblem else { return false }
            return abs(share - 0.1) < 0.0001
        }
        // Honest while somebody looked, and not any more when it counts.
        hide(0)
        let seen = try await wallet.estimate(spend)
        hide(0.1)
        await #expect(throws: (any Error).self) { _ = try await wallet.approve(seen, with: face) }
        #expect(net.submitted.isEmpty)
    }

    /// The same coin on both sides, so its units say what it gives up, whatever 1Click says they are worth.
    @Test func showsInADepositBeforeItsAddressDoes() async throws {
        let wallet = try await opened()
        hide(0.02)
        await #expect { _ = try await wallet.receive(CoinTable.coin("USDC")!, on: .base) } throws: { error in
            guard case .tooMuchLoss(let share)? = error as? SpendProblem else { return false }
            return abs(share - 0.02) < 0.0001
        }
        hide(0)
        _ = try await wallet.receive(CoinTable.coin("USDC")!, on: .base)
    }

    @Test func aSilentHyperliquidAndADollarCoinThatIsNoDollarSayNothingNew() async throws {
        let wallet = try await opened(), spend = Self.spends[0]
        hide(0.1)
        net.silent = ["api.hyperliquid.xyz"]
        let before = net.requests.count
        #expect(try await wallet.estimate(spend).loss < 0.01)
        // Asked once. Nobody waits for three tries of somebody who only has an opinion.
        #expect(net.requests.dropFirst(before).count { $0.url?.host() == "api.hyperliquid.xyz" } == 1)
        net.silent = []
        net.bend = { $0 }
        net.assets[PretendNetwork.usdcNear] = .init(symbol: "USDC", chain: "near", decimals: 6, price: 0.95, contract: nil)
        // Another wallet, because this one still has the list of a moment ago.
        #expect(try await opened().estimate(spend).loss < 0.01)
    }
}

struct AnswerSizeTests {
    /// The wallet's own services. A too long answer is no answer: about a payment that says "nobody knows", and never "it did not go".
    @Test func noAnswerIsEndless() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [MadeUp.self]
        let http = HTTP.over(configuration, cap: 1000)
        let (body, status) = try await http.send(URLRequest(url: URL(string: "https://1click.example/fine")!))
        #expect(status == 200 && body.count == 1000)
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await http.send(URLRequest(url: URL(string: "https://1click.example/endless")!)) }
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await http.send(URLRequest(url: URL(string: "https://1click.example/silent")!)) }
    }
}

struct SecondNodeTests {
    private let net = PretendNetwork()
    private var hosts: [String] { net.requests.compactMap { $0.url?.host() } }

    @Test func aSilentNodeIsNotTheEndOfARead() async throws {
        net.silent = ["free.rpc.fastnear.com"]
        #expect(try await NearRPC(http: net.http).finalBlock().height > 0)
        #expect(hosts == ["free.rpc.fastnear.com", "near.drpc.org"])
    }

    /// One node takes a transfer and is asked about it. Another one that has not heard of it yet would say that it never was.
    @Test func moneyGoesThroughOneNodeOnly() async throws {
        net.silent = ["free.rpc.fastnear.com"]
        let near = NearRPC(http: net.http)
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await near.send(Data([1])) }
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await near.transaction("hash", from: "account") }
        #expect(hosts == ["free.rpc.fastnear.com", "free.rpc.fastnear.com"])
    }

    /// Every error of nearcore has a name. One without comes from what stands in front of it.
    @Test func anErrorWithoutANameIsNoWordOfNear() async throws {
        let near = NearRPC(http: HTTP { _ in (Data(#"{"jsonrpc":"2.0","id":"1","error":{"code":-32000,"message":"upstream"}}"#.utf8), 200) })
        await #expect(throws: HTTP.NoAnswer.self) { _ = try await near.send(Data([1])) }
    }
}

struct PaymentCodeTests {
    private static let xrp = "rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM", friend = HiddenFeeTests.friend

    /// The same list as in telegram/test/addresses.test.ts.
    @Test(arguments: [
        "xrpl:\(xrp)?dt=12345", "\(xrp)?dt=12345", "ripple:\(xrp)?amount=5&DT=1", "xrp:\(xrp)?destination_tag=7", "xrp:\(xrp)?destinationTag=7", "xrp:\(xrp)?tag=7",
        "solana:\(sol)?amount=1&reference=\(sol)", "solana:\(sol)?memo=order%20551", "solana:\(sol)?%6demo=5", "solana:\(sol)?amount=1?memo=5", "solana:\(sol)?amount=1;memo=5",
        "bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?req-somethingnew=50", "stellar:GA5XIGA5C7QTPTWXQHY6MCJRMTRZDOSHR6EFIBNDQTCQHG262N4GGKTM?memo_id=4", "ethereum:\(friend)@1?payment_id=77",
        "ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?address=\(friend)&uint256=1&reference=9", "ton:UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_t4v?text=551",
        "ton://transfer/UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_t4v?amount=1&text=memo%20123",
    ]) func aMemoThatCannotGoAlongIsSaid(_ code: String) { #expect(AddressText.read(code).hasMemo) }

    @Test(arguments: ["solana:\(sol)?amount=1&label=Shop&message=Thanks", "xrpl:\(xrp)?dt=", "solana:\(sol)", sol, "bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=1&label=memo"])
    func whatOnlyThePayerReadsIsNoMemo(_ code: String) { #expect(!AddressText.read(code).hasMemo) }

    /// A call of a contract. The address in it is the contract's, as in the Telegram app.
    @Test func aCallIsNoAddress() {
        #expect(AddressText.read("ethereum:\(Self.friend)@1?data=0xa9059cbb").address != Self.friend)
    }
}

struct PhoneUpdateTests {
    @Test(arguments: [("18.0.0", true), ("18.7.2", true), ("18.7.3", false), ("18.7.12", false), ("19.0.0", false), ("26.0.0", true), ("26.1.0", true), ("26.2.0", false), ("26.7.3", false), ("27.0.0", false)])
    func anIOSWithoutTheFixIsAskedForAnUpdate(_ version: String, _ isNeeded: Bool) {
        let parts = version.split(separator: ".").map { Int($0)! }
        #expect(PhoneUpdate.isNeeded(on: .init(majorVersion: parts[0], minorVersion: parts[1], patchVersion: parts[2])) == isNeeded)
    }
}

@MainActor
struct CurtainTests {
    /// A sheet and an alert are windows' business, so the cover has to stand over both.
    @Test func itFallsOverEverythingAndLeavesNothingBehind() {
        let before = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).count
        Curtain.shared.fall()
        Curtain.shared.fall()
        #expect(!Curtain.shared.windows.isEmpty && Curtain.shared.windows.allSatisfy { $0.windowLevel > .alert && !$0.isHidden && $0.bounds == $0.windowScene!.screen.bounds })
        Curtain.shared.rise()
        #expect(Curtain.shared.windows.isEmpty)
        #expect(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).count { !$0.isHidden } <= before)
    }
}

struct CountedAddressTests {
    /// The points server refuses a whole request for one address or memo it can't read, and a record from another device can hold any.
    @Test func whatTheServerCannotReadStaysHere() {
        var move = BookRecordTests.full(WalletKey.sample.accountId, .swap)
        let odd: [(String, String?)] = [("a b c d e f", nil), ("short", nil), (String(repeating: "x", count: 201), nil), ("address-i", "two words"), ("address-j", "9")]
        move.legs = odd.map { .init(address: $0, memo: $1, out: move.out.amount, deadline: .now, state: .done) }
        #expect(move.countable == [.init(address: "address-j", memo: "9")])
    }
}

struct UsedAddressTests {
    private final class Box: @unchecked Sendable { var value: JSON? }

    /// Signed by 1Click, only not for this payment: somebody on the way gives an old answer once more.
    @Test func anAddressThatWasPaidIsNotPaidAgain() async throws {
        let net = PretendNetwork(), vault = Vault(store: MemoryStore(), suite: freshSuite()), face = Vault.Unlock.face(reason: "Test"), first = Box()
        _ = try await vault.restore(phrase: phrase, password: "long enough")
        net.holdings = [PretendNetwork.usdcNear: 100_000_000]
        net.tamper = { answer in
            guard answer["quote"]?["depositAddress"] != nil else { return answer }
            guard let kept = first.value else { first.value = answer; return answer }
            return kept.setting(["quoteRequest", "deadline"], to: answer["quoteRequest"]!["deadline"])
        }
        let wallet = net.wallet(vault), spend = Spend(from: "USDC", amount: Amount("10", decimals: 18)!, goal: .send(to: HiddenFeeTests.friend, on: .base))
        _ = try await wallet.approve(try await wallet.estimate(spend), with: face)
        net.settle()
        net.now += 60
        await #expect(throws: QuoteProblem.strangeAddress) { _ = try await wallet.approve(try await wallet.estimate(spend), with: face) }
        #expect(net.submitted.count == 1)
    }
}

struct UnlistedTests {
    /// Nothing that is held is left out in silence. Its name is not shown: anybody can send a thing with any name.
    @Test func whatNobodyListsIsCounted() {
        let rows = CoinBalance.rows([PretendNetwork.usdcNear: 5_000_000, "nep141:a.near": 7, "nep141:b.near": 1], tokens: [], markets: [:])
        let snapshot = WalletSnapshot(BalanceSheet(account: "a", coins: rows, read: .now, hasList: true, hasMarkets: true))
        #expect(snapshot.unlisted == 2)
        #expect(!snapshot.coins.contains { $0.symbol.contains("near") })
    }
}
