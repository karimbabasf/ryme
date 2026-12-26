import Foundation

/// A move as the book keeps it, in the words both apps share (docs/book-sync.md, "The record"). Fields without a value are left out, times are whole milliseconds,
/// and base units are text.
extension Activity {
    /// The most the Telegram app reads: this many letters of a text, a symbol and a signed quote, and hashes of one kind. It passes a record with more over, and a move nobody there knows
    /// of can be paid again there. It counts in UTF-16.
    private static let longest = 256, mostHashes = 20
    fileprivate static let longestSymbol = 40, longestReceipt = 8192

    /// What the server and every device call it.
    var bookID: String { id.uuidString.lowercased() }

    var record: JSON {
        var fields: [String: JSON] = [
            "id": .string(bookID), "account": .string(account), "kind": .string(kind.rawValue), "date": date.record, "out": out.record, "into": into.record,
            "legs": .array(legs.map(\.record)), "rev": .number(String(rev ?? 0)),
        ]
        fields["atLeast"] = atLeast?.record
        fields["network"] = network.map { .string($0.rawValue) }
        fields["recipient"] = recipient.map { .string($0) }
        fields["comment"] = comment.map { .string($0) }
        fields["transaction"] = transaction.map {
            ["hash": .string($0.hash), "bytes": .string($0.bytes.base64EncodedString()), "nonce": .string(String($0.nonce)), "lastBlock": .number(String($0.lastBlock))]
        }
        fields["isUntold"] = isUntold == true ? true : nil
        fields["isWarned"] = isWarned == true ? true : nil
        fields["seen"] = seen.map { .string($0.rawValue) }
        fields["card"] = card.map { .string($0.uuidString.lowercased()) }
        fields["instead"] = instead.map { .array($0.suffix(Self.mostHashes).map { .string($0.uuidString.lowercased()) }) }
        return fields.json
    }

    /// Without 1Click's signed quotes, which are most of a move in many parts. They are for a dispute, and the device that made the move keeps them.
    var withoutReceipts: Self {
        var bare = self
        for index in legs.indices { bare.legs[index].receipt = nil }
        return bare
    }

    /// Only what the Telegram app reads: a hash that is longer is no hash.
    fileprivate static func hashes(_ all: [String]?) -> JSON? { all.map { .array($0.filter { $0.utf16.count <= longest }.prefix(mostHashes).map { .string($0) }) } }
}

private extension Activity.Leg {
    var record: JSON {
        var fields: [String: JSON] = ["address": .string(address), "out": out.record, "deadline": deadline.record, "state": .string(state.rawValue)]
        fields["memo"] = memo.map { .string($0) }
        fields["into"] = into?.record
        fields["atLeast"] = atLeast?.record
        fields["nonce"] = nonce.map { .string($0) }
        fields["ton"] = ton.map { ["boc": .string($0.boc), "body": .string($0.body), "seqno": .number(String($0.seqno)), "until": .number(String($0.until))] }
        fields["closes"] = closes?.record
        fields["isFailed"] = isFailed == true ? true : nil
        fields["isConfirmed"] = isConfirmed == true ? true : nil
        fields["received"] = received?.record
        fields["landed"] = landed?.record
        fields["refunded"] = refunded?.record
        fields["cameAs"] = Activity.hashes(cameAs)
        fields["settledAs"] = Activity.hashes(settledAs)
        fields["paidOutAs"] = Activity.hashes(paidOutAs)
        fields["receipt"] = receipt.flatMap { $0.utf16.count <= Activity.longestReceipt ? .string($0) : nil }
        // This app's own. The Telegram app reads past them.
        fields["hash"] = hash.map { .string($0) }
        fields["found"] = found?.record
        fields["told"] = told.map { .string($0) }
        return fields.json
    }
}

private extension Activity.Money {
    var record: JSON {
        var fields: [String: JSON] = ["symbol": .string(String(decoding: symbol.utf16.prefix(Activity.longestSymbol), as: UTF16.self)), "amount": amount.record]
        fields["asset"] = asset.map { .string($0) }
        return fields.json
    }
}

private extension Amount {
    var record: JSON { ["units": .string(String(units)), "scale": .number(String(decimals))] }
}

private extension Date {
    var record: JSON { .number(String(max(0, milliseconds))) }
}

// MARK: Reading

extension Activity {
    /// The move in a record of this wallet's book, or nil for one that is not whole, is about another move than its name says, or belongs to another wallet. It is refused for
    /// nothing else: a move that is passed over is one that nobody here knows was paid. Fields this app does not know are read past, because only the device that wrote them
    /// ever writes that move again.
    init?(record plain: Data, id name: String, account: String) {
        guard let id = UUID(uuidString: name), let move = try? BookFields(JSON(plain)), let read = try? Self(move, id: id, account: account), read.bookID == name else { return nil }
        self = read
    }

    private init(_ move: BookFields, id: UUID, account: String) throws {
        guard try move.text("id") == id.uuidString.lowercased(), try move.text("account") == account, let legs = move["legs"]?.list, (1...12).contains(legs.count) else { throw BookFields.NotWhole() }
        self.init(
            id: id, account: account, kind: try move.word("kind"), date: try move.time("date"), out: try Money(move.fields("out")), into: try Money(move.fields("into")),
            atLeast: try move.maybe("atLeast", move.amount), network: try move.maybe("network", move.word), recipient: try move.maybe("recipient", move.text),
            comment: try move.maybe("comment", move.text), legs: try legs.map { try Leg(BookFields($0)) },
            transaction: try move.maybe("transaction") { name in
                let sent = try move.fields(name)
                guard let bytes = Data(base64Encoded: try sent.text("bytes")), let nonce = UInt128(digits: try sent.text("nonce")).flatMap(UInt64.init(exactly:)) else { throw BookFields.NotWhole() }
                return Transaction(hash: try sent.text("hash"), bytes: bytes, nonce: nonce, lastBlock: UInt64(try sent.whole("lastBlock")))
            },
            isUntold: try move.maybe("isUntold", move.flag), isWarned: try move.maybe("isWarned", move.flag), seen: try move.maybe("seen", move.word),
            // A card is only ever in a chat of the phone that made it, so one under another kind of name is none of ours.
            card: try move.maybe("card", move.text).flatMap(UUID.init(uuidString:)), instead: try move.maybe("instead", move.texts)?.compactMap(UUID.init(uuidString:)),
            rev: try move.whole("rev")
        )
    }
}

private extension Activity.Leg {
    init(_ leg: BookFields) throws {
        self.init(
            address: try leg.text("address"), memo: try leg.maybe("memo", leg.text), out: try leg.amount("out"), into: try leg.maybe("into", leg.amount), atLeast: try leg.maybe("atLeast", leg.amount),
            nonce: try leg.maybe("nonce", leg.text),
            ton: try leg.maybe("ton") { name in
                let ton = try leg.fields(name)
                return Activity.TonProof(boc: try ton.text("boc"), body: try ton.text("body"), seqno: try ton.whole("seqno").asLong, until: try ton.whole("until").asLong)
            },
            deadline: try leg.time("deadline"), closes: try leg.maybe("closes", leg.time), hash: try leg.maybe("hash", leg.text), state: try leg.word("state"), isFailed: try leg.maybe("isFailed", leg.flag),
            received: try leg.maybe("received", leg.amount), landed: try leg.maybe("landed", leg.time), found: try leg.maybe("found", leg.amount), isConfirmed: try leg.maybe("isConfirmed", leg.flag),
            told: try leg.maybe("told", leg.text), refunded: try leg.maybe("refunded", leg.amount),
            // No page, whatever the record says: it opens in the browser, so this app makes it itself.
            cameAs: try leg.maybe("cameAs", leg.texts), settledAs: try leg.maybe("settledAs", leg.texts), paidOutAs: try leg.maybe("paidOutAs", leg.texts), receipt: try leg.maybe("receipt", leg.text)
        )
    }
}

private extension Activity.Money {
    init(_ money: BookFields) throws { self.init(symbol: try money.text("symbol"), amount: try money.amount("amount"), asset: try money.maybe("asset", money.text)) }
}

/// An object of a record, read strictly: a field is there and is what it should be, or the whole record is passed over.
private struct BookFields {
    struct NotWhole: Error {}

    private let all: [String: JSON]
    /// The largest whole number JavaScript holds exactly.
    private static let most: UInt128 = 9_007_199_254_740_991

    init(_ json: JSON?) throws {
        guard case .object(let all)? = json else { throw NotWhole() }
        self.all = all
    }

    subscript(_ name: String) -> JSON? { all[name] }

    private func must<T>(_ found: T?) throws -> T {
        guard let found else { throw NotWhole() }
        return found
    }

    /// Nil only for a field that is not there. One that is there has to be whole.
    func maybe<T>(_ name: String, _ read: (String) throws -> T) throws -> T? { all[name] == nil ? nil : try read(name) }

    func fields(_ name: String) throws -> BookFields { try BookFields(all[name]) }
    func text(_ name: String) throws -> String { try must(all[name]?.text) }
    func texts(_ name: String) throws -> [String] { try must(all[name]?.list).map { try must($0.text) } }
    func flag(_ name: String) throws -> Bool { try must(all[name]?.flag) }
    func word<T: RawRepresentable>(_ name: String) throws -> T where T.RawValue == String { try must(T(rawValue: text(name))) }

    /// From 0, written as a number and in digits only.
    func whole(_ name: String) throws -> Int {
        guard case .number(let digits)? = all[name], let found = UInt128(digits: digits), found <= Self.most else { throw NotWhole() }
        return Int(found)
    }

    func time(_ name: String) throws -> Date { Date(timeIntervalSince1970: Double(try whole(name)) / 1000) }

    func amount(_ name: String) throws -> Amount {
        let amount = try fields(name), scale = try amount.whole("scale")
        guard let units = UInt128(digits: try amount.text("units")), scale <= 64 else { throw NotWhole() }
        return Amount(units: units, decimals: scale)
    }
}

private extension Int {
    var asLong: Int64 { Int64(self) }
}
