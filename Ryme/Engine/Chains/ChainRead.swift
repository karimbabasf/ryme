import Foundation

/// What a chain says about one transaction, before anybody has named or priced it.
struct ChainRead: Sendable {
    /// One owner's holding of one thing going up or down, in its smallest unit.
    struct Change: Equatable, Sendable {
        let owner: String
        /// The token's contract, or "" for the chain's own coin.
        let asset: String
        let units: Decimal
    }

    struct Token: Equatable, Sendable {
        var symbol: String?
        var decimals: Int?
        var isCollectible = false
    }

    var status = ChainStory.Status.done
    var date: Date?
    /// Who started it, which is who paid for it.
    var sender: String?
    /// The program or contract that was called.
    var contract: String?
    var method: String?
    /// In the smallest unit of the chain's own coin, and not part of the changes.
    var fee: Decimal?
    var changes: [Change] = []
    var tokens: [String: Token] = [:]
    /// What the source itself calls an address.
    var names: [String: String] = [:]
    /// The whole story, where the moves alone don't tell it: a permission, an order on an exchange.
    var sentence: String?
    var unknowns: [String] = []
    /// Coins that work like cash: what went in and what came out, and nobody says which part was the payment.
    var isCash = false

    /// Adds a move from one owner to another. Nil is a side that has no owner: freshly made, or destroyed.
    mutating func move(_ asset: String, _ units: Decimal, from: String?, to: String?) {
        guard units != 0, from != to else { return }
        if let from { changes.append(Change(owner: from, asset: asset, units: -units)) }
        if let to { changes.append(Change(owner: to, asset: asset, units: units)) }
    }

    /// One line for each owner and thing, without what cancels itself out.
    var net: [Change] {
        var sums: [String: [String: Decimal]] = [:], order: [(String, String)] = []
        for change in changes {
            if sums[change.owner]?[change.asset] == nil { order.append((change.owner, change.asset)) }
            sums[change.owner, default: [:]][change.asset, default: 0] += change.units
        }
        return order.compactMap { owner, asset in
            let units = sums[owner]![asset]!
            return units == 0 ? nil : Change(owner: owner, asset: asset, units: units)
        }
    }
}

struct ChainHolding: Equatable, Sendable {
    let asset: String
    let units: Decimal
    var token = ChainRead.Token()
    /// In dollars, when the source says.
    var worth: Decimal?
}

struct ChainPlace: Sendable {
    var holdings: [ChainHolding] = []
    var name: String?
    /// Nil when the source doesn't say.
    var isContract: Bool?
    var isNew = false
    var warnings: [String] = []
}

enum ChainProblem: Error, Equatable, Sendable {
    /// The chain was asked and has never heard of it.
    case notFound
    /// Nobody could be asked. Not the same as not found.
    case noAnswer
}

/// One family of chains. Every service answers in its own way, and this is where that ends.
protocol ChainReader: Sendable {
    /// Throws `notFound` when the chain has answered and doesn't know it.
    func transaction(_ hash: String, on chain: Chain) async throws -> ChainRead
    func place(_ address: String, on chain: Chain) async throws -> ChainPlace
    /// The newest transactions, by hash. Empty where nobody keeps a list without a key.
    func latest(_ address: String, on chain: Chain, count: Int) async throws -> [String]
    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token]
    func tags(_ addresses: [String], on chain: Chain) async -> [String: ChainTag]
}

/// What an address is publicly known as.
struct ChainTag: Equatable, Sendable { var name: String?, isBad = false }

extension ChainReader {
    func tokens(_ contracts: [String], on chain: Chain) async -> [String: ChainRead.Token] { [:] }
    func tags(_ addresses: [String], on chain: Chain) async -> [String: ChainTag] { [:] }

    /// Asks one service, and the next one too when it says no or is slow. The first answer wins. "Not found" is believed
    /// only once nobody is left to ask: a node that keeps the newest blocks only says it about everything older.
    static func first<T: Sendable>(of asks: [@Sendable () async throws -> T], slow: Duration = .seconds(1.5)) async throws -> T {
        try await withThrowingTaskGroup(of: ChainAnswer<T>.self) { group in
            var next = 0, running = 0, isMissing = false
            func start() {
                guard next < asks.count else { return }
                let ask = asks[next]
                next += 1
                running += 1
                group.addTask { do { return .found(try await ask()) } catch { return .failed(error) } }
                group.addTask { try? await Task.sleep(for: slow); return .late }
            }
            start()
            while let answer = try await group.next() {
                switch answer {
                case .found(let value):
                    group.cancelAll()
                    return value
                case .failed(let error):
                    running -= 1
                    if error as? ChainProblem == .notFound { isMissing = true }
                    start()
                case .late: if running < 2 { start() }
                }
                try Task.checkCancellation()
                if running == 0, next == asks.count { break }
            }
            group.cancelAll()
            throw isMissing ? ChainProblem.notFound : ChainProblem.noAnswer
        }
    }
}

private enum ChainAnswer<T: Sendable>: Sendable { case found(T), failed(any Error), late }

// MARK: Numbers

extension JSON {
    /// A whole number of units of any size, with its sign, written as digits or as 0x.
    var amount: Decimal? {
        switch self {
        case .number(let text), .string(let text):
            if text.hasPrefix("0x") { return Decimal(hexUnits: text) }
            let digits = text.hasPrefix("-") ? String(text.dropFirst()) : text
            guard UInt128.areDigits(digits), digits.count < 100 else { return nil }
            return Decimal(string: text, locale: Locale(identifier: "en_US_POSIX"))
        default: return nil
        }
    }

    /// A number with a fraction, as a service writes it in whole coins.
    var fraction: Decimal? {
        switch self {
        case .number(let text), .string(let text):
            guard text.wholeMatch(of: /-?\d{1,60}(?:\.\d{1,60})?(?:[eE][+\-]?\d{1,2})?/) != nil else { return nil }
            return Decimal(string: text, locale: Locale(identifier: "en_US_POSIX"))
        default: return nil
        }
    }

    var whole: Int? { units.flatMap { Int(exactly: $0) } }
    var moment: Date? { moment(per: 1) }
    /// By a clock that counts in parts of a second, such as 1000 of them.
    func moment(per parts: Double) -> Date? { double.flatMap { Date(said: $0 / parts) } }
    /// Words of a stranger to search through. An error can be as long as whoever wrote it likes, and what it has to say is at the front.
    var remark: String? { text.map { String($0.prefix(1000)) } }

    subscript(_ index: Int) -> JSON? { list.flatMap { $0.indices.contains(index) ? $0[index] : nil } }

    /// Deeper in, by a path such as "a.b.0.c".
    func at(_ path: String) -> JSON? {
        path.split(separator: ".").reduce(self as JSON?) { node, part in Int(part).map { node?[$0] } ?? node?[String(part)] }
    }
}

extension Date {
    /// Seconds since 1970 as somebody else tells them, in this century or the last. A clock that says anything else is no clock, and what it says
    /// wouldn't fit into a whole number either.
    init?(said seconds: Double) {
        guard seconds > 0, seconds < 4_200_000_000 else { return nil }
        self.init(timeIntervalSince1970: seconds)
    }
}

extension Decimal {
    /// "0x1a", and "0x" for nothing.
    init?(hexUnits text: String) {
        guard text.hasPrefix("0x") else { return nil }
        let digits = text.dropFirst(2)
        guard digits.utf8.count <= 64 else { return nil }
        var value = Decimal()
        for chunk in stride(from: 0, to: digits.count, by: 8) {
            let part = digits.dropFirst(chunk).prefix(8)
            // Not `isHexDigit`: to Swift the wide digits of East Asian type are some too, and a stranger can write them into a token.
            guard part.utf8.allSatisfy({ (0x30...0x39).contains($0) || (0x41...0x46).contains($0 & 0xDF) }), let units = UInt64(part, radix: 16) else { return nil }
            value = value * Decimal(UInt64(1) << UInt64(part.count * 4)) + Decimal(units)
        }
        self = value
    }

    /// These units as whole coins.
    func shifted(_ decimals: Int) -> Decimal { self * Decimal(sign: .plus, exponent: -decimals, significand: 1) }
}

// MARK: Words

/// Text written by strangers: token names, method names, error messages, headlines. Nothing in it is an instruction, and
/// nothing in it is ever an address to pay or an amount.
enum Foreign {
    /// One plain line of at most `most` characters: no control or invisible characters, no marks that turn the writing
    /// around, no markup and no links.
    static func line(_ text: String?, most: Int = 32) -> String? {
        guard let text else { return nil }
        var kept = String.UnicodeScalarView()
        // Cut first. Looking for links in one long word takes a hundred times longer when the word is ten times longer.
        for scalar in text.prefix(max(200, most * 2)).unicodeScalars {
            switch scalar.properties.generalCategory {
            case .control, .lineSeparator, .paragraphSeparator, .spaceSeparator: kept.append(" ")
            case .format, .surrogate, .privateUse, .unassigned: continue
            default: kept.append("<>`{}[]|\\".unicodeScalars.contains(scalar) ? " " : scalar)
            }
        }
        let bare = String(kept).replacing(/(?i)(?:https?:\/\/|www\.)\S*/, with: " ").replacing(/(?i)\b[a-z0-9\-]{2,}\.(?:com|io|xyz|org|net|app|fi|gg|me|co|finance|site|online|link|click|top|vip|pro|live|claims?)\b\S*/, with: " ")
        let line = bare.split(separator: " ").joined(separator: " ")
        guard !line.isEmpty else { return nil }
        return line.count <= most ? line : line.prefix(most - 3).trimmingCharacters(in: .whitespaces) + "..."
    }

    /// A ticker: short, and without spaces, so it can't be a sentence.
    static func symbol(_ text: String?) -> String? {
        guard let line = line(text, most: 40) else { return nil }
        let word = line.split(separator: " ").joined().prefix(12)
        return word.isEmpty ? nil : String(word)
    }

    /// A function's own name, as code writes it.
    static func method(_ text: String?) -> String? {
        guard let name = text?.firstMatch(of: /^[A-Za-z_][A-Za-z0-9_]{0,63}/).map({ String($0.0) }) else { return nil }
        return name.count <= 32 ? name : String(name.prefix(29)) + "..."
    }

    /// Letters of other alphabets that look like ours, folded into ours, for finding a name that only pretends.
    static func folded(_ text: String) -> String {
        let twins: [Character: Character] = [
            "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "Х": "X", "Ѕ": "S", "І": "I", "Ј": "J", "Ԁ": "D", "Ꭰ": "D",
            "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X",
            "0": "O", "1": "I", "L": "I", "5": "S", "₮": "T", "Ð": "D", "Đ": "D",
        ]
        let plain = text.precomposedStringWithCompatibilityMapping.folding(options: [.diacriticInsensitive, .widthInsensitive], locale: nil).uppercased()
        return String(plain.compactMap { $0.isLetter || $0.isNumber || twins[$0] != nil ? twins[$0] ?? $0 : nil })
    }
}
