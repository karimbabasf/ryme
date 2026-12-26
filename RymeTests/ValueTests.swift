import Foundation
import Testing
@testable import Ryme

struct JSONTests {
    private func read(_ text: String) throws -> JSON { try JSON(Data(text.utf8)) }

    @Test func numbersKeepTheirTextAndKeysAreSorted() throws {
        let json = try read(#"{"b":1.50,"a":[1e3,-0.0,12345678901234567890123],"_":true,"Z":null}"#)
        #expect(json.stableText == #"{"Z":null,"_":true,"a":[1e3,-0.0,12345678901234567890123],"b":1.50}"#)
        #expect(json["a"]?.list?[2].units == 12_345_678_901_234_567_890_123)
    }

    /// What JavaScript's JSON.stringify writes for these, which is what 1Click signs.
    @Test func stringsAreEscapedTheWayJavaScriptDoes() throws {
        let json = try read(#""\u0001\u001f\b\t\n\f\r\"\\\/é\ud83d\ude00\u2028""#)
        #expect(json.text == "\u{1}\u{1F}\u{8}\t\n\u{C}\r\"\\/é😀\u{2028}")
        #expect(json.stableText == "\"\\u0001\\u001f\\b\\t\\n\\f\\r\\\"\\\\/é😀\u{2028}\"")
    }

    @Test(arguments: [
        "", "{", "[1,]", "{\"a\":1,}", "01", "1.", "+1", "nul", "\"\t\"", "{\"a\":1 \"b\":2}", "1 2", "\"\\x\"", "\"\\ud800\"", "\"\\ud83dx\"", "NaN",
        "{\"a\":1,\"a\":2}", "{\"a\":{\"b\":1,\"\\u0062\":2}}",
    ]) func brokenOrTwoFacedTextIsRefused(text: String) {
        #expect(throws: JSON.Malformed.self) { try read(text) }
    }

    @Test func deepNestingIsRefusedInsteadOfCrashing() {
        #expect(throws: JSON.Malformed.self) { try read(String(repeating: "[", count: 100_000)) }
    }

    @Test func unitsAreWholeNumbersOrNothing() throws {
        for bad in ["-1", "1.0", "1e3", "\"0x10\"", "\" 1\"", "\"\"", "null", "\"１\"", "\"340282366920938463463374607431768211456\""] {
            #expect(try read(bad).units == nil, "\(bad)")
        }
        #expect(try read("\"340282366920938463463374607431768211455\"").units == .max)
    }
}

struct AmountTests {
    @Test(arguments: [
        ("1.25", 6, 1_250_000), ("0", 6, 0), (".5", 6, 500_000), ("5.", 6, 5_000_000), ("007", 2, 700),
        ("0.0000019", 6, 1), ("1.999999999", 6, 1_999_999), ("3", 0, 3), ("3.9", 0, 3),
    ] as [(String, Int, UInt128)]) func typedTextBecomesUnitsAndIsCutNeverRoundedUp(text: String, decimals: Int, units: UInt128) {
        #expect(Amount(text, decimals: decimals)?.units == units)
    }

    @Test(arguments: ["", ".", "-1", "+1", "1,5", "1.2.3", "1e6", " 1", "1 ", "0x1", "NaN", "١", "999999999999999999999999999999999999999999"])
    func anythingElseIsNotAnAmount(text: String) {
        #expect(Amount(text, decimals: 18) == nil)
    }

    /// The balance that lost 67,589,776 yocto to a Double in another wallet.
    @Test func aWholeNearBalanceSurvivesTheRoundTrip() {
        let units: UInt128 = 894_697_028_778_374_732_410_224
        let amount = Amount(units: units, decimals: 24)
        #expect(amount.text == "0.894697028778374732410224")
        #expect(Amount(amount.text, decimals: 24) == amount)
    }

    @Test(arguments: [(1_500_000, 6, "1.5"), (0, 6, "0"), (1, 6, "0.000001"), (1_000_000, 6, "1"), (42, 0, "42"), (100, 2, "1")] as [(UInt128, Int, String)])
    func textIsShortAndExact(units: UInt128, decimals: Int, text: String) {
        #expect(Amount(units: units, decimals: decimals).text == text)
    }

    @Test func rescalingCutsDownAndRefusesToOverflow() {
        #expect(Amount(units: 1_999_999, decimals: 6).rescaled(to: 2)?.units == 199)
        #expect(Amount(units: 5, decimals: 6).rescaled(to: 18)?.units == 5_000_000_000_000)
        #expect(Amount(units: .max, decimals: 6).rescaled(to: 18) == nil)
    }

    @Test func partsDoNotOverflow() {
        let most = UInt128.max
        #expect(most.part(most - 1, of: most) == most - 1 as UInt128)
        #expect(UInt128(100).part(9950, of: 10_000) == 99 as UInt128)
    }

    @Test func datesMatchJavaScriptToTheMillisecond() throws {
        for _ in 0..<2000 {
            let milliseconds = Int64.random(in: 1_700_000_000_000...1_900_000_000_000)
            let text = Date(timeIntervalSince1970: Double(milliseconds) / 1000).iso
            #expect(text.hasSuffix(String(format: ".%03dZ", milliseconds % 1000)))
            #expect(try #require(Date(iso: text)).milliseconds == milliseconds)
        }
        #expect(Date(timeIntervalSince1970: 1_797_665_415.017).iso == "2026-12-19T07:30:15.017Z")
    }
}
