import Foundation
import Testing
@testable import Ryme

@MainActor
struct WordsEntryTests {
    private nonisolated static let good = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset river anchor"
    private final class Clipboard { var clears = 0 }
    private let clipboard = Clipboard()

    private func entry(_ phrase: String = "", _ problem: WalletProblem? = nil) -> WordsEntry {
        WordsEntry(phrase: phrase, problem: problem) { [clipboard] in clipboard.clears += 1 }
    }

    /// One key at a time, through the field.
    private func type(_ keys: String, _ entry: WordsEntry) {
        for key in keys {
            entry.draft.append(key)
            let shown = entry.draft
            entry.read(shown)
            // What the model sets comes back as a change of the field.
            if entry.draft != shown { entry.read(entry.draft) }
        }
    }

    @Test func aMisspelledWordIsNamedBeforeThePassword() {
        let entry = entry()
        type(Self.good.replacing("orbit", with: "orbut"), entry)
        #expect(entry.left == 0)
        #expect(!entry.isGood())
        #expect(entry.problem == .unknownWord("orbut"))
        #expect(entry.active == 3, "and the field is on it")
        type("x", entry)
        #expect(entry.problem == nil, "a change takes the reproach away")
    }

    @Test func wordsInTheWrongOrderAreCaughtToo() {
        let entry = entry()
        type("ripple gentle canvas orbit maple ladder velvet harbor pencil sunset river anchor", entry)
        #expect(!entry.isGood())
        #expect(entry.problem == .wordsDoNotMatch)
    }

    @Test func aGoodPhraseGoesOn() {
        let entry = entry()
        type("Gentle " + Self.good.dropFirst(7), entry)
        #expect(entry.isGood())
        #expect(entry.phrase.lowercased() == Self.good)
        #expect(clipboard.clears == 0, "nothing was pasted")
    }

    @Test(arguments: [good, good.uppercased(), " \(good)\n", good.replacing(" ", with: "\n"), good.replacing(" ", with: ", ")])
    func aGoodPasteFillsAllAndClearsTheClipboard(text: String) {
        let entry = entry()
        entry.paste(text)
        #expect(entry.phrase == Self.good)
        #expect(entry.problem == nil)
        #expect(entry.wasPasted)
        #expect(clipboard.clears == 1)
    }

    @Test func aNumberedListIsReadToo() {
        let entry = entry()
        entry.paste(Self.good.split(separator: " ").enumerated().map { "\($0 + 1). \($1)" }.joined(separator: "\n"))
        #expect(entry.phrase == Self.good)
    }

    /// Its owner will want to look at it again.
    @Test(arguments: [good.replacing("anchor", with: "ankor"), good.replacing("anchor", with: "gentle"), "\(good) \(good)", "gentle ripple"])
    func aRefusedPasteStaysInTheClipboard(text: String) {
        let entry = entry()
        entry.paste(text)
        #expect(clipboard.clears == 0)
        #expect(!entry.wasPasted)
    }

    @Test func moreThanTwelveIsSaidAndNotTaken() {
        let pasted = entry()
        pasted.paste(String(repeating: "abandon ", count: 23) + "art")
        #expect(pasted.isTooLong)
        #expect(pasted.phrase.isEmpty)

        let typed = entry()
        type(String(repeating: "abandon ", count: 23) + "art", typed)
        #expect(typed.isTooLong)
        #expect(typed.words == Array(repeating: "abandon", count: 12), "nothing runs together in the last place")
    }

    /// A quick typist's keys can arrive two at a time.
    @Test func moreThanTwelveIsSaidWhenKeysComeTogether() {
        let entry = entry()
        type(String(repeating: "abandon ", count: 11) + "abando", entry)
        entry.read(entry.draft + "n a")
        type("bandon art", entry)
        #expect(entry.isTooLong)
        #expect(entry.words == Array(repeating: "abandon", count: 12))
    }

    /// The keyboard's top row is right under Continue.
    @Test func aStrayLetterAfterTheLastWordIsNoLongerPhrase() {
        let entry = entry()
        type(Self.good + " as", entry)
        #expect(!entry.isTooLong)
        #expect(entry.phrase == Self.good && entry.isGood())
        type("d", entry)
        #expect(entry.isTooLong, "somebody types on")
        entry.open(0)
        #expect(!entry.isTooLong, "and looks at the words again")
    }

    /// All twelve are in, one is wrong, and the right one is pasted.
    @Test func onePastedWordTakesThePlaceOfTheWrongOne() {
        let entry = entry()
        type(Self.good.replacing("orbit", with: "orbut"), entry)
        #expect(!entry.isGood())
        entry.paste("orbit")
        #expect(entry.phrase == Self.good && entry.isGood())
    }

    /// All of it is in, and somebody goes back to mend the last word.
    @Test func theLastWordCanStillBeMended() {
        let entry = entry()
        type(Self.good.replacing("anchor", with: "ankor") + " ", entry)
        #expect(!entry.isGood())
        entry.draft.removeLast(3)
        entry.read(entry.draft)
        type("chor", entry)
        #expect(entry.isGood())
        #expect(!entry.isTooLong)
    }

    @Test func aPasteGoesOnAfterWhatWasTyped() {
        let entry = entry()
        type("gentle ripple ", entry)
        entry.paste(Self.good.split(separator: " ").dropFirst(2).joined(separator: " "))
        #expect(entry.phrase == Self.good)
        #expect(entry.isGood())
    }

    @Test func deletingOnAnEmptyWordGoesBack() {
        let entry = entry()
        type("gentle ", entry)
        #expect(entry.active == 1)
        entry.draft = ""
        entry.read("")
        #expect(entry.active == 0)
        #expect(entry.typed == "gentle")
    }

    /// The check on the page and the one in the vault are one.
    @Test func thePageAndTheVaultAgree() {
        for (phrase, problem) in [(Self.good, nil), ("gentle ripple", .count), (Self.good.replacing("orbit", with: "orbut"), .unknown("orbut")), (Self.good.replacing("anchor", with: "gentle"), .checksum)] as [(String, WordsProblem?)] {
            #expect(WordList.problem(phrase.split(separator: " ").map(String.init)) == problem)
        }
    }
}
