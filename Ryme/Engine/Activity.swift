import CryptoKit
import Foundation
import Synchronization

/// One thing that moved money, or that may have. Written down before anything is sent.
struct Activity: Identifiable, Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable {
        case swap, send
        /// A one-time address, from the moment it is shown.
        case deposit
        /// Plain NEAR brought in from the wallet's own address.
        case nearDeposit
    }

    enum State: String, Codable, Sendable {
        /// A deposit address nothing has arrived at yet.
        case waiting
        /// Less than the least arrived at a deposit address. What is missing can still be sent there before the deadline.
        /// After it, what came goes to the balance.
        case short
        /// Signed, and nobody has said yet whether it ran. Never shown as failed.
        case checking
        case moving
        case done
        /// Back where it came from.
        case returned
        /// It left the balance and has neither arrived nor come back. 1Click owes an answer.
        case held
        /// Proven: the transfer never ran and no longer can.
        case neverLeft
        /// A deposit address that closed with nothing sent to it.
        case expired

        var isOpen: Bool { [.waiting, .short, .checking, .moving, .held].contains(self) }
        /// The money is in the balance it was meant to leave.
        var isBack: Bool { self == .returned || self == .neverLeft }
        /// Nil for a deposit address nobody has paid.
        var news: News? {
            switch self {
            case .waiting, .expired: nil
            case .checking, .moving: .underWay
            case .short: .short
            case .held: .held
            case .done, .returned, .neverLeft: .over
            }
        }
    }

    /// What there is to say about a move.
    enum News: String, Codable, Sendable { case underWay, short, held, over }

    struct Money: Codable, Equatable, Sendable {
        let symbol: String
        var amount: Amount
        /// The asset's id, for something held that is not one of the app's coins: it can share a symbol with one that is.
        var asset: String?

        /// The balance row it belongs to.
        var row: String { asset ?? symbol }
    }

    /// One asset's share of the move. A coin held as several assets moves in several legs under one Face ID.
    struct Leg: Codable, Equatable, Sendable {
        let address: String
        var memo: String?
        let out: Amount
        /// What it should bring, in the units of the asset that arrives. They can differ from the coin's.
        var into: Amount?
        /// The least 1Click signed for.
        var atLeast: Amount?
        /// Present once something was signed: what proves whether the transfer ran.
        var nonce: String?
        /// Only on a move of the Telegram app, which pays GRAM from the wallet's own address on TON.
        var ton: TonProof?
        /// After this the signature, or the deposit address, is no good.
        var deadline: Date
        /// 1Click's own end date for the address, later than ours.
        var closes: Date?
        /// The intent's, or the NEAR transaction's. Known from the moment it is signed.
        var hash: String?
        var state: State
        /// Held, and the last word of 1Click about it is FAILED.
        var isFailed: Bool?
        /// What arrived, in the coin it arrived as.
        var received: Amount?
        /// When money first came to a deposit address, which can be a day after the address was shown.
        var landed: Date?
        /// What 1Click saw come in, before it is in the balance.
        var found: Amount?
        /// The network is sure of it and 1Click is at work. Before that it has only been seen.
        var isConfirmed: Bool?
        /// The payment 1Click was told about.
        var told: String?
        /// What came back of a returned leg. A refund can cost a fee.
        var refunded: Amount?
        /// A public page about it: the payment on the receiver's chain once there is one.
        var link: URL?
        /// The payments in, the transactions on NEAR and the payments out, by their hashes. Each can be more than one.
        var cameAs: [String]?
        var settledAs: [String]?
        var paidOutAs: [String]?
        /// 1Click's signed quote, for a dispute.
        var receipt: String?
    }

    /// The one message the Telegram app signed for TON. `until` is in seconds.
    struct TonProof: Codable, Equatable, Sendable {
        let boc: String
        let body: String
        let seqno: Int64
        let until: Int64
    }

    /// The signed bytes of a NEAR transaction, kept so the same ones can go again. They are never signed twice.
    struct Transaction: Codable, Equatable, Sendable {
        let hash: String
        let bytes: Data
        let nonce: UInt64
        /// The last block that could still take it.
        let lastBlock: UInt64

        /// NEAR writes the transaction, a byte for the kind of key, and the 64 bytes that key made of the transaction's hash. An account here is its own public key.
        func isSigned(by account: String) -> Bool {
            guard bytes.count > 65, let key = Data(hex: account).flatMap({ try? Curve25519.Signing.PublicKey(rawRepresentation: $0) }) else { return false }
            return key.isValidSignature(Data(bytes.suffix(64)), for: Data(SHA256.hash(data: bytes.dropLast(65))))
        }
    }

    let id: UUID
    let account: String
    let kind: Kind
    let date: Date
    /// What left, or for a deposit the least to send.
    var out: Money
    /// What was expected to arrive, then what did.
    var into: Money
    /// The least that may arrive. The signed quote holds 1Click to it.
    var atLeast: Amount?
    var network: Network?
    var recipient: String?
    /// What went with GRAM, from the Telegram app.
    var comment: String?
    var legs: [Leg]
    var transaction: Transaction?
    /// True from the signature until 1Click answers, or until somebody has seen how it went.
    var isUntold: Bool?
    /// Its owner was told once, in the Telegram app, that it may have gone.
    var isWarned: Bool?
    /// The last news of it that its owner has had, or put away, in the Telegram app.
    var seen: News?
    /// The card in a chat it was approved on. The chat may never have heard of the yes: the app can be ended right after the signature.
    var card: UUID?
    /// The older cards it took the place of. They stand for the same wish, so none of them pays after this.
    var instead: [UUID]?
    /// One more with every change on the device that made it. The book of moves goes by it: an older word never comes back over a newer one.
    var rev: Int?
    /// Made on another device of this wallet and brought here by the book. Only the device that made it ever writes it there.
    var elsewhere: Bool?
    /// The `rev` of it that the book has, as far as this device knows.
    var inBook: Int?

    /// The least finished leg speaks for all of them.
    var state: State {
        let order: [State] = [.held, .short, .checking, .moving, .waiting, .returned, .neverLeft, .expired, .done]
        return order.first { state in legs.contains { $0.state == state } } ?? .checking
    }

    /// Whether there is still something to find out.
    func isOpen(at now: Date) -> Bool { legs.contains { $0.isOpen(at: now) } }

    /// The one-time addresses the swap service knows it by. Its support asks for these. Some share an address and differ in the memo.
    var references: [String] { kind == .nearDeposit ? [] : legs.filter { !$0.isOwnPayment }.compactMap(\.reference) }
}

extension Activity.Leg {
    /// GRAM the Telegram app sent from the wallet's own address. 1Click has no part in it, the address is the receiver's, and this app can't ask what became of it: the
    /// book says it.
    var isOwnPayment: Bool { ton != nil && receipt == nil }

    /// It goes into the mail to support, and a move from another device can say anything here. The points server holds both to the same forms, letter by letter: one can carry thousands that nobody sees.
    fileprivate var reference: String? {
        guard Self.isAddress(address) else { return nil }
        guard let memo, Self.isMemo(memo) else { return address }
        return "\(address) (memo \(memo))"
    }

    var isReadable: Bool { Self.isAddress(address) && memo.map(Self.isMemo) ?? true }
    private static func isAddress(_ text: String) -> Bool { text.wholeMatch(of: /[A-Za-z0-9:_\-.=+]{8,200}/.matchingSemantics(.unicodeScalar)) != nil }
    private static func isMemo(_ text: String) -> Bool { text.wholeMatch(of: /[\x21-\x7e]{1,64}/.matchingSemantics(.unicodeScalar)) != nil }

    /// Keeps the hashes 1Click names. One it named before stays when it names none.
    mutating func keepHashes(_ status: SwapStatus) {
        if !status.origins.isEmpty { cameAs = status.origins }
        if !status.settlements.isEmpty { settledAs = status.settlements }
        if !status.payouts.isEmpty { paidOutAs = status.payouts }
    }
}

/// Every move on this phone, and those the wallet's other devices wrote into its book of moves (`BookSync`), in one file.
actor ActivityStore {
    /// The file. The cursors lie beside the moves, so that whoever loses the moves reads the whole book again.
    private struct Kept: Codable, Equatable {
        /// Newest first.
        var moves: [Activity] = []
        /// How far each wallet has read its book of moves on the server.
        var cursors: [String: Int] = [:]
    }

    private let file: URL
    private var loaded: Kept?
    /// Hears of every move that was written down here (`true`) or changed, so that the book of moves hears of it too. Whatever it does with that, the move goes on.
    nonisolated let heard = Mutex<(@Sendable (_ isNew: Bool) -> Void)?>(nil)

    static var defaultFile: URL { URL.applicationSupportDirectory.appending(path: "activity.json") }

    init(file: URL = defaultFile) { self.file = file }

    /// Newest first.
    func all(_ account: String) throws -> [Activity] { try load().moves.filter { $0.account == account } }

    /// Throws when it could not be written, and then nothing may be sent or shown. And when its wish is paid already: two cards of one wish can both be waiting for their price, so this is asked in the same
    /// step that writes it down, and whoever comes second is not sent. `isStillFine` sees what is on record right now, in the same step, and throws to stop it.
    func add(_ activity: Activity, isStillFine: @Sendable ([Activity]) throws -> Void = { _ in }) throws {
        var kept = try load()
        let mine = kept.moves.filter { $0.account == activity.account }
        if let card = activity.card, Self.isPaid(card, activity.instead ?? [], in: mine) { throw SpendProblem.alreadySent }
        try isStillFine(mine)
        kept.moves.insert(activity, at: 0)
        try write(kept)
        tell(isNew: true)
    }

    /// Whether a card, or one that stands for the same wish, has sent money that hasn't come back.
    static func isPaid(_ card: UUID, _ instead: [UUID], in moves: [Activity]) -> Bool {
        let wish = [card] + instead
        return moves.contains { move in !move.state.isBack && (move.card.map(wish.contains) == true || move.instead?.contains(card) == true) }
    }

    /// Changes one entry as it is now, so an answer that was slow to come cannot undo what was learned since it was asked.
    func change(_ id: UUID, _ change: @Sendable (inout Activity) -> Void) throws -> Activity? {
        var kept = try load()
        guard let index = kept.moves.firstIndex(where: { $0.id == id }) else { return nil }
        let before = kept.moves[index]
        change(&kept.moves[index])
        guard kept.moves[index] != before else { return before }
        // A move of another device is that device's to write into the book. What is learned of it here stays here.
        let isOwn = before.elsewhere != true
        if isOwn { kept.moves[index].rev = (before.rev ?? 0) + 1 }
        try write(kept)
        if isOwn { tell(isNew: false) }
        return kept.moves[index]
    }

    private func tell(isNew: Bool) { heard.withLock { $0 }?(isNew) }

    // MARK: The book of moves

    /// How far this wallet has read its book. From the start when nothing was read, or when what was read is lost.
    func cursor(_ account: String) throws -> Int { try load().cursors[account] ?? 0 }

    /// What the wallet's other devices wrote into its book, put together with what is here, and how far that was: both in one step. True when a move came in or changed.
    func takeIn(_ theirs: [Activity], upTo cursor: Int, for account: String) throws -> Bool {
        let before = try load()
        var kept = before, hasNews = false
        kept.cursors[account] = cursor
        for move in theirs {
            let index = kept.moves.firstIndex { $0.id == move.id }
            guard let merged = Activity.merged(index.map { kept.moves[$0] }, with: move) else { continue }
            hasNews = true
            if let index { kept.moves[index] = merged } else {
                // Newest first, as everything here is, and nothing that was here moves.
                kept.moves.insert(merged, at: kept.moves.firstIndex { $0.date < merged.date } ?? kept.moves.endIndex)
            }
        }
        if hasNews { kept.moves = Self.trimmed(kept.moves, account) }
        if kept != before { try write(kept) }
        return hasNews
    }

    /// The wallet's newest 300, and every one that is not over, however old. One that was made here is never dropped for one that came in: it may be nowhere else.
    private static func trimmed(_ moves: [Activity], _ account: String) -> [Activity] {
        var count = 0
        return moves.filter { move in
            guard move.account == account else { return true }
            count += 1
            return count <= 300 || move.elsewhere != true || move.legs.contains(where: \.state.isOpen)
        }
    }

    /// These are in the book now, each with the `rev` it was sent with. One that changed meanwhile goes with the next write.
    func sent(_ revs: [UUID: Int]) throws {
        let before = try load()
        var kept = before
        for index in kept.moves.indices {
            if let rev = revs[kept.moves[index].id], kept.moves[index].rev ?? 0 == rev { kept.moves[index].inBook = rev }
        }
        if kept != before { try write(kept) }
    }

    // MARK: The file

    private func write(_ kept: Kept) throws {
        try JSONEncoder().encode(kept).savePrivately(to: file)
        loaded = kept
    }

    private func load() throws -> Kept {
        if let loaded { return loaded }
        let data: Data
        do { data = try Data(contentsOf: file) } catch CocoaError.fileReadNoSuchFile { return Kept() }
        // Before there was a book the file was a list of the moves and nothing else.
        if let kept = (try? JSONDecoder().decode(Kept.self, from: data)) ?? (try? JSONDecoder().decode([Activity].self, from: data)).map({ Kept(moves: $0) }) {
            loaded = kept
            return kept
        }
        // A damaged file is set aside, never written over: it may name addresses that still take money.
        try FileManager.default.moveItem(at: file, to: file.appendingPathExtension("damaged-\(Int(Date().timeIntervalSince1970))"))
        return Kept()
    }
}

extension Data {
    /// In one step, unreadable while the phone is locked, and in no backup: what is kept this way says what somebody has and whom they pay, and all of it can be had again.
    func savePrivately(to file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try write(to: file, options: [.atomic, .completeFileProtection])
        // Each write makes a new file, which knows nothing of what was said about the last one.
        var values = URLResourceValues(), place = file
        values.isExcludedFromBackup = true
        try? place.setResourceValues(values)
    }
}
