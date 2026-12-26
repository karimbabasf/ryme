import Foundation

/// One chat. The list of chats reads its name and date, the page reads its turns, and a word that comes in changes
/// neither.
@MainActor
@Observable
final class ChatThread: Identifiable {
    nonisolated let id: UUID
    private(set) var title: String
    /// By its owner, and not after its first question.
    @ObservationIgnored private(set) var isNamed = false
    private(set) var date: Date
    var isPinned: Bool
    private(set) var turns: [Turn]
    /// The question that went to the top of the page when it was asked. Nil in a chat that was only opened to read.
    private(set) var asked: Turn.ID?

    init(id: UUID = UUID(), title: String, date: Date = .now, isPinned: Bool = false, turns: [Turn] = []) {
        self.id = id
        (self.title, self.date, self.isPinned, self.turns) = (title, date, isPinned, turns)
    }

    /// As it was left, under the id the brain knows it by.
    convenience init(_ saved: SavedChat, candles: (any CandleSource)?) {
        var turns: [Turn] = [], rest = saved.turns[...]
        while let first = rest.popFirst() {
            // An answer nobody asked for has no place on the page.
            guard first.isMine else { continue }
            let answers = rest.prefix { !$0.isMine }
            rest = rest.dropFirst(answers.count)
            turns.append(Turn(first.text, answer: Answer(answers.map { $0 }, candles: candles)))
        }
        self.init(id: saved.id, title: saved.title, date: saved.date, isPinned: saved.isPinned, turns: turns)
        isNamed = saved.name != nil
        settle()
    }

    func rename(to name: String) { (title, isNamed) = (name, true) }

    /// Off the screen, and out of the list of chats, whose names come from the first question.
    func hide(_ secret: Secret) {
        for turn in turns where secret.isIn(turn.question) { turn.question = secret.mark }
        if !isNamed, let first = turns.first { title = SavedChat.title(for: first.question) }
    }

    func ask(_ question: String) -> Turn {
        let turn = Turn(question)
        date = .now
        turns.append(turn)
        asked = turn.id
        return turn
    }

    /// The last question once more.
    func again() -> Turn? {
        guard let last = turns.last else { return nil }
        last.answer = Answer()
        (date, asked) = (.now, last.id)
        settle()
        return last
    }

    /// Takes a question out, with everything after it. Returns how many turns that was.
    func drop(from turn: Turn) -> Int {
        guard let index = turns.firstIndex(where: { $0 === turn }) else { return 0 }
        let count = turns.count - index
        turns.removeSubrange(index...)
        settle()
        return count
    }

    func add(_ card: CardSlot, to answer: Answer) {
        answer.add(card)
        settle()
    }

    /// Two cards for one wish are never open at once: the newer one closes the older. Once the newer one was taken back out of the chat, the older one is open again.
    private func settle() {
        let cards = turns.flatMap(\.answer.cards), gone = Set(cards.flatMap(\.replaces))
        for card in cards { card.isReplaced = gone.contains(card.id) }
    }

    /// Once money has moved, the chat keeps saying so. Nothing from there on back can be taken out.
    func canDrop(from turn: Turn) -> Bool {
        guard let index = turns.firstIndex(where: { $0 === turn }) else { return false }
        return !turns[index...].contains { $0.answer.hasMovedMoney }
    }

    func card(_ id: UUID) -> CardSlot? { turns.lazy.compactMap { $0.answer.card(id) }.first }

    func contains(_ words: String) -> Bool {
        title.localizedStandardContains(words) || turns.contains { $0.question.localizedStandardContains(words) || $0.answer.source.localizedStandardContains(words) }
    }
}

/// A question and what came of it.
@MainActor
@Observable
final class Turn: Identifiable {
    nonisolated let id = UUID()
    fileprivate(set) var question: String
    fileprivate(set) var answer: Answer

    init(_ question: String, answer: Answer = Answer()) { (self.question, self.answer) = (question, answer) }
}

/// What is being typed. Apart from everything else, so a letter redraws the field and nothing more.
@MainActor
@Observable
final class Draft {
    var text = ""
    /// Goes up when the field should take the keyboard.
    private(set) var focusCalls = 0

    var isEmpty: Bool { text.allSatisfy(\.isWhitespace) }
    func focus() { focusCalls += 1 }
}
