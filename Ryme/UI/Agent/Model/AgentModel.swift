import SwiftUI

/// The chats and who answers. Every part that changes often is an object of its own, so this one changes when a chat is
/// opened, added or taken out, and never with a word or a letter.
@MainActor
@Observable
final class AgentModel {
    private(set) var chats: [ChatThread] = []
    private(set) var open: ChatThread?
    /// Just deleted, for as long as it can come back.
    private(set) var deleted: ChatThread?
    private(set) var isWorking = false
    /// The field on a card that has the keyboard.
    var editing: CardEditing?
    @ObservationIgnored let draft = Draft()
    @ObservationIgnored private(set) var candles: (any CandleSource)?
    /// What the agent may do. Nil where nobody answers, because there is no server to ask through.
    private(set) var settings: AgentSettings?

    var showsChats = false
    /// How far a finger has pulled the page off the list of chats, or back over it.
    var pull = 0.0

    /// Where the reader is in the open chat.
    @ObservationIgnored weak var reading: Reading?

    @ObservationIgnored private var brain: (any AgentBrain)?
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private var restoring: Task<Void, Never>?

    func connect(_ brain: any AgentBrain, candles: (any CandleSource)? = nil, chats: [ChatThread] = []) {
        (self.brain, self.candles, self.chats, settings) = (brain, candles, chats, brain.settings)
        restoring?.cancel()
        restoring = Task {
            let saved = await brain.saved()
            // Logged out meanwhile: nothing comes back then.
            guard !Task.isCancelled else { return }
            let known = Set(self.chats.map(\.id))
            self.chats += saved.filter { !known.contains($0.id) }.map { ChatThread($0, candles: candles) }
        }
    }

    // MARK: Their yes

    /// Nobody has agreed yet to words and balances going to the model. Until then there is nowhere to type.
    var needsYes: Bool { settings?.isAgreed == false }

    /// Getting ready starts with the yes, so the first answer doesn't wait for it. Without one it does nothing.
    func warmUp() { if !needsYes { brain?.warmUp() } }

    func agree(_ yes: Bool) {
        if !yes { leave() }
        withAnimation(Theme.spring) { settings?.isAgreed = yes }
        warmUp()
    }

    // MARK: What it remembers

    var facts: [String] { brain?.facts ?? [] }
    func forget(fact: String) { withAnimation(Theme.spring) { brain?.forget(fact: fact) } }

    // MARK: The page and the list under it

    /// How far the page is to the right. The tab bar goes with it, so it is one sheet that slides.
    func shift(in width: Double) -> Double {
        let list = Self.listWidth(in: width)
        return min(list, max(0, (showsChats ? list : 0) + pull))
    }

    static func listWidth(in width: Double) -> Double { min(340, width * 0.82) }

    func show(chats shows: Bool) {
        withAnimation(Theme.spring) {
            showsChats = shows
            pull = 0
        }
    }

    // MARK: Talking

    func send(_ words: String? = nil) {
        let text = (words ?? draft.text).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isWorking, !needsYes else { return }
        draft.text = ""
        let chat = open ?? ChatThread(title: SavedChat.title(for: text))
        if open == nil { chats.insert(chat, at: 0) }
        // The question is in it before anybody sees it.
        let turn = chat.ask(text)
        if open == nil { open = chat }
        answer(turn, in: chat)
    }

    func stop() {
        guard isWorking else { return }
        work?.cancel()
        isWorking = false
        open?.turns.last?.answer.stop()
    }

    /// The last answer once more.
    func retry() {
        guard !isWorking, !needsYes, let chat = open, let last = chat.turns.last, chat.canDrop(from: last), let turn = chat.again() else { return }
        brain?.rewind(chat.id, turns: 1)
        answer(turn, in: chat)
    }

    /// Takes a question back into the field, with everything after it.
    func revise(_ turn: Turn) {
        guard !needsYes, let chat = open, chat.canDrop(from: turn) else { return }
        stop()
        brain?.rewind(chat.id, turns: chat.drop(from: turn))
        draft.text = turn.question
        draft.focus()
    }

    /// What became of a card, for the next time somebody asks about it. Its chat may have been deleted meanwhile, and can still come back.
    func noted(_ outcome: AgentCardOutcome, on card: CardSlot) {
        if let chat = chat(of: card) { brain?.noted(outcome, on: card.id, in: chat.id) }
    }

    /// What they filled in or changed on it by hand, so "make it 30" is about the card as they see it, also after the app was closed.
    func changed(_ now: AgentCard, on card: CardSlot) { if let chat = chat(of: card) { brain?.changed(now, card.id, in: chat.id) } }

    private func chat(of card: CardSlot) -> ChatThread? { (chats + [deleted].compactMap(\.self)).first { $0.card(card.id) != nil } }

    private func answer(_ turn: Turn, in chat: ChatThread) {
        let answer = turn.answer
        guard let brain else {
            answer.write(String(localized: "I'm not switched on yet. Soon you can ask me about your coins, and I'll get swaps and sends ready for you to approve."), fades: false)
            return answer.finish()
        }
        isWorking = true
        let signals = brain.answer(turn.question, in: chat.id)
        work = Task {
            let player = AnswerPlayer()
            let listening = Task {
                for await signal in signals { player.take(signal) }
                player.end()
            }
            await withTaskCancellationHandler {
                await player.play(write: { words in
                    Meter.word.measure()
                    // Words fade where somebody sees them. Out of sight each frame of a fade waits 100 ms for a screen that
                    // never takes it, on the main thread.
                    answer.write(words, fades: !UIAccessibility.isReduceMotionEnabled && self.reading?.seesTheEnd != false)
                }, show: { show($0, on: answer, in: chat) })
            } onCancel: {
                listening.cancel()
            }
            guard !Task.isCancelled else { return }
            answer.finish()
            isWorking = false
            // Somebody who can't see the words come in is told once they are all there.
            if UIAccessibility.isVoiceOverRunning { AccessibilityNotification.Announcement(answer.source).post() }
        }
    }

    private func show(_ signal: AgentSignal, on answer: Answer, in chat: ChatThread) {
        switch signal {
        case .began(let id, let title, let past): answer.begin(.init(id: id, title: title, past: past))
        case .finished(let id, let detail, let missed): answer.finish(id, detail: detail, missed: missed)
        case .text: break
        case .card(let id, let card, let replaces):
            chat.add(CardSlot(id: id, card: card, candles: candles, replaces: replaces), to: answer)
            // The field that had the keyboard is on a card that has just closed.
            if let editing, chat.card(editing.card)?.isReplaced == true { self.editing = nil }
        case .draw(let id, let drawings): chat.card(id)?.chart?.draw(drawings)
        case .hide(let secret): for chat in chats + [deleted].compactMap(\.self) { chat.hide(secret) }
        case .trouble(let trouble): answer.fail(trouble)
        }
    }

    // MARK: Chats

    func found(_ search: String) -> [ChatThread] {
        let wanted = search.trimmingCharacters(in: .whitespaces)
        return wanted.isEmpty ? chats : chats.filter { $0.contains(wanted) }
    }

    func start() {
        leave()
        open = nil
        draft.text = ""
    }

    func show(_ chat: ChatThread) {
        if chat !== open { leave() }
        open = chat
    }

    func rename(_ chat: ChatThread, to title: String) {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, title != chat.title else { return }
        chat.rename(to: title)
        keep(chat)
    }

    func pin(_ chat: ChatThread) {
        chat.isPinned.toggle()
        keep(chat)
    }

    private func keep(_ chat: ChatThread) { brain?.keep(chat.id, name: chat.isNamed ? chat.title : nil, isPinned: chat.isPinned) }

    func delete(_ chat: ChatThread) {
        guard let index = chats.firstIndex(where: { $0 === chat }) else { return }
        if chat === open { start() }
        if let deleted { brain?.forget(deleted.id) }
        deleted = chats.remove(at: index)
    }

    func bringBack() {
        if let deleted { chats.append(deleted) }
        deleted = nil
    }

    /// Too late to bring it back, so the brain forgets it too.
    func letGo(_ chat: ChatThread) {
        guard deleted === chat else { return }
        deleted = nil
        brain?.forget(chat.id)
    }

    func deleteChats() {
        leave()
        restoring?.cancel()
        brain?.forgetChats()
        draft.text = ""
        withAnimation(Theme.spring) { (chats, open, deleted) = ([], nil, nil) }
    }

    /// Logging out takes the chats along, and the yes.
    func forget() {
        leave()
        restoring?.cancel()
        brain?.forgetEverything()
        (chats, open, deleted, showsChats, pull) = ([], nil, nil, false, 0)
        draft.text = ""
    }

    private func leave() {
        stop()
        editing = nil
    }
}

/// What is being typed on a card. The way out of it stands where the message field was, and the quick shares of an amount.
struct CardEditing: Equatable {
    let card: UUID
    /// Nil for an address.
    let entry: AmountEntry?
    let balance: Decimal

    static func == (a: Self, b: Self) -> Bool { a.card == b.card && a.entry === b.entry && a.balance == b.balance }
}
