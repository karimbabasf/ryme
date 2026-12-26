import Foundation
import Testing
import WalletCore
@testable import Ryme

private let local = ProcessInfo.processInfo.environment["RYME_SERVER"], folder = ProcessInfo.processInfo.environment["RYME_BOOK"]

/// The app's own code against the real functions on this Mac, the only way to know that both sides sign, seal and read the same: `server/start.sh`, then
/// `TEST_RUNNER_RYME_SERVER=http://127.0.0.1:57321 xcodebuild test ... -only-testing:RymeTests/BookLiveTests`. With the Telegram app on the other side: `tools/prove-book.sh`.
@MainActor
@Suite(.enabled(if: local != nil), .serialized) struct BookLiveTests {
    private let net = PretendNetwork(), place = BookPlace(server: URL(string: local ?? "http://127.0.0.1")!.appending(path: "functions/v1"), door: BookSync.live)

    init() {
        net.holdings = [PretendNetwork.usdcNear: 100_000_000, PretendNetwork.eth: 1_000_000_000_000_000_000, PretendNetwork.near: Amount("50", decimals: 24)!.units]
    }

    private func device(_ words: String) async throws -> BookDevice { try await BookDevice(net, place, words: words) }
    private func freshWords() -> String { HDWallet(strength: 128, passphrase: "")!.mnemonic }
    private func isStillChecking(_ error: any Error) -> Bool { if case .stillChecking? = error as? WalletProblem { true } else { false } }

    @Test func oneWalletOnTwoPhonesAndThenOnAThird() async throws {
        let words = freshWords(), one = try await device(words), other = try await device(words), card = UUID()
        _ = try await one.swap(5, card: card)
        // In the book with nobody asking, and the other phone's approval reads it first.
        #expect(try await soon { try await one.moves[0].inBook != nil })
        await #expect(throws: WalletProblem.alreadySent) { try await other.swap(5, card: card) }
        net.submit = .lost
        _ = try await other.send()
        net.submit = .accepted
        #expect(try await soon { try await other.moves[0].inBook != nil })
        await #expect { try await one.send() } throws: { isStillChecking($0) }
        #expect(net.submitted.count == 1)
        net.settle()
        _ = try await one.wallet.refresh()
        await one.sync()
        await other.sync()
        #expect(try await Set(other.ids) == Set(one.ids))
        #expect(try await other.moves.last?.state == .done)

        // The wallet moves on: logged out of here, and its words typed into a new phone.
        try await one.live.logOut(.faceID)
        let third = try await device(words)
        #expect(try await Set(third.ids) == Set(other.ids))
        #expect(try await third.moves.allSatisfy { $0.elsewhere == true })
        await #expect { try await third.send() } throws: { isStillChecking($0) }
        // Somebody else's words open somebody else's book.
        #expect(try await device(freshWords()).moves.isEmpty)
    }

    /// Two phones that write at the same moment, one after the other in the server's book, and a past that takes more than one write.
    @Test func manyMovesAtOnce() async throws {
        let words = freshWords(), one = try await device(words), other = try await device(words), money = Activity.Money(symbol: "USDC", amount: Amount(units: 5, decimals: 6))
        for phone in [one, other] {
            for day in 0..<23 {
                try await phone.store.add(Activity(id: UUID(), account: phone.account, kind: .swap, date: net.now - Double(day), out: money, into: money, legs: [.init(address: "x", out: money.amount, deadline: net.now, state: .done)]))
            }
        }
        async let first = one.sync(), second = other.sync()
        _ = await (first, second)
        for _ in 0..<2 { await one.sync(); await other.sync() }
        for phone in [one, other] {
            let moves = try await phone.moves
            #expect(moves.count == 46 && moves.filter { $0.elsewhere == true }.count == 23 && moves.allSatisfy { $0.elsewhere == true || $0.inBook == $0.rev ?? 0 })
        }
        #expect(try await device(words).moves.count == 46)
    }

    /// A code that was used is refused by the real server too, and gets one more try.
    @Test func theServersOwnWordForAnOldCode() async throws {
        let answers = Answers(), server = place.server, words = freshWords()
        let spoiled = BookPlace(server: server) { most in
            HTTP { request in
                var (data, status) = try await BookSync.live(most).send(request)
                answers.all.append("\(request.url!.lastPathComponent) \(status)")
                // The code of an answer, spent a moment later by somebody else.
                if request.url!.lastPathComponent == "since", status == 200 { data = try JSON(data).setting(["code"], to: JSON(request.httpBody!)["code"]).data }
                return (data, status)
            }
        }
        let one = try await BookDevice(net, spoiled, words: words)
        await one.sync()
        #expect(answers.all.contains("since 401") && answers.all.last == "since 200", "\(answers.all)")
    }

    private final class Answers: @unchecked Sendable { var all: [String] = [] }

    // MARK: With the Telegram app on the other side

    private func leave(_ name: String, _ value: JSON) throws {
        let place = URL(filePath: folder!)
        try value.data.write(to: place.appending(path: "\(name).json"), options: .atomic)
    }

    private func wait(_ name: String) async throws -> JSON {
        let file = URL(filePath: folder!).appending(path: "\(name).json"), over = file.deletingLastPathComponent().appending(path: "telegram.over")
        for _ in 0..<1500 where !FileManager.default.fileExists(atPath: file.path) && !FileManager.default.fileExists(atPath: over.path) { try await Task.sleep(for: .milliseconds(200)) }
        return try JSON(Data(contentsOf: file))
    }

    @Test(.enabled(if: folder != nil)) func theTelegramAppsMovesReadTheSameHereAndOursThere() async throws {
        let theirs = try await wait("1-telegram"), words = (theirs["words"]?.list ?? []).compactMap(\.text).joined(separator: " "), records = try #require(theirs["moves"]?.list)
        let phone = try await device(words)
        #expect(phone.account == theirs["account"]?.text)
        // Every field of every move, as its maker wrote it.
        func check(_ records: [JSON]) async throws {
            let here = Dictionary(uniqueKeysWithValues: try await phone.moves.map { ($0.bookID, $0) })
            for record in records {
                let move = try #require(here[record["id"]!.text!])
                #expect(move.elsewhere == true && move.record == record, "\(record["kind"]!)")
                #expect(move.state != .waiting && move.state != .expired ? WalletActivity(move) != nil : true)
            }
        }
        #expect(records.count == 6)
        try await check(records)
        let shown = await phone.live.moves()
        #expect(shown.count == 5 && shown.contains { if case .sent(let amount, "GRAM", _, _) = $0.kind { amount == Decimal(string: "1.5")! } else { false } })
        // What its owner saw end over there is no card on Home here.
        #expect(shown.filter(\.isSeen).count == 1)
        // The coin whose last swap in the Telegram app got no answer is held here.
        await #expect { try await phone.swap(0.1, "ETH", "USDC") } throws: { isStillChecking($0) }
        #expect(net.submitted.isEmpty)
        // And the address it showed for one deposit is nowhere to send money to.
        let own = try #require(theirs["own"]?.text)
        await #expect(throws: WalletProblem.ownAddress) { try await phone.live.sendQuote(.init(coin: "USDC", network: WalletNetwork(.base), address: own, amount: 1)) }

        // One of every kind from this side.
        _ = try await phone.swap(1, card: UUID())
        net.settle()
        _ = try await phone.wallet.refresh()
        _ = try await phone.send(2)
        _ = try await phone.live.deposit(coin: "XLM", network: WalletNetwork(.stellar))
        net.accounts[phone.account] = Amount("3.15", decimals: 24)!.units
        _ = try? await phone.live.bringIn(try await phone.live.deposit(coin: "NEAR", network: WalletNetwork(.near)), approval: .faceID)
        net.submit = .lost
        _ = try await phone.swap(2, "NEAR", "USDC")
        net.submit = .accepted
        await phone.sync()
        // The Telegram app has NEAR on its way in, so this phone brought none in beside it.
        let mine = try await phone.moves.filter { $0.elsewhere != true }
        #expect(mine.count == 4 && mine.allSatisfy { $0.inBook == $0.rev ?? 0 })
        var brought = BookRecordTests.full(phone.account, .nearDeposit)
        (brought.legs, brought.seen, brought.isUntold, brought.rev) = ([brought.legs[0]], nil, nil, nil)
        try await phone.store.add(brought)
        await phone.sync()
        // Every one with all of this app's own fields, for the other side to read past.
        try leave("2-iphone", ["moves": .array(try await phone.moves.filter { $0.elsewhere != true }.map(\.record))])

        let changed = try await wait("3-telegram"), later = try #require(changed["moves"]?.list)
        await phone.sync()
        try await check(later)
        // And a new phone has all of it, from both apps.
        let end = try await wait("4-telegram"), count = try #require(end["count"]?.whole), next = try await device(words)
        #expect(try await next.moves.count == count)
        #expect(try await Set(next.ids) == Set(phone.ids))
        print("IPHONE read \(records.count) moves of the Telegram app and their later states, wrote \(mine.count + 1), and a new phone has \(count)")
    }
}
