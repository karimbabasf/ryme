import Foundation
import Testing
@testable import Ryme

/// The button under a problem says something its owner can do.
@MainActor
struct WayOnTests {
    private let wallet = SampleWallet(arguments: ["-sample", "full", "-fast"])

    private func coin(_ id: String, holding balance: Decimal) throws -> WalletCoin {
        var coin = try #require(SampleData.coins.first { $0.id == id })
        coin.balance = balance
        return coin
    }

    @Test func allOfItCannotGetBigger() throws {
        let usdc = try coin("usdc", holding: 10), costly = WalletProblem.tooCostly(Decimal(string: "0.041")!)
        #expect(costly.needsMore(of: usdc, paying: 10))
        #expect(!costly.needsMore(of: usdc, paying: 5))
        #expect(costly.sentence(paying: 10, of: usdc) == "Your money has not moved. That's all you have, and fees and price would take 4.1% of it. Add more USDC first.")
        #expect(costly.sentence(paying: 5, of: usdc) == costly.sentence)
        // The least is more than there is, whatever is typed.
        #expect(WalletProblem.belowMinimum(11).needsMore(of: usdc, paying: 1))
        #expect(!WalletProblem.belowMinimum(9).needsMore(of: usdc, paying: 1))
        #expect(!WalletProblem.offline.needsMore(of: usdc, paying: 10))
    }

    @Test func aGoodAddressForAnotherCoinAsksForThatCoin() throws {
        let send = SendModel(coin: try coin("btc", holding: 1), service: wallet)
        send.address = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU"
        send.readAddress()
        #expect(send.needsOtherCoin)
        // No coin gets there from this app.
        send.address = "rDsbeomae4FXwgQTJp9Rs64Qg9vDiTCdBv"
        send.readAddress()
        #expect(send.isWrongNetwork && !send.needsOtherCoin)
        // A typo is a typo.
        send.address = "7xKXtg2CW87d97TXJSDpb"
        send.readAddress()
        #expect(send.isUnknownAddress && !send.needsOtherCoin)
    }

    @Test func aSendThatCameBackIsNotCalledSent() throws {
        let network = try coin("sol", holding: 1).networks[0]
        func title(_ status: WalletActivity.Status, arrived: Decimal? = nil) -> String {
            WalletActivity(id: "a", kind: .sent(1, coin: "sol", to: "b", network: network), date: .now, status: status, arrived: arrived).summary { _ in nil }
        }
        #expect(title(.refunded) == "Send came back")
        #expect(title(.neverLeft) == "Not sent")
        #expect(title(.done) == "Sent")
        #expect(title(.moving) == "Sent")
        // A part of it got there.
        #expect(title(.refunded, arrived: 1) == "Sent")
    }

    @Test func theMailToSupportHasTheReference() throws {
        let parts = try #require(URLComponents(url: Support.mail(["one-time/address&1", "two"]), resolvingAgainstBaseURL: false))
        #expect(parts.scheme == "mailto" && parts.path == Support.address)
        #expect(parts.queryItems?.first { $0.name == "body" }?.value == "\n\nReference: one-time/address&1\nReference: two")
        #expect(Support.mail().absoluteString == "mailto:help@rymewallet.com?subject=Ryme%20support")
    }

    /// On 2026-12-23 people waited for days on moves the swap service answered 404 about: "on its way", and nobody to write to.
    @Test func aMoveThatIsAnHourLateNamesSupport() throws {
        let start = Date(timeIntervalSince1970: 1_797_000_000), network = try coin("sol", holding: 1).networks[0]
        func help(_ kind: WalletActivity.Kind, _ status: WalletActivity.Status, isConfirmed: Bool = false) -> Date? {
            WalletActivity(id: "a", kind: kind, date: start, status: status, isConfirmed: isConfirmed).helpAt
        }
        for kind in [WalletActivity.Kind.swap(paid: 1, from: "sol", got: 2, to: "usdc"), .sent(1, coin: "sol", to: "b", network: network)] {
            #expect(help(kind, .moving) == start.addingTimeInterval(3600))
            #expect(help(kind, .checking) == start.addingTimeInterval(3600))
            #expect(help(kind, .held) == .distantPast)
            for status in [WalletActivity.Status.done, .refunded, .neverLeft] { #expect(help(kind, status) == nil) }
        }
        // A chain takes the time it takes. Once the money is there for good, the rest is up to the swap service.
        #expect(help(.received(1, coin: "sol"), .moving) == nil)
        #expect(help(.received(1, coin: "sol"), .moving, isConfirmed: true) == start.addingTimeInterval(3600))
    }

    /// The engine's "held" is the service's word that it failed or stopped halfway, and nobody knows more.
    @Test func moneyThatIsStuckIsNeitherLostNorSafe() throws {
        let usdc = try coin("usdc", holding: 1), move = WalletActivity(id: "a", kind: .received(5, coin: "usdc"), date: .now, status: .held)
        let story = move.story { _ in usdc }
        #expect(story.contains("has a problem with it") && story.contains("contact support"))
        for word in ["lost", "safe", "failed", "slow"] { #expect(!story.contains(word)) }
    }

    /// After the day's last answer another try brings the same line, until the time it names.
    @Test func theDailyLimitOffersNoOtherTry() {
        func answer(_ trouble: AgentTrouble) -> Answer {
            let answer = Answer()
            answer.fail(trouble)
            return answer
        }
        #expect(!answer(.dailyLimit(until: .now + 3600)).canRetry)
        #expect(answer(.dailyLimit(until: .now - 1)).canRetry)
        #expect(answer(.offline).canRetry && answer(.busy).canRetry && answer(.notPrivate).canRetry)
    }

    /// "To the latest" keeps off what can be tapped, and comes back beside words.
    @Test func theButtonToTheEndKeepsOffTheCards() {
        let reading = Reading(), card = UUID()
        reading.place = .init(end: 2000, seen: 1000)
        #expect(reading.isBehind)
        reading.cards[card] = 700...960
        #expect(!reading.isBehind, "The card ends under it")
        reading.place.seen = 1100
        #expect(reading.isBehind)
        reading.cards[card] = 900...1500
        #expect(!reading.isBehind)
        reading.cards[card] = nil
        #expect(reading.isBehind)
    }
}
