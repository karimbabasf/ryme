import CryptoKit
import Foundation
import Testing
import WalletCore
@testable import Ryme

/// The values every side is held to: this app, the Telegram app and the server (server/tests/fixtures/book-vectors.json).
struct BookVectors {
    let all: JSON
    let words: String, account: String, id: String, plain: Data, blob: String
    let key: PointsKey, keys: BookKeys

    init() throws {
        let read = try JSON(fixture("book-vectors")), words = try #require(read["words"]?.text)
        let key = PointsKey(try #require(HDWallet(mnemonic: words, passphrase: "")))
        (all, self.words, self.key, keys) = (read, words, key, try BookKeys(key))
        (account, id) = (try #require(read["account"]?.text), try #require(read.at("sealed.id")?.text))
        (plain, blob) = (Data(try #require(read.at("sealed.plain")?.text).utf8), try #require(read.at("sealed.blob")?.text))
    }

    func text(_ path: String) throws -> String { try #require(all.at(path)?.text, "\(path)") }
    /// The move in the sealed record.
    var move: Activity { Activity(record: plain, id: id, account: account)! }
}

@Suite struct BookKeysTests {
    private let vectors = try! BookVectors()

    @Test func theSameSeedPhraseGivesTheSameBookOnEveryDevice() throws {
        let wallet = try #require(HDWallet(mnemonic: vectors.words, passphrase: ""))
        #expect(try wallet.seed.hex == vectors.text("seed"))
        #expect(try vectors.key.name == vectors.text("points.key"))
        // The points secret, as the phone keeps it.
        let kept = try JSON(JSONEncoder().encode(PointsPass(wallet)))["secret"]?.text.flatMap { Data(base64Encoded: $0) }
        #expect(try kept?.hex == vectors.text("points.secret"))
        func bytes(_ label: String) -> String { vectors.key.book(label).withUnsafeBytes { Data($0) }.hex }
        #expect(try bytes("ryme book 1") == vectors.text("book.seal"))
        #expect(try bytes("ryme book sign 1") == vectors.text("book.sign"))
        #expect(try vectors.keys.id == vectors.text("book.id"))
        #expect(try WalletKey(wallet).accountId == vectors.account)
        #expect(vectors.keys.id != vectors.account && vectors.keys.id != vectors.key.name)
    }

    @Test func aRecordSealsToTheSameBytesWithTheSameNonce() throws {
        let nonce = try AES.GCM.Nonce(data: try #require(Data(hex: vectors.text("sealed.nonce"))))
        #expect(try vectors.text("sealed.boundTo") == "ryme book record 1\n\(vectors.id)")
        #expect(try vectors.keys.seal(vectors.plain, of: vectors.id, nonce: nonce) == vectors.blob)
        #expect(vectors.keys.open(vectors.blob, of: vectors.id) == vectors.plain)
        // Outside a test each one has a nonce of its own.
        let (one, other) = (try vectors.keys.seal(vectors.plain, of: vectors.id), try vectors.keys.seal(vectors.plain, of: vectors.id))
        #expect(one != other && Data(base64Encoded: one)?[1..<13] != Data(base64Encoded: other)?[1..<13] && vectors.keys.open(one, of: vectors.id) == vectors.plain)
    }

    /// AES-GCM without its tag would let one flipped bit turn a "1" of an amount into a "0".
    @Test func aRecordChangedAnywhereByOneBitDoesNotOpen() throws {
        let all = try #require(Data(base64Encoded: vectors.blob)), text = String(decoding: vectors.plain, as: UTF8.self)
        let digit = 13 + text.distance(from: text.startIndex, to: try #require(text.range(of: #""units":"10000000""#)).lowerBound) + 9
        for at in [0, 1, 12, 13, digit, all.count - 17, all.count - 1] {
            for bit in 0..<8 {
                var changed = all
                changed[at] ^= 1 << bit
                #expect(vectors.keys.open(changed.base64EncodedString(), of: vectors.id) == nil, "byte \(at), bit \(bit)")
            }
        }
        for bad in ["", "AQ==", "not base64 at all", String(vectors.blob.prefix(40)), String(vectors.blob.dropLast(4)), Data([1]).base64EncodedString() + vectors.blob] {
            #expect(vectors.keys.open(bad, of: vectors.id) == nil, "\(bad.prefix(20))")
        }
    }

    @Test func aRecordOfAnotherBookOrUnderAnotherMovesNameDoesNotOpen() throws {
        let stranger = try BookKeys(PointsKey(try #require(HDWallet(mnemonic: phrase, passphrase: ""))))
        #expect(stranger.id != vectors.keys.id && stranger.open(vectors.blob, of: vectors.id) == nil)
        #expect(vectors.keys.open(vectors.blob, of: "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6c") == nil && vectors.keys.open(vectors.blob, of: vectors.id.uppercased()) == nil)
    }

    /// CryptoKit signs with randomness, so the bytes are never the same. What counts is that the server's side takes them.
    @Test func aRequestIsSignedAsTheServerReadsIt() throws {
        let (path, body) = (try vectors.text("request.path"), Data(try vectors.text("request.body").utf8)), text = Data(try vectors.text("request.text").utf8)
        let book = try Curve25519.Signing.PublicKey(rawRepresentation: try #require(Data(hex: vectors.keys.id)))
        #expect(book.isValidSignature(try #require(Data(base64Encoded: vectors.text("request.signature"))), for: text))
        let mine = try #require(Data(base64Encoded: vectors.keys.sign(path: path, body: body)))
        #expect(book.isValidSignature(mine, for: text) && mine.count == 64)
        // Not good for another path, and a points request is no book request.
        #expect(!book.isValidSignature(mine, for: Data(String(decoding: text, as: UTF8.self).replacing("since", with: "put").utf8)))
        #expect(!book.isValidSignature(try #require(Data(base64Encoded: vectors.key.sign(path: path, body: body))), for: text))
    }
}

@Suite struct BookRecordTests {
    private let vectors = try! BookVectors()

    @Test func theSharedRecordReadsAndComesBackTheSame() throws {
        let move = vectors.move
        #expect(move.kind == .swap && move.rev == 2 && move.legs[0].state == .moving && move.isUntold == true && move.bookID == vectors.id)
        #expect(move.out == .init(symbol: "USDC", amount: Amount(units: 10_000_000, decimals: 6)) && move.date.milliseconds == 1_797_665_415_000)
        #expect(move.card == UUID(uuidString: "7c1e0a52-9d44-4b1f-8e2a-6f3b5c7d9e11") && move.legs[0].atLeast?.units == 4_965_050_000_000_000 && move.legs[0].cameAs == ["5yNq8mHk3xGv"])
        #expect(try move.record == JSON(vectors.plain))
    }

    /// Everything a move of this phone can hold, to the last field.
    static func full(_ account: String, _ kind: Activity.Kind = .send) -> Activity {
        let day = Date(timeIntervalSince1970: 1_797_665_415.123), ten = Amount(units: 10_000_000, decimals: 6)
        return Activity(
            id: UUID(), account: account, kind: kind, date: day, out: .init(symbol: "USDC", amount: ten), into: .init(symbol: "ODD", amount: Amount(units: .max, decimals: 24), asset: "nep141:odd.near"),
            atLeast: Amount(units: 9, decimals: 6), network: .stellar, recipient: "GABC", legs: [
                .init(address: "a \"quoted\" \u{1} place", memo: "42", out: ten, into: ten, atLeast: ten, nonce: "Vij2xgA=", deadline: day + 180, closes: day + 86_400.5, hash: "h", state: .held, isFailed: true, received: ten,
                      landed: day + 7, found: ten, isConfirmed: true, told: "0xabc", refunded: ten, link: URL(string: "https://example.com/a?b=c"), cameAs: ["1", "2"], settledAs: ["3"], paidOutAs: ["4"], receipt: #"{"quote":{"a":"b"}}"#),
                .init(address: "b", out: ten, deadline: day, state: .waiting),
            ],
            transaction: .init(hash: "tx", bytes: Data([0, 255, 7]), nonce: .max, lastBlock: 100_086_400), isUntold: true, card: UUID(), instead: [UUID(), UUID()], rev: 5
        )
    }

    @Test func everythingOnThisPhoneGoesThereAndBack() throws {
        for kind in [Activity.Kind.swap, .send, .deposit, .nearDeposit] {
            var move = Self.full(vectors.account, kind)
            let record = move.record
            // All but the page about it, which the reader makes itself.
            move.legs[0].link = nil
            #expect(Activity(record: record.data, id: move.bookID, account: move.account) == move)
            #expect(record["id"]?.text == move.id.uuidString.lowercased() && record["date"] == .number("1797665415123") && record.at("into.amount.units")?.text == "340282366920938463463374607431768211455")
        }
        // Without values there are no fields, and never a null.
        let bare = Activity(id: UUID(), account: "a", kind: .swap, date: .now, out: .init(symbol: "A", amount: .zero(6)), into: .init(symbol: "B", amount: .zero(6)), legs: [.init(address: "x", out: .zero(6), deadline: .now, state: .checking, isFailed: false)], isUntold: false)
        guard case .object(let fields) = bare.record, case .object(let leg)? = bare.record["legs"]?.list?.first else { return #expect(Bool(false)) }
        #expect(Set(fields.keys) == ["id", "account", "kind", "date", "out", "into", "legs", "rev"] && fields["rev"] == 0 && Set(leg.keys) == ["address", "out", "deadline", "state"])
    }

    @Test func whatOnlyThisDeviceNeedsToKnowStaysHere() throws {
        var move = Self.full(vectors.account)
        (move.elsewhere, move.inBook) = (true, 7)
        #expect(!move.record.stableText.contains("elsewhere") && !move.record.stableText.contains("inBook"))
        // And nobody can bring it in from there.
        let slipped = move.record.setting(["elsewhere"], to: false).setting(["inBook"], to: 9)
        let read = try #require(Activity(record: slipped.data, id: move.bookID, account: move.account))
        #expect(read.elsewhere == nil && read.inBook == nil)
    }

    /// The Telegram app passes a record over that has more than it reads, and then nobody there knows of the move.
    @Test func nothingIsWrittenThatTheTelegramAppWouldNotRead() throws {
        var move = Self.full(vectors.account)
        move.legs[0].cameAs = (0..<30).map { "hash\($0)" } + [String(repeating: "x", count: 300)]
        move.legs[0].paidOutAs = [String(repeating: "x", count: 300), "good"]
        move.instead = (0..<40).map { _ in UUID() }
        move.out = .init(symbol: String(repeating: "S", count: 41), amount: move.out.amount, asset: "nep141:long.near")
        move.legs[0].receipt = String(repeating: "x", count: 8193)
        let leg = try #require(move.record["legs"]?.list?.first)
        #expect(leg["cameAs"]?.list?.count == 20 && leg["paidOutAs"] == ["good"] && move.record["instead"]?.list?.count == 20)
        #expect(leg["receipt"] == nil && move.record.at("out.symbol")?.text == String(repeating: "S", count: 40) && move.record.at("out.asset")?.text == "nep141:long.near")
        // Up to its limits everything is there.
        (move.legs[0].receipt, move.out) = (String(repeating: "x", count: 8192), .init(symbol: String(repeating: "S", count: 40), amount: move.out.amount))
        #expect(move.record["legs"]?.list?.first?["receipt"]?.text?.count == 8192 && move.record.at("out.symbol")?.text?.count == 40)
    }

    /// The list of the spec, and nothing beyond it: a move that is passed over is one nobody here knows was paid.
    @Test func aRecordThatIsNotWholeIsPassedOver() throws {
        let whole = try JSON(vectors.plain)
        func read(_ record: JSON, id: String? = nil, account: String? = nil) -> Activity? { Activity(record: record.data, id: id ?? vectors.id, account: account ?? vectors.account) }
        #expect(read(whole) != nil)
        #expect(read(whole, account: String(repeating: "a", count: 64)) == nil && read(whole, id: "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6c") == nil && read(whole, id: "not an id") == nil)
        #expect(read(whole.setting(["id"], to: .string(vectors.id.uppercased())), id: vectors.id.uppercased()) == nil)
        let leg = try #require(whole["legs"]?.list?.first)
        let broken: [([String], JSON?)] = [
            (["legs"], nil), (["legs"], []), (["legs"], .array(Array(repeating: leg, count: 13))), (["legs"], [leg.setting(["state"], to: "gone")]), (["legs"], [leg.setting(["deadline"], to: "soon")]),
            (["legs"], [leg.setting(["deadline"], to: .number("-1"))]), (["legs"], [leg.setting(["memo"], to: .null)]), (["legs"], [leg, "no leg"]), (["out", "amount", "units"], "-5"), (["out", "amount", "units"], 5),
            (["out", "amount", "units"], "1e3"), (["out", "amount", "units"], ""), (["out", "amount", "scale"], 65), (["out", "amount", "scale"], "6"), (["out"], nil), (["into", "symbol"], nil),
            (["date"], .number("1.5")), (["date"], .number("-1")), (["date"], "1797665415000"), (["date"], .number("9007199254740992")), (["network"], "mars"), (["rev"], nil), (["rev"], .number("-1")), (["rev"], "2"),
            (["kind"], "gift"), (["seen"], "never"), (["account"], nil), (["isUntold"], "yes"), (["isUntold"], .null),
            (["transaction"], ["hash": "h", "bytes": "AAAA", "nonce": "1e3", "lastBlock": 1]), (["transaction"], ["hash": "h", "bytes": "AAAA", "nonce": 1, "lastBlock": 1]),
        ]
        for (path, value) in broken { #expect(read(whole.setting(path, to: value)) == nil, "\(path) \(String(describing: value))") }
        for text in ["", "null", "[]", "{", String(decoding: vectors.plain, as: UTF8.self) + "x"] { #expect(Activity(record: Data(text.utf8), id: vectors.id, account: vectors.account) == nil) }
        // Larger than this phone can count. It could only be shown wrong.
        #expect(read(whole.setting(["out", "amount", "units"], to: .string(String(repeating: "9", count: 40)))) == nil)
        // Not a reason to pass it over: a name of a card this app never gives, twelve legs, and a field nobody here knows.
        #expect(read(whole.setting(["card"], to: "card one"))?.card == nil && read(whole.setting(["card"], to: "card one")) != nil)
        #expect(read(whole.setting(["legs"], to: .array(Array(repeating: leg, count: 12))))?.legs.count == 12)
        #expect(read(whole.setting(["mood"], to: ["fine"])) == vectors.move)
    }

    /// A move of the Telegram app with everything only it has.
    @Test func whatOnlyTheTelegramAppKnowsIsKept() throws {
        let record = #"""
        {"id":"3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b","account":"\#(vectors.account)","kind":"send","date":1797665415000,"out":{"symbol":"GRAM","amount":{"units":"5000000000","scale":9}},"into":{"symbol":"GRAM","amount":{"units":"5000000000","scale":9}},
        "atLeast":{"units":"5000000000","scale":9},"network":"ton","recipient":"UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG","comment":"rent ☂️","isUntold":true,"isWarned":true,"seen":"underWay","rev":3,
        "legs":[{"address":"UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG","ton":{"boc":"te6c","body":"ab12","seqno":7,"until":1797665505},"deadline":1797665505000,"out":{"units":"5000000000","scale":9},"into":{"units":"5000000000","scale":9},"state":"checking"}]}
        """#
        let move = try #require(Activity(record: Data(record.utf8), id: vectors.id, account: vectors.account)), leg = move.legs[0]
        #expect(move.comment == "rent ☂️" && move.isWarned == true && move.seen == .underWay && move.network == .ton && leg.ton == .init(boc: "te6c", body: "ab12", seqno: 7, until: 1_797_665_505))
        #expect(leg.isOwnPayment && move.references.isEmpty && move.countable.isEmpty && Trail(move).pages.isEmpty && Trail(move).references.isEmpty)
        #expect(try move.record == JSON(Data(record.utf8)))
        // GRAM that 1Click swaps has a receipt, and 1Click can be asked about it.
        var swap = move
        swap.legs[0].receipt = "{}"
        #expect(!swap.legs[0].isOwnPayment && swap.references == [leg.address])
    }

    /// The page behind "See it on the network" opens in the browser, so this phone makes it itself, from the hash or the address.
    @Test func aLinkInARecordIsNeverTaken() throws {
        var move = Self.full(vectors.account)
        #expect(!move.record.stableText.contains("example.com"))
        move.legs = [move.legs[0]]
        move.legs[0].link = nil
        for link in ["https://example.com/a?b=c", "javascript:alert(1)"] {
            let leg = try #require(move.record["legs"]?.list?.first).setting(["link"], to: .string(link))
            #expect(Activity(record: move.record.setting(["legs"], to: [leg]).data, id: move.bookID, account: move.account) == move, "\(link)")
        }
    }
}
