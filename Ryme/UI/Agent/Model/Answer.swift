import Foundation

/// One answer, as parts in the order they came: what it did, what it says, and cards. It changes when a part is added.
/// The words of a part change only that part.
@MainActor
@Observable
final class Answer {
    enum State { case working, done, stopped }

    enum Part: Identifiable {
        case steps(Steps), words(Writing), card(CardSlot)

        var id: UUID {
            switch self {
            case .steps(let steps): steps.id
            case .words(let words): words.id
            case .card(let slot): slot.id
            }
        }
    }

    private(set) var state = State.working
    private(set) var parts: [Part] = []
    private(set) var trouble: AgentTrouble?
    /// Nothing to look at yet, and nothing it says it is doing.
    private(set) var isThinking = true

    init() {}

    /// Complete from the start.
    init(_ text: String) { say(text) }

    /// From an earlier day. Its cards only tell what became of them.
    init(_ saved: [SavedChat.Turn], candles: (any CandleSource)?) {
        for turn in saved {
            if !turn.text.allSatisfy(\.isWhitespace) { parts.append(.words(Writing(turn.text))) }
            parts += turn.cards.map { .card(CardSlot(saved: $0, candles: candles)) }
        }
        (state, isThinking) = (.done, false)
    }

    var isWorking: Bool { state == .working }
    var hasMovedMoney: Bool { cards.contains(where: \.hasMovedMoney) }
    /// Not after a move went through, and not while today's answers are used up: another try would bring the same line.
    var canRetry: Bool {
        if case .dailyLimit(let until) = trouble, until > .now { return false }
        return !hasMovedMoney
    }
    var cards: [CardSlot] { parts.compactMap { if case .card(let slot) = $0 { slot } else { nil } } }
    func card(_ id: UUID) -> CardSlot? { cards.first { $0.id == id } }

    /// Its words as they were written, for the clipboard and the search.
    var source: String {
        parts.compactMap { if case .words(let words) = $0 { words.source.trimmingCharacters(in: .whitespacesAndNewlines) } else { nil } }.joined(separator: "\n\n")
    }

    // MARK: While it comes in

    func write(_ words: String, fades: Bool = true) {
        guard isWorking else { return }
        if case .words(let open) = parts.last { return open.write(words, fades: fades) }
        // Nobody needs an empty paragraph between two cards.
        guard !words.allSatisfy(\.isWhitespace) else { return }
        let writing = Writing()
        writing.write(words, fades: fades)
        parts.append(.words(writing))
        think(false)
    }

    func begin(_ step: Steps.Step) {
        guard isWorking else { return }
        if case .steps(let steps) = parts.last { steps.begin(step) } else {
            finishWords()
            parts.append(.steps(Steps(step)))
        }
        think(false)
    }

    func finish(_ step: UUID, detail: String, missed: String? = nil) {
        guard isWorking else { return }
        for case .steps(let steps) in parts { steps.finish(step, detail: detail, missed: missed) }
        if case .steps(let steps) = parts.last { think(steps.isOver) }
    }

    func add(_ card: CardSlot) {
        guard isWorking else { return }
        finishWords()
        parts.append(.card(card))
        think(false)
    }

    func fail(_ trouble: AgentTrouble) {
        guard isWorking else { return }
        self.trouble = trouble
        end(.done)
    }

    func finish() { end(.done) }
    func stop() { end(.stopped) }

    private func say(_ text: String) {
        parts = [.words(Writing(text))]
        (state, isThinking) = (.done, false)
    }

    private func end(_ state: State) {
        guard isWorking else { return }
        finishWords()
        for case .steps(let steps) in parts { steps.end() }
        think(false)
        self.state = state
    }

    private func finishWords() { if case .words(let open) = parts.last { open.finish() } }
    private func think(_ now: Bool) { if isThinking != now { isThinking = now } }
}

/// What it did on the way, folded into one line.
@MainActor
@Observable
final class Steps: Identifiable {
    struct Step: Identifiable, Equatable {
        let id: UUID
        /// "Reading your balance", and "Read your balance" once it has.
        let title: String
        var past: String
        /// What it found. Nil while it is at it.
        var detail: String?
        /// Nothing came of it, and `past` says so.
        var hasMissed = false
    }

    nonisolated let id = UUID()
    private(set) var all: [Step]
    /// Stopped halfway. Nothing spins any more.
    private(set) var hasEnded = false

    init(_ first: Step) { all = [first] }

    var current: Step? { hasEnded ? nil : all.first { $0.detail == nil } }
    var isOver: Bool { current == nil }
    /// "Read your balance, asked for a price"
    var past: String { all.enumerated().map { $0 == 0 ? $1.past : $1.past.prefix(1).lowercased() + $1.past.dropFirst() }.joined(separator: ", ") }

    func begin(_ step: Step) { if !all.contains(where: { $0.id == step.id }) { all.append(step) } }
    func finish(_ id: UUID, detail: String, missed: String? = nil) {
        guard let index = all.firstIndex(where: { $0.id == id }) else { return }
        var step = all[index]
        step.detail = detail
        if let missed { (step.past, step.hasMissed) = (missed, true) }
        all[index] = step
    }
    func end() { hasEnded = true }
}
