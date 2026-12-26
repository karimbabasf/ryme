import Foundation

/// Puts what the brain sends on the page, in order and at a pace that can be read. Words wait in here, so a burst from
/// the network never lands as a burst.
@MainActor
final class AnswerPlayer {
    private enum Item { case word(String), signal(AgentSignal) }

    private var queue: ArraySlice<Item> = []
    private var waiting = 0
    private var cutter = WordCutter()
    private var hasEnded = false

    func take(_ signal: AgentSignal) {
        if case .text(let chunk) = signal { return add(cutter.feed(chunk)) }
        add([cutter.rest()].compactMap(\.self))
        queue.append(.signal(signal))
    }

    func end() {
        add([cutter.rest()].compactMap(\.self))
        hasEnded = true
    }

    private func add(_ words: [String]) {
        queue += words.map(Item.word)
        waiting += words.count
    }

    /// Runs until everything is out, or until it is called off.
    func play(write: (String) -> Void, show: (AgentSignal) -> Void) async {
        let clock = ContinuousClock()
        var next = clock.now, ticksLeft: Int?
        while !Task.isCancelled, !(hasEnded && queue.isEmpty) {
            if hasEnded { ticksLeft = max(1, (ticksLeft ?? Pace.lastTicks + 1) - 1) }
            step(Pace.words(waiting: waiting, ticksLeft: ticksLeft), write, show)
            next = max(next + Pace.tick, clock.now)
            try? await clock.sleep(until: next)
        }
    }

    private func step(_ count: Int, _ write: (String) -> Void, _ show: (AgentSignal) -> Void) {
        var left = count, words = ""
        while let item = queue.first {
            switch item {
            case .word(let word):
                guard left > 0 else { return finish() }
                words += word
                left -= 1
                waiting -= 1
            case .signal(let signal):
                finish()
                show(signal)
            }
            queue.removeFirst()
        }
        finish()

        func finish() {
            if !words.isEmpty { write(words) }
            words = ""
        }
    }
}
