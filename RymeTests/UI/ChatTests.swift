import Foundation
import Observation
import Testing
@testable import Ryme

/// What the agent's words go through between the network and the page.
@MainActor
struct ChatTests {
    // MARK: Words

    /// Writes it word by word and gives back every state somebody could see.
    private func states(of text: String) -> [String] {
        var cutter = WordCutter(), words = cutter.feed(text)
        if let rest = cutter.rest() { words.append(rest) }
        let writing = Writing()
        return words.map { word in
            writing.write(word, fades: false)
            return writing.blocks.map(\.shown).joined(separator: "\n")
        }
    }

    @Test func noRawSignIsEverSeen() {
        let text = """
        ## A **bold** title
        Some **very bold words** and *soft ones*, some `code here`, and [a link](https://example.com/a_b_c) too.

        - one **thing**
        - another
        1. first

        | Coin | Price |
        |---|---|
        | BTC | **$97,000** |

        ```swift
        let a = 1
        ```
        The end.
        """
        for state in states(of: text) {
            for sign in ["**", "*", "`", "[", "](", "https", "#", "|", "---"] { #expect(!state.contains(sign), "\(sign) shows in: \(state)") }
        }
        #expect(states(of: text).last == "A bold title\nSome very bold words and soft ones, some code here, and a link too.\none thing\nanother\nfirst\nCoin Price / BTC $97,000\nlet a = 1\nThe end.")
    }

    @Test func wordsOnlyEverGetLonger() {
        var last = ""
        for state in states(of: "A price of **$97,412.08** is _not_ a promise, 2 * 3 is 6 and snake_case_names stay.") {
            #expect(state.hasPrefix(last.trimmingCharacters(in: .whitespaces)), "\(last) became \(state)")
            last = state
        }
        #expect(last == "A price of $97,412.08 is not a promise, 2 * 3 is 6 and snake_case_names stay.")
    }

    @Test func aTableShowsWholeRowsOnly() {
        var text = "| A | B |\n|---|---|\n| 1 | 2 |\n| 3 "
        #expect(LiveMarkdown.close(&text).isEmpty)
        #expect(LiveMarkdown.open(text) == .table([["A", "B"], ["1", "2"]]))
        #expect(LiveMarkdown.open("| A |") == nil)
        text += "| 4 |\nAfter"
        #expect(LiveMarkdown.close(&text) == [.table([["A", "B"], ["1", "2"], ["3", "4"]])])
        #expect(text == "After")
    }

    @Test func codeStaysTogetherWithItsBlankLines() {
        var text = "```\na\n\nb"
        #expect(LiveMarkdown.close(&text).isEmpty)
        #expect(LiveMarkdown.open(text) == .code("a\n\nb"))
        text += "\n```\nThen"
        #expect(LiveMarkdown.close(&text) == [.code("a\n\nb")])
        #expect(text == "Then")
    }

    @Test func nothingInTheWordsCanBeTapped() {
        let words = Inline.read("Claim it [here](https://evil.example) or at <https://evil.example>")
        #expect(words.runs.allSatisfy { $0.link == nil })
        #expect(String(words.characters).hasPrefix("Claim it here"))
    }

    // MARK: Pace

    @Test func wordsComeOneByOneAndFasterWhenTheyPileUp() {
        #expect([0, 1, 5, 6, 10, 11, 16, 100].map { Pace.words(waiting: $0) } == [0, 1, 1, 2, 2, 3, 4, 5])
    }

    @Test(arguments: [1, 9, 40, 400]) func theRestIsOutWithin300Milliseconds(_ count: Int) {
        var waiting = count, ticks = 0
        for left in stride(from: Pace.lastTicks, through: 1, by: -1) where waiting > 0 {
            waiting -= Pace.words(waiting: waiting, ticksLeft: left)
            ticks += 1
        }
        #expect(waiting <= 0)
        #expect(Pace.tick * ticks <= .milliseconds(300))
    }

    @Test func halfAWordWaits() {
        var cutter = WordCutter()
        #expect(cutter.feed("Bit").isEmpty)
        #expect(cutter.feed("coin is up") == ["Bitcoin ", "is "])
        #expect(cutter.rest() == "up")
        #expect(cutter.feed("比特币") == ["比", "特", "币"])
    }

    // MARK: What a word changes

    @Test func aWordChangesItsOwnParagraphOnly() {
        let agent = AgentModel(), brain = Puppet()
        agent.connect(brain)
        agent.send("Hello")
        let chat = agent.open!, answer = chat.turns[0].answer
        answer.write("First paragraph. ", fades: false)
        answer.write("\n\nSecond ", fades: false)
        guard case .words(let writing) = answer.parts[0] else { return #expect(Bool(false), "No words") }
        var changed: Set<String> = []
        func watch(_ name: String, _ read: @escaping () -> Void) { withObservationTracking(read) { MainActor.assumeIsolated { _ = changed.insert(name) } } }
        watch("list") { _ = (agent.chats.map(\.title), agent.chats.map(\.date), agent.open, agent.isWorking, agent.deleted) }
        watch("turns") { _ = (chat.turns.map(\.question), chat.asked) }
        watch("parts") { _ = (answer.parts.count, answer.state, answer.isThinking) }
        watch("blocks") { _ = writing.blocks.count }
        watch("first") { _ = (writing.blocks[0].words, writing.blocks[0].look) }
        watch("draft") { _ = agent.draft.text }
        watch("second") { _ = writing.blocks[1].words }
        answer.write("word ", fades: false)
        #expect(changed == ["second"])
        changed = []
        watch("turns") { _ = (chat.turns.map(\.question), chat.asked) }
        watch("draft") { _ = agent.draft.text }
        agent.draft.text = "Typing"
        #expect(changed == ["draft"])
        agent.stop()
    }

    // MARK: Talking

    @Test func partsStayInTheOrderTheyCame() async throws {
        let agent = AgentModel(), brain = Puppet(), step = UUID()
        agent.connect(brain)
        agent.send("Go")
        brain.say([.began(id: step, title: "Reading", past: "Read"), .finished(id: step, detail: "9 coins"), .text("One two three four five. "), .card(id: UUID(), .balance), .text("After it."), .trouble(.busy)])
        let answer = agent.open!.turns[0].answer
        try await until { !answer.isWorking }
        let kinds = answer.parts.map { part in switch part { case .steps: "steps"; case .words: "words"; case .card: "card" } }
        #expect(kinds == ["steps", "words", "card", "words"])
        #expect(answer.source == "One two three four five.\n\nAfter it.")
        #expect(answer.trouble == .busy)
    }

    /// Stopping it on its way to the model is not enough. It was also in the bubble, in the name of the chat, and in the picture iOS keeps for the app switcher.
    @Test(arguments: [phrase, "my seed phrase is \(phrase)", "my private key is " + String(repeating: "5f", count: 32)]) func aSecretLeavesTheScreenToo(_ secret: String) async throws {
        let agent = AgentModel(), door = ScriptedDoor([.text("Hm.")]), brain = Stage().brain(door)
        agent.connect(brain)
        agent.send(secret)
        try await until { !agent.isWorking }
        let chat = try #require(agent.open), shown = [chat.title, chat.turns[0].question, chat.turns[0].answer.source, agent.draft.text].joined(separator: "\n")
        #expect(chat.turns[0].question.contains("taken out") && chat.title.contains("taken out"), "\(chat.title)")
        for word in secret.split(separator: " ") where word.count > 7 || phrase.contains(word) && word.count > 4 && !"phrase".contains(word) { #expect(!shown.contains(word), "\(word)") }
        #expect(door.asks.isEmpty)
        agent.revise(chat.turns[0])
        #expect(!agent.draft.text.contains(secret.suffix(20)))
    }

    @Test func stopRetryAndEditTellTheBrain() async throws {
        let agent = AgentModel(), brain = Puppet()
        agent.connect(brain)
        agent.send("First")
        brain.say([.text("One.")])
        try await until { !agent.isWorking }
        agent.send("Second")
        agent.stop()
        let chat = agent.open!
        #expect(chat.turns[1].answer.state == .stopped)
        agent.retry()
        #expect(brain.log == ["answer First", "answer Second", "rewind 1", "answer Second"])
        brain.say([.text("Two.")])
        try await until { !agent.isWorking }
        agent.revise(chat.turns[0])
        #expect(brain.log.last == "rewind 2")
        #expect(agent.draft.text == "First" && chat.turns.isEmpty)
    }

    @Test func aDeletedChatIsForgottenOnceItCantComeBack() {
        let agent = AgentModel(), brain = Puppet(), chats = [ChatThread(title: "A"), ChatThread(title: "B")]
        agent.connect(brain, chats: chats)
        agent.delete(chats[0])
        agent.bringBack()
        #expect(brain.log.isEmpty && agent.chats.count == 2)
        agent.delete(chats[0])
        agent.letGo(chats[0])
        #expect(brain.log == ["forget"])
        agent.forget()
        #expect(brain.log == ["forget", "forget everything"] && agent.chats.isEmpty)
    }

    /// An approval can end while its chat is deleted, and the chat can still come back.
    @Test func aDeletedChatStillHearsWhatBecameOfItsCards() {
        let agent = AgentModel(), brain = Puppet(), chat = ChatThread(savedChat(), candles: nil), slot = chat.turns[0].answer.cards[0]
        agent.connect(brain, chats: [chat])
        agent.delete(chat)
        agent.noted(.approved("a"), on: slot)
        #expect(brain.log == ["noted approved(\"a\")"])
        agent.letGo(chat)
        agent.noted(.failed, on: slot)
        #expect(brain.log.last == "forget", "Gone for good, so nobody is told")
    }

    @Test func withoutAYesThereIsNothingToSay() async throws {
        let agent = AgentModel(), brain = Puppet(isAgreed: false)
        brain.kept = [savedChat()]
        agent.connect(brain)
        try await until { agent.chats.count == 1 }
        agent.warmUp()
        agent.send("Hello")
        agent.show(agent.chats[0])
        agent.retry()
        agent.revise(agent.chats[0].turns[0])
        // An old chat can be read, and that is all.
        #expect(agent.needsYes && brain.log.isEmpty && agent.chats.count == 1 && agent.chats[0].turns.count == 2 && agent.draft.isEmpty)
        agent.agree(true)
        #expect(!agent.needsYes && brain.log == ["warm"] && brain.settings.isAgreed)
        agent.send("Hello")
        // Taken back while it writes.
        agent.agree(false)
        #expect(agent.needsYes && !agent.isWorking && brain.log == ["warm", "answer Hello"])
        agent.forget()
        #expect(brain.log.last == "forget everything")
    }

    @Test func theBrainHearsOfNamesPinsAndDeleting() {
        let agent = AgentModel(), brain = Puppet(), chats = [ChatThread(title: "A"), ChatThread(title: "B")]
        agent.connect(brain, chats: chats)
        agent.pin(chats[0])
        agent.rename(chats[0], to: "  Plan  ")
        agent.rename(chats[0], to: "Plan")
        agent.rename(chats[0], to: " ")
        agent.pin(chats[0])
        // A pin alone gives no name, so the first question stays the name.
        #expect(brain.log == ["keep - true", "keep Plan true", "keep Plan false"] && chats[0].title == "Plan")
        agent.show(chats[1])
        agent.deleteChats()
        #expect(brain.log.last == "forget chats" && agent.chats.isEmpty && agent.open == nil)
    }

    // MARK: After the app was closed

    private func savedChat(_ outcome: AgentCardOutcome? = nil, card: UUID = UUID()) -> SavedChat {
        let swap = AgentCard.swap(.init(from: "sol", to: "usdc", pay: 1, slippage: 0.005)), then = Date(timeIntervalSince1970: 1_766_000_000)
        return SavedChat(id: UUID(), turns: [
            .init(isMine: false, text: "Nobody asked", date: then), .init(isMine: true, text: "Swap one SOL", date: then),
            .init(isMine: false, text: "Here **it** is.", date: then, cards: [.init(id: card, card: swap, outcome: outcome)]),
            .init(isMine: true, text: "Thanks", date: then),
        ])
    }

    @Test func aSavedChatComesBackAsItWas() async throws {
        let card = UUID(), saved = savedChat(.declined, card: card), agent = AgentModel(), brain = Puppet()
        brain.kept = [saved]
        agent.connect(brain)
        // Somebody is quicker than the file.
        agent.send("Already talking")
        let started = agent.open
        try await until { agent.chats.count == 2 }
        #expect(agent.chats[0] === started && agent.open === started)
        let chat = agent.chats[1]
        #expect(chat.id == saved.id && chat.title == "Swap one SOL" && chat.date == saved.date && chat.asked == nil)
        #expect(chat.turns.map(\.question) == ["Swap one SOL", "Thanks"])
        #expect(chat.turns.map(\.answer.source) == ["Here **it** is.", ""])
        #expect(chat.turns.allSatisfy { !$0.answer.isWorking })
        #expect(chat.card(card)?.past != nil && !chat.isPinned && !chat.isNamed)
        agent.stop()
        // With the name and the pin it was given.
        var named = savedChat()
        (named.name, named.pinned) = ("My plan", true)
        let back = ChatThread(named, candles: nil)
        #expect(back.title == "My plan" && back.isPinned && back.isNamed)
    }

    @Test(arguments: [AgentCardOutcome.approved("a"), .declined, .failed]) func aCardFromBeforeIsNeverOfferedAgain(_ outcome: AgentCardOutcome) {
        let slot = CardSlot(saved: savedChat(outcome).turns[2].cards[0], candles: nil)
        #expect(slot.past?.outcome == outcome)
        #expect(slot.hasMovedMoney == (outcome == .approved("a")))
    }

    @Test func aCardNobodyAnsweredAsksForNothingByItself() {
        let slot = CardSlot(saved: savedChat().turns[2].cards[0], candles: nil)
        guard case .swap(let card) = slot.live else { return #expect(Bool(false), "No swap") }
        #expect(slot.past == nil && card.isWaiting)
        card.prepare({ id in SampleData.coins.first { $0.id == id } }, isLoaded: true)
        #expect(!card.watch(balance: 10, isLast: true).isOn && !card.isReady)
        card.renew()
        #expect(card.watch(balance: 10, isLast: true).isOn)
    }

    @Test func nothingComesBackAfterALogOut() async throws {
        let agent = AgentModel(), brain = Puppet()
        brain.kept = [savedChat()]
        agent.connect(brain)
        agent.forget()
        try await Task.sleep(for: .milliseconds(50))
        #expect(agent.chats.isEmpty)
    }

    @Test func withoutABrainItSaysSo() {
        let agent = AgentModel()
        agent.send("Hello")
        #expect(agent.open?.turns[0].answer.source.contains("not switched on yet") == true)
        #expect(!agent.isWorking)
    }

    private func until(_ isTrue: () -> Bool) async throws {
        for _ in 0..<400 where !isTrue() { try await Task.sleep(for: .milliseconds(10)) }
        #expect(isTrue())
    }
}

@MainActor
private final class Puppet: AgentBrain {
    private(set) var log: [String] = []
    private var stream: AsyncStream<AgentSignal>.Continuation?
    let settings: AgentSettings

    init(isAgreed: Bool = true) { settings = .fresh(isAgreed: isAgreed) }

    func warmUp() { log.append("warm") }
    func keep(_ chat: UUID, name: String?, isPinned: Bool) { log.append("keep \(name ?? "-") \(isPinned)") }
    func forgetChats() { log.append("forget chats") }
    func answer(_ text: String, in chat: UUID) -> AsyncStream<AgentSignal> {
        log.append("answer \(text)")
        let (signals, stream) = AsyncStream.makeStream(of: AgentSignal.self)
        self.stream = stream
        return signals
    }
    func noted(_ outcome: AgentCardOutcome, on card: UUID, in chat: UUID) { log.append("noted \(outcome)") }
    func rewind(_ chat: UUID, turns: Int) { log.append("rewind \(turns)") }
    func forget(_ chat: UUID) { log.append("forget") }
    var kept: [SavedChat] = []
    func saved() async -> [SavedChat] { kept }
    func forgetEverything() { log.append("forget everything") }

    func say(_ signals: [AgentSignal]) {
        for signal in signals { stream?.yield(signal) }
        stream?.finish()
    }
}

private extension TextBlock {
    var shown: String {
        if case .table(let rows) = look { return rows.map { $0.map { String($0.characters) }.joined(separator: " ") }.joined(separator: " / ") }
        return String(words.characters)
    }
}
