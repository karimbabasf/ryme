import Foundation
import Testing
@testable import Ryme

/// The one list both apps read from, in every language the app has. The Telegram app holds itself to it in telegram/test/format.test.ts.
struct SharedAmountTests {
    private struct List: Decodable {
        struct Pasted: Decodable { let text: String, unit: String?, point: String, comma: String }
        struct Typed: Decodable { let text: String, means: String }

        let pasted: [Pasted], typed: [Typed]
    }

    private let list: List

    init() throws { list = try JSONDecoder().decode(List.self, from: fixture("amounts")) }

    /// Every language, and phones whose region writes numbers in another way than their language does.
    private static let places = AppLanguage.codes + ["es_MX", "de_CH", "fr_CH", "en_DE", "en_IN"]
    private func mark(_ place: String) -> String { Locale(identifier: place).decimalSeparator ?? "." }

    @Test(arguments: places) func isReadAsItWasMeantWhenItIsPasted(place: String) {
        let mark = mark(place)
        for one in list.pasted {
            let meant = mark == "," ? one.comma : one.point, isRead = meant != "either" && meant != "none"
            for before in ["", "7", "98765432.1"].map({ $0.replacing(".", with: mark) }) {
                // A phone in the same language: what a lone "1,234" is on another one has a test of its own.
                let (shown, unread) = AmountText.type(one.text, before: before, decimals: 18, unit: one.unit ?? "ETH", separator: mark, phone: mark)
                #expect(shown == (isRead ? meant.replacing(".", with: mark) : before), "\(one.text) over \(before)")
                // One letter beside what stood there is a slip of the finger and not a paste.
                guard one.text.trimmingCharacters(in: .whitespacesAndNewlines).count > 2 else { continue }
                let why = switch unread {
                case nil: "read"
                case .either: "either"
                case .noAmount: "none"
                }
                #expect(why == (isRead ? "read" : meant), "\(one.text) over \(before)")
            }
        }
    }

    @Test(arguments: places) func isWhatWasTypedKeyByKey(place: String) {
        let mark = mark(place)
        for one in list.typed {
            let shown = one.text.reduce("") { Self.key($1, $0, mark) }
            #expect(shown == one.means.replacing(".", with: mark), "\(one.text)")
        }
    }

    /// One key more.
    private static func key(_ key: Character, _ before: String, _ mark: String) -> String {
        AmountText.type(before + String(key), before: before, decimals: 18, unit: "ETH", separator: mark, phone: mark).text
    }

    @Test(arguments: places) func isWorthExactlyTheDigitsOnTheScreenOnTheWayInAndBack(place: String) throws {
        let mark = mark(place)
        for turn in 0..<300 {
            let decimals = turn % 19, exact = Amount(units: UInt128.random(in: 0..<10_000_000_000_000_000_000), decimals: decimals)
            var shown = ""
            for next in exact.text.replacing(".", with: mark) { shown = Self.key(next, shown, mark) }
            try #require(shown == exact.text.replacing(".", with: mark))
            #expect(Amount(AmountText.value(shown, separator: mark), decimals: decimals)?.units == exact.units)
            while shown.count > 1 {
                let shorter = String(shown.dropLast())
                shown = AmountText.type(shorter, before: shown, decimals: 18, unit: "ETH", separator: mark, phone: mark).text
                try #require(shown == shorter)
            }
        }
    }

    /// Whoever leans on a key gets no number that the phone would round.
    @Test(arguments: ["9", "0.9"]) func neverHoldsMoreDigitsThanItPays(keys: String) {
        var shown = keys
        for _ in 0..<60 { shown = AmountText.type(shown + "9", before: shown, decimals: 77, unit: "ETH", separator: ".", phone: ".").text }
        #expect(shown.count == 38)
        #expect("\(AmountText.value(shown, separator: "."))" == shown)
    }

    @Test func aLoneMarkBeforeThreeDigitsIsAskedAboutWhereTheAppAndThePhoneWriteInTwoWays() {
        func pasted(_ text: String, _ mark: String, _ phone: String) -> (text: String, unread: AmountText.Unread?) {
            AmountText.type(text, before: "", decimals: 18, unit: "ETH", separator: mark, phone: phone)
        }
        let either = AmountText.Unread.either(small: "1.234", big: "1234")
        #expect(pasted("1,234", ".", ",") == ("", either))
        #expect(pasted("1,234", ".", ".") == ("1234", nil))
        #expect(pasted("1,234.5", ".", ",") == ("1234.5", nil))
        #expect(pasted("1.234", ",", ",") == ("", either))
        #expect(either.note(separator: ",") == "1,234 or 1234? Type it in.")
        #expect(AmountText.Unread.noAmount.note == "That is not an amount")
        // Never the bigger number where it could be the smaller one: only a comma, and only where both write 1.5.
        for mark in [".", ","] {
            for phone in [".", ","] {
                for text in ["1,234", "1.234", "12,500", "12.500"] {
                    let read = pasted(text, mark, phone).text
                    #expect((!read.isEmpty && read.allSatisfy(\.isNumber)) == (text.contains(",") && mark == "." && phone == "."), "\(text) \(mark) \(phone)")
                }
            }
        }
    }
}

/// What only this app has to say about it.
struct AmountTextTests {
    /// What the field says after an edit.
    private func field(_ text: String, before: String = "", unit: String = "ETH", decimals: Int = 18, mark: String = ".") -> String {
        AmountText.type(text, before: before, decimals: decimals, unit: unit, separator: mark, phone: mark).text
    }

    /// One key at a time, the way a person types.
    private func typed(_ keys: String, decimals: Int = 18, mark: String = ".") -> String {
        keys.reduce("") { field($0 + String($1), before: $0, decimals: decimals, mark: mark) }
    }

    @Test func noMoreDecimalsThanTheCoin() {
        #expect(typed("1.23456789", decimals: 6) == "1.234567")
        #expect(typed("12.5", decimals: 0) == "125")
        #expect(field("0.123456789", decimals: 8) == "0.12345678")
        #expect(field("1.9", decimals: 0) == "1")
    }

    @Test func aDigitCanBeTakenAway() {
        #expect(field("1", before: "1.5") == "1")
        #expect(field("", before: "1.5") == "")
        #expect(field(",", before: "1234.5") == "0.")
        #expect(field(".5", before: "1.5") == "0.5")
        // "1,2345" less its last digit is 1.234, never a thousand two hundred.
        #expect(field("1,234", before: "1,2345", mark: ",") == "1,234")
        #expect(field("1.234", before: "1.2345") == "1.234")
    }

    /// A second mark in front of the first would move the point.
    @Test func aSecondMarkChangesNothing() {
        #expect(field("1.2.5", before: "12.5") == "12.5")
        #expect(field("1,2,5", before: "12,5", mark: ",") == "12,5")
    }

    /// A line of a table is not a number with a group in it.
    @Test func aLineBreakIsNoGroup() {
        for mark in [".", ","] {
            #expect(field("1\n234", mark: mark) == "")
            #expect(field("250\n", mark: mark) == "250")
        }
    }

    /// A phone set to Arabic digits, key by key.
    @Test func anotherScriptsMarkIsTheMark() {
        #expect(typed("\u{0661}\u{066B}\u{0665}", mark: "\u{066B}") == "1\u{066B}5")
        #expect(AmountText.value("1\u{066B}5", separator: "\u{066B}") == Decimal(string: "1.5"))
    }

    /// What Max or 25% puts in the field has to come through it unchanged, with any digits and any mark.
    @Test(arguments: ["en_US", "de_DE", "fr_FR", "de_CH", "ar_EG", "fa_IR", "hi_IN@numbers=deva"])
    func theFieldsOwnTextStays(id: String) {
        let locale = Locale(identifier: id), mark = locale.decimalSeparator ?? "."
        for amount in ["1.25", "1234.5", "1234", "1.234", "0.00001234"].map({ Decimal(string: $0)! }) {
            let text = AmountText.text(amount, separator: mark)
            #expect(field(text, mark: mark) == text)
            #expect(AmountText.value(text, separator: mark) == amount)
        }
    }

    @Test @MainActor func aPasteGoesThroughTheFieldsModel() {
        let entry = AmountEntry(decimals: 6, unit: "USDC"), isComma = Locale.current.decimalSeparator == ","
        entry.type("0,5")
        #expect(entry.amount == Decimal(string: "0.5"))
        entry.type("0.05")
        #expect(entry.amount == Decimal(string: "0.05"))
        entry.type("0.05 BTC")
        #expect(entry.amount == Decimal(string: "0.05"))
        #expect(entry.text == (isComma ? "0,05" : "0.05"))
        #expect(entry.unread == .noAmount)
        // The field puts itself right and says so. That is no new word from anybody.
        entry.type(entry.text)
        #expect(entry.unread == .noAmount)
        entry.type("$1,204.50 USDC")
        #expect(entry.amount == Decimal(string: "1204.5"))
        #expect(entry.unread == nil)
        entry.type("hello")
        entry.take(percent: 50, of: 3)
        #expect(entry.unread == nil && entry.amount == Decimal(string: "1.5"))
    }
}
