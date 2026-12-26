import Foundation
import Testing
@testable import Ryme

/// The app's own bundle carries every language, and a translation comes back whole: a percent sign in a line with nothing
/// to fill in stays a percent sign, and a number picks the language's plural.
struct LocalizationTests {
    private static let languages = ["ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"]

    private static func text(_ resource: LocalizedStringResource, _ language: String) -> String {
        var resource = resource
        resource.locale = Locale(identifier: language)
        return String(localized: resource)
    }

    @Test func everyLanguageIsInTheApp() {
        let found = Set(Bundle.main.localizations)
        for language in Self.languages { #expect(found.contains(language), "\(language) is missing") }
    }

    /// Or an app that iOS started in German stays German when somebody picks English. tools/english_strings.py writes the list.
    @Test func englishHasItsWordsToo() throws {
        func words(_ language: String) throws -> [String: String] {
            let path = try #require(Bundle.main.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: language))
            return try #require(NSDictionary(contentsOfFile: path) as? [String: String])
        }
        let english = try words("en"), missing = try words("de").keys.filter { english[$0] == nil }
        #expect(english["Continue"] == "Continue" && missing.count < 13, "\(missing.prefix(20))")
    }

    @Test(arguments: languages) func aLineWithAPercentSignComesBackWhole(_ language: String) {
        let english = "Ryme takes 0.25% of a swap and that service takes about the same. Both are already counted in the price you see. Sends and deposits pay nothing to Ryme."
        let shown = Self.text(LocalizedStringResource(String.LocalizationValue(english)), language)
        #expect(shown != english)
        #expect(shown.contains("0,25") || shown.contains("0.25") || shown.contains("0٫25"))
        #expect(shown.contains("%"))
    }

    /// Word order differs, and an amount must never stand where the network should.
    @Test(arguments: languages) func theRuleOfAnAddressKeepsItsThreeFacts(_ language: String) {
        let shown = Self.text("Only send \("USDC") on the \("Base") network, at least \("2 USDC"). Anything else can be lost. This address works once, so don't save it.", language)
        #expect(!shown.contains("Only send"))
        #expect(shown.contains("USDC") && shown.contains("Base") && shown.contains("2 USDC"), "\(shown)")
        let taken = Self.text("That's all you have, and fees and price would take \("4.1%") of it. Add more \("BTC") first.", language)
        #expect(taken.contains("4.1%") && taken.contains("BTC") && !taken.contains("all you have"), "\(taken)")
    }

    /// Who is closed, and what that stops. The two change places in some languages, and a mix-up would send somebody to the wrong network.
    @Test(arguments: languages) func aPauseNamesTheNetworkAndTheCoin(_ language: String) {
        let paused = Self.text("\("TON") is paused on NEAR Intents right now, so \("USDT") can't come in over it. Try again later.", language)
        #expect(paused.contains("TON") && paused.contains("USDT") && paused.contains("NEAR Intents") && !paused.contains("paused"), "\(paused)")
        let refused = Self.text("The swap service takes no \("USDT") on \("TON") right now. Try again later.", language)
        #expect(refused.contains("TON") && refused.contains("USDT") && !refused.contains("service takes"), "\(refused)")
        let either = Self.text("\("1,234") or \("1234")? Type it in.", language)
        #expect(either.firstRange(of: "1,234").map { $0.lowerBound < either.range(of: "1234")!.lowerBound } == true && !either.contains("Type"), "\(either)")
        for english in ["Paused", "Getting ready", "Getting the final price", "Getting the final fee", "That is not an amount", "This phone has no network. Check your connection, then try again."] {
            #expect(Self.text(LocalizedStringResource(String.LocalizationValue(english)), language) != english)
        }
    }

    /// What the app says about its server has to be true in every language. The book of moves goes there with points off too, and each time a device asks for it, the server sees that.
    @Test(arguments: languages) func theTermsSayWhereTheMovesAreKept(_ language: String) {
        for english in [
            "Your moves are also kept on Ryme's server, locked with a key that only your seed phrase can make, so that every device with this wallet shows them, and the server sees only how many there are, how much space they take, when they change and when a device asks for them.",
            "Points are counted on a server of Ryme's, once you said you understand. It keeps your wallet's public address, your swaps, sends and deposits, what the wallet is worth in dollars, and a number that stands for this phone. We don't record when you open Ryme. Settings turns points off, and then nothing about points is sent.",
            "Off. Nothing about points is sent, and what was counted waits for you.",
        ] {
            let shown = Self.text(LocalizedStringResource(String.LocalizationValue(english)), language)
            #expect(shown != english && shown.last.map { ".。।".contains($0) } == true, "\(shown)")
        }
    }

    @Test func russianPicksItsPlural() {
        #expect(Self.text("\(Int64(1)) more coins", "ru") == "Еще 1 монета")
        #expect(Self.text("\(Int64(3)) more coins", "ru") == "Еще 3 монеты")
        #expect(Self.text("\(Int64(5)) more coins", "ru") == "Еще 5 монет")
    }
}

/// Every phone writes dollars with a plain "$", in its own digits.
struct DollarStyleTests {
    @Test(arguments: ["en_US", "ru_RU", "de_DE", "fr_FR", "pt_BR", "zh_CN", "es_MX", "en_CA", "hi_IN", "ja_JP"])
    func aDollarIsAPlainDollarSign(_ identifier: String) {
        let text = Decimal(string: "5126.91")!.formatted(DollarStyle().locale(Locale(identifier: identifier)))
        #expect(text.contains("$"), "\(identifier): \(text)")
        #expect(!text.contains("US") && !text.contains("USD") && !text.contains("$US"), "\(identifier): \(text)")
    }

    @Test func theLocaleKeepsItsOwnDigits() {
        let amount = Decimal(string: "13319.54")!
        #expect(amount.formatted(DollarStyle().locale(Locale(identifier: "en_US"))) == "$13,319.54")
        #expect(amount.formatted(DollarStyle().locale(Locale(identifier: "de_DE"))) == "13.319,54\u{a0}$")
        #expect(amount.formatted(DollarStyle().locale(Locale(identifier: "pt_BR"))).hasPrefix("$"))
    }
}
