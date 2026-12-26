import Foundation
import Synchronization

extension Decimal {
    var asDouble: Double { NSDecimalNumber(decimal: self).doubleValue }

    func rounded(_ places: Int, _ mode: NSDecimalNumber.RoundingMode) -> Decimal {
        var source = self
        var result = Decimal()
        NSDecimalRound(&result, &source, places, mode)
        return result
    }

    /// $1,204.08, and enough digits to mean something below a dollar: $0.1432, $0.00001234.
    var dollars: String {
        let size = abs(self)
        if size > 0, size < 1 {
            return formatted(.dollars.precision(.significantDigits(2...4)))
        }
        return formatted(.dollars)
    }

    /// Always two decimals, for money you own.
    var dollarsAndCents: String {
        let shown = rounded(2, .down)
        if shown == 0, self > 0 { return String(localized: "Under $0.01") }
        return shown.formatted(.dollars)
    }

    /// The same in the middle of a line: "Fee under $0.01".
    var dollarsInLine: String { self > 0 && rounded(2, .down) == 0 ? String(localized: "under $0.01") : dollarsAndCents }

    /// Rounded down, so the app never shows more of a coin than there is.
    var coins: String {
        let places = switch abs(self) {
        case 1000...: 2
        case 1...: 4
        case 0.001...: 6
        default: 10
        }
        return rounded(places, .down).formatted(.number.precision(.fractionLength(0...places)))
    }

    var signedPercent: String {
        formatted(.percent.precision(.fractionLength(2)).sign(strategy: .always(includingZero: false))).replacing("-", with: "\u{2212}")
    }
}

extension WalletCoin {
    func amount(_ value: Decimal) -> String { "\(value.coins) \(symbol)" }

    /// Eight decimals, the same as the amount field, so "you have" always matches Max.
    func exactAmount(_ value: Decimal) -> String {
        "\(value.rounded(8, .down).formatted(.number.precision(.fractionLength(0...8)))) \(symbol)"
    }
}

/// "1 ETH = 2,490 USDC". Turned around where it would be a number nobody can read, such as 0.0004.
func rate(_ from: WalletCoin, _ pay: Decimal, _ to: WalletCoin, _ get: Decimal) -> String {
    guard pay > 0, get > 0 else { return "0" }
    return get / pay < Decimal(1) / 100 ? "1 \(to.symbol) = \(from.amount(pay / get))" : "1 \(from.symbol) = \(to.amount(get / pay))"
}

/// What a person typed or pasted as an amount. Read in the same way by the Telegram app: RymeTests/Fixtures/amounts.json.
enum AmountText {
    /// Why a text that was put into the field changed nothing.
    enum Unread: Error, Equatable {
        /// "1.234" is a thousand to one half of the world and a little more than one to the other, so the person says which. Both with a point for the decimals.
        case either(small: String, big: String)
        case noAmount

        /// Under the field.
        var note: String { note() }

        func note(separator: String = AmountText.mark) -> String {
            switch self {
            case .either(let small, let big): String(localized: "\(small.replacing(".", with: separator)) or \(big)? Type it in.")
            case .noAmount: String(localized: "That is not an amount")
            }
        }
    }

    /// How the app writes 1.5 right now.
    static var mark: String { Locale.current.decimalSeparator ?? "." }
    /// How the phone itself does, whatever language the app speaks.
    static var phoneMark: String { UserDefaults.standard.string(forKey: "AppleLocale").flatMap { Locale(identifier: $0).decimalSeparator } ?? mark }
    /// As many digits as a Decimal keeps exactly. The digits on the screen are what is paid.
    private static let longest = 38

    /// What the field holds after an edit: digits, the phone's own decimal mark, and no more decimals than the coin has. `raw` is all of the field as the person sees it.
    /// A mark that is typed is the point, whichever of the two the keyboard has. Something pasted is read as the number it is, whichever country wrote it. Anything else changes
    /// nothing: taking letters or marks out of it is how 1.5 becomes 15.
    static func type(_ raw: String, before: String, decimals: Int, unit: String, separator: String = mark, phone: String = phoneMark) -> (text: String, unread: Unread?) {
        let text = plain(raw), isKey = text.count <= 1 || isOneOff(text, plain(before)), mark: Character = separator == "," ? "," : "."
        // Its own way of writing comes first, or taking the last digit out of 1,2345 would leave a thousand.
        let isOwn = text.wholeMatch(of: mark == "," ? /[0-9]*,?[0-9]*/ : /[0-9]*\.?[0-9]*/) != nil
        let isTyped = isKey && text.wholeMatch(of: /[0-9]*[.,]?[0-9]*/) != nil && !isEither(text, mark, phone)
        let number: String
        switch isOwn || isTyped ? .success(text.replacing(",", with: ".")) : read(text, unit: unit, mark: mark, phone: phone) {
        case .success(let read): number = read
        // One letter on a keyboard that has some is a slip, and nobody has to be told.
        case .failure(let why): return (before, isKey && why == .noAmount ? nil : why)
        }
        let parts = number.split(separator: ".", omittingEmptySubsequences: false)
        let whole = String((parts.first ?? "").drop { $0 == "0" }), hasZero = parts.first?.contains("0") == true
        let start = whole.isEmpty && hasZero ? "0" : whole
        guard parts.count > 1, decimals > 0 else { return (String(start.prefix(longest)), nil) }
        return (String(((start.isEmpty ? "0" : start) + separator + parts[1].prefix(decimals)).prefix(longest)), nil)
    }

    /// Whether one of them is the other with one letter more. That is what a key does, and hardly ever a paste.
    private static func isOneOff(_ a: String, _ b: String) -> Bool {
        let (long, short) = a.count > b.count ? (a, b) : (b, a)
        guard long.count == short.count + 1 else { return false }
        let same = long.commonPrefix(with: short, options: .literal).count
        return long.dropFirst(same + 1) == short.dropFirst(same)
    }

    /// A lone "1.234" where the app writes 1,5 could be either. So could a lone "1,234" where it writes 1.5 on a phone that does not: read as a thousand it would be the bigger
    /// one, and nobody may send a thousand times what was meant.
    private static func isEither(_ text: String, _ mark: Character, _ phone: String) -> Bool {
        mark == "," ? text.wholeMatch(of: /[1-9][0-9]{0,2}\.[0-9]{3}/) != nil : phone == "," && text.wholeMatch(of: /[1-9][0-9]{0,2},[0-9]{3}/) != nil
    }

    /// "1,234.56", "1.234,56", "1 234,56", India's "12,34,567.8" and "1,5" as they were meant, with a point for the decimals. A lone "1,234" is what the language of now makes of it.
    /// `[0-9]` and not `\d`, which would take a half sign too.
    private static func read(_ text: String, unit: String, mark: Character, phone: String) -> Result<String, Unread> {
        var body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        func drop(_ name: String) {
            guard let found = body.range(of: name, options: [.caseInsensitive, .anchored]) ?? body.range(of: name, options: [.caseInsensitive, .anchored, .backwards]) else { return }
            body = body.replacingCharacters(in: found, with: "").trimmingCharacters(in: .whitespaces)
        }
        // The coin's own name may stand beside it. Dollars are an amount only of a coin that is one.
        drop(unit)
        if unit.hasPrefix("USD") { drop("$") }
        if mark == ",", body.wholeMatch(of: /[0-9]+,[0-9]+/) != nil { return .success(body.replacing(",", with: ".")) }
        if isEither(body, mark, phone) { return .failure(.either(small: body.replacing(",", with: "."), big: body.replacing(/[.,]/, with: ""))) }
        if let found = body.wholeMatch(of: /[1-9][0-9]{0,2}([\p{Zs}\t.,'\u{2019}])[0-9]{3}(?:\1[0-9]{3})*(?:([.,])[0-9]+)?/) {
            let between = found.1, point = found.2
            if between == point { return .failure(.noAmount) }
            if between != "." || point != nil || body.count(where: { $0 == "." }) > 1 { return .success(join(body, between, point)) }
        }
        // India's thousands: 12,34,567.8
        if body.wholeMatch(of: /[1-9][0-9]?(?:,[0-9]{2})+,[0-9]{3}(?:\.[0-9]+)?/) != nil { return .success(join(body, ",", ".")) }
        return body.wholeMatch(of: /[0-9]+[.,]?[0-9]*|[.,][0-9]+/) != nil ? .success(body.replacing(",", with: ".")) : .failure(.noAmount)
    }

    private static func join(_ body: String, _ between: Substring, _ point: Substring?) -> String {
        let digits = body.replacing(between, with: "")
        return point.map { digits.replacing($0, with: ".") } ?? digits
    }

    /// Every script's digits and marks as the ones on this keyboard, without the invisible signs that come along with a copy.
    private static func plain(_ text: String) -> String {
        var result = String.UnicodeScalarView()
        for scalar in text.unicodeScalars where scalar.properties.generalCategory != .format {
            switch scalar {
            case "\u{066B}", "\u{FF0E}": result.append(".")
            case "\u{066C}", "\u{FF0C}": result.append(",")
            case _ where scalar.properties.numericType == .decimal: result.append(contentsOf: String(Int(scalar.properties.numericValue ?? 0)).unicodeScalars)
            default: result.append(scalar)
            }
        }
        return String(result)
    }

    static func value(_ text: String, separator: String = mark) -> Decimal {
        Decimal(string: text.replacing(separator, with: "."), locale: Locale(identifier: "en_US_POSIX")) ?? 0
    }

    /// The exact amount as typeable text, without grouping, in the digits the field takes.
    static func text(_ value: Decimal, places: Int = 8, separator: String = mark) -> String {
        guard value > 0 else { return "" }
        let style = Decimal.FormatStyle(locale: Locale(identifier: "en_US_POSIX")).grouping(.never).precision(.fractionLength(0...places))
        return value.rounded(places, .down).formatted(style).replacing(".", with: separator)
    }
}

/// Dollars in the phone's own digits and its own place for the sign, but always a plain "$". Outside the US a phone writes
/// "US$" or "$US", which crowds a row and says nothing here: every amount in Ryme is in dollars.
struct DollarStyle: FormatStyle {
    var base = Decimal.FormatStyle.Currency(code: "USD")

    func format(_ value: Decimal) -> String {
        let symbol = Self.symbol(base.locale)
        let text = base.format(value)
        return symbol == "$" ? text : text.replacing(symbol, with: "$")
    }

    func precision(_ precision: NumberFormatStyleConfiguration.Precision) -> Self { Self(base: base.precision(precision)) }
    func notation(_ notation: CurrencyFormatStyleConfiguration.Notation) -> Self { Self(base: base.notation(notation)) }
    func locale(_ locale: Locale) -> Self { Self(base: base.locale(locale)) }

    private static let symbols = Mutex<[String: String]>([:])

    /// What this locale writes for the US dollar, looked up once per locale: rows format money on every frame of a roll.
    static func symbol(_ locale: Locale) -> String {
        symbols.withLock { known in
            if let symbol = known[locale.identifier] { return symbol }
            let formatter = NumberFormatter()
            formatter.locale = locale
            formatter.numberStyle = .currency
            formatter.currencyCode = "USD"
            known[locale.identifier] = formatter.currencySymbol
            return formatter.currencySymbol
        }
    }
}

extension FormatStyle where Self == DollarStyle {
    static var dollars: DollarStyle { DollarStyle() }
}
