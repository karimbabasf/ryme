import SwiftUI

/// A seed phrase being typed or pasted. One field does the typing for all twelve places. Nothing in here leaves the phone.
@MainActor
@Observable
final class WordsEntry {
    /// What the field starts with, so deleting on an empty word is noticed. Nobody sees it.
    static let mark = "\u{200B}"
    static let count = 12

    private(set) var words: [String]
    private(set) var active: Int
    /// What the field holds.
    var draft: String
    /// What the check on this phone found.
    private(set) var problem: WalletProblem?
    /// There was more than fits a phrase of ours.
    private(set) var isTooLong = false
    private(set) var wasPasted = false
    /// All of it is in and the last word was finished, so what comes now is one word too many.
    private var isClosed = false
    /// Letters that came after that. One or two are a slip of the thumb.
    private var strays = 0
    private let clearClipboard: () -> Void

    init(phrase: String, problem: WalletProblem?, clearClipboard: @escaping () -> Void = { UIPasteboard.general.items = [] }) {
        let found = Self.split(phrase), words = Array((found + Array(repeating: "", count: Self.count)).prefix(Self.count))
        var start = words.firstIndex(of: "") ?? Self.count - 1
        if case .unknownWord(let word) = problem, let index = words.firstIndex(where: { $0.lowercased() == word.lowercased() }) { start = index }
        (self.words, active, draft) = (words, start, Self.mark + words[start])
        self.clearClipboard = clearClipboard
    }

    var phrase: String { words.joined(separator: " ").trimmingCharacters(in: .whitespaces) }
    var left: Int { words.count(where: \.isEmpty) }
    /// The same with those that are no words yet.
    var missing: Int { words.count { !WordList.has($0.lowercased()) } }
    var typed: String { draft.replacing(Self.mark, with: "") }

    /// Every change of the field: a letter, a space, a whole phrase, or one delete too many.
    func read(_ new: String) {
        if !new.contains(Self.mark), new.isEmpty { return go(to: max(0, active - 1)) }
        let text = new.replacing(Self.mark, with: "")
        // What was set from here comes back through the field, and is nobody's edit.
        if new == Self.mark + words[active] { return }
        if isClosed, text.hasPrefix(words[active]) {
            drop(text.dropFirst(words[active].count).count { !$0.isWhitespace })
            draft = Self.mark + words[active]
            return
        }
        let pieces = Self.split(text), isFinished = text.last?.isWhitespace == true
        guard pieces.count > 1 || isFinished else {
            put(pieces, at: active)
            if pieces.isEmpty { words[active] = "" }
            if new != Self.mark + text { draft = Self.mark + text }
            return
        }
        // A space with nothing before it is not a word.
        if pieces.isEmpty { return draft = Self.mark }
        fill(pieces, isFinished: isFinished)
    }

    /// From the Paste button. Notes often number the words, and that is taken off.
    func paste(_ text: String) {
        let pieces = Self.split(text).map { $0.lowercased().filter { ("a"..."z").contains($0) } }.filter { !$0.isEmpty }
        guard !pieces.isEmpty else { return }
        go(to: words.firstIndex(of: "") ?? active)
        fill(pieces, isFinished: true)
    }

    private func fill(_ pieces: [String], isFinished: Bool) {
        // A whole phrase has its own places, wherever the field was.
        let isWhole = pieces.count >= Self.count, start = isWhole ? 0 : active
        guard start + pieces.count <= Self.count else {
            // Typed on past the end, the twelve that fit stay. Of a whole phrase that is no phrase of ours nothing is taken.
            if !isWhole {
                put(Array(pieces.prefix(Self.count - start)), at: start)
                go(to: Self.count - 1)
                isClosed = true
                drop(pieces.dropFirst(Self.count - start).joined().count)
            } else {
                isTooLong = true
            }
            draft = Self.mark + words[active]
            return
        }
        put(pieces, at: start)
        // Nobody types twelve words at once. They came from the clipboard, where every other app could read them next. One that is
        // refused stays there, for another look.
        if isWhole, isGood() {
            clearClipboard()
            wasPasted = true
        }
        let last = start + pieces.count - 1
        // The check has gone to a word that is wrong by itself.
        if case .unknownWord = problem {} else { go(to: isFinished ? words.firstIndex(of: "") ?? min(last + 1, Self.count - 1) : last) }
        isClosed = isFinished && left == 0
    }

    private func drop(_ letters: Int) {
        strays += letters
        if strays > 2 { isTooLong = true }
    }

    private func put(_ pieces: [String], at start: Int) {
        for (offset, piece) in pieces.enumerated() { words[start + offset] = piece }
        (problem, isTooLong, isClosed, wasPasted) = (nil, false, false, false)
    }

    func take(_ word: String) {
        put([word], at: active)
        go(to: words.firstIndex(of: "") ?? active)
    }

    /// To a word somebody tapped. An empty one leads to the first that is.
    func open(_ index: Int) { go(to: words[index].isEmpty ? words.firstIndex(of: "") ?? index : index) }

    private func go(to index: Int) {
        (active, isClosed, isTooLong, strays) = (index, false, false, 0)
        draft = Self.mark + words[index]
    }

    /// The words and the checksum, before anybody is asked for a password. Goes to the word that is wrong.
    func isGood() -> Bool {
        let words = words.map { $0.lowercased() }
        problem = WordList.problem(words).map { WalletProblem(VaultError.words($0)) }
        if case .unknownWord(let word) = problem, let index = words.firstIndex(of: word) { go(to: index) }
        return problem == nil
    }

    private static func split(_ text: String) -> [String] { text.split(whereSeparator: \.isWhitespace).map(String.init) }
}
