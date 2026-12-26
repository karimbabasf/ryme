import Foundation
import Observation

/// The agent: it reads what somebody wrote, looks things up, and answers. It keeps its chats on this phone. The model it
/// asks sees only what `Prompt` lets it, and what the model asks for goes through `Toolbox` and `MoneyRules`.
@MainActor
@Observable
final class Brain: AgentBrain {
    /// Questions to the model for one answer, and tools in all of them together.
    private static let mostRounds = 6, mostCalls = 10

    let settings: AgentSettings
    private(set) var facts: [String] = []

    @ObservationIgnored private let door: any ModelDoor
    @ObservationIgnored private let tools: Toolbox
    @ObservationIgnored private let store: ChatStore
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private var chats: [UUID: SavedChat] = [:]
    @ObservationIgnored private var charts: [UUID: [String: Toolbox.Chart]] = [:]
    @ObservationIgnored private var life = 0
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private var erasing: Task<Void, Never>?
    /// Goes up when a chat is changed from outside, so an answer that is still being written can't write into it.
    @ObservationIgnored private var edits: [UUID: Int] = [:]
    /// What they called a private key since the app was opened.
    @ObservationIgnored private var keys: Set<KeyTalk.Key> = []

    init(door: any ModelDoor, window: WalletWindow, settings: AgentSettings = AgentSettings(), store: ChatStore = ChatStore(), web: Web = .shared, now: @escaping @Sendable () -> Date = { Date() }) {
        (self.door, self.settings, self.store, self.now) = (door, settings, store, now)
        tools = Toolbox(window: window, web: web, now: now)
        loading = Task { [weak self, store] in
            let (memory, life) = await store.load()
            guard let self, self.life == 0 else { return }
            self.life = life
            facts = memory.facts
            for chat in memory.chats where chats[chat.id] == nil { chats[chat.id] = chat }
        }
    }

    // MARK: The screens' side

    func warmUp() {
        guard settings.isAgreed else { return }
        Task { [door] in await door.warmUp() }
    }

    func answer(_ text: String, in chat: UUID) -> AsyncStream<AgentSignal> {
        AsyncStream { stream in
            // Nobody has said yes to this yet. The screens ask first, and this is why they can't forget to.
            guard settings.isAgreed else { return stream.finish() }
            let work = Task {
                await loading?.value
                await answer(text, chat, stream)
                stream.finish()
            }
            stream.onTermination = { _ in work.cancel() }
        }
    }

    func noted(_ outcome: AgentCardOutcome, on card: UUID, in chat: UUID) {
        guard var saved = chats[chat] else { return }
        for turn in saved.turns.indices { for index in saved.turns[turn].cards.indices where saved.turns[turn].cards[index].id == card { saved.turns[turn].cards[index].outcome = outcome } }
        chats[chat] = saved
        save()
    }

    func changed(_ card: AgentCard, _ id: UUID, in chat: UUID) {
        guard let turn = chats[chat]?.turns.lastIndex(where: { $0.cards.contains { $0.id == id } }), let index = chats[chat]?.turns[turn].cards.firstIndex(where: { $0.id == id }) else { return }
        guard chats[chat]!.turns[turn].cards[index].card != card else { return }
        chats[chat]!.turns[turn].cards[index].card = card
        save()
    }

    /// A move names the card it was approved on, and the wallet writes it down before it sends anything. So its record knows of a yes that never
    /// got here, because the app was ended in the middle. A card whose money came back stays as it was noted.
    private func learn(from moves: [WalletActivity]) {
        let newest = Dictionary(moves.compactMap { move in move.card.map { ($0, move) } }, uniquingKeysWith: { first, _ in first })
        var hasLearned = false
        for (id, chat) in chats {
            for turn in chat.turns.indices {
                for (index, card) in chat.turns[turn].cards.enumerated() {
                    guard let move = newest[card.id], card.outcome != .approved(move.id), card.outcome == nil || !move.status.isBack else { continue }
                    chats[id]!.turns[turn].cards[index].outcome = .approved(move.id)
                    hasLearned = true
                }
            }
        }
        if hasLearned { save() }
    }

    /// One turn is one message of the person, with everything that answered it.
    func rewind(_ chat: UUID, turns: Int) {
        guard var saved = chats[chat] else { return }
        edits[chat, default: 0] += 1
        for _ in 0..<max(0, turns) {
            guard let last = saved.turns.lastIndex(where: \.isMine) else { break }
            saved.turns.removeSubrange(last...)
        }
        chats[chat] = saved
        save()
    }

    func forget(_ chat: UUID) {
        edits[chat, default: 0] += 1
        (chats[chat], charts[chat]) = (nil, nil)
        save()
    }

    func keep(_ chat: UUID, name: String?, isPinned: Bool) {
        guard chats[chat] != nil else { return }
        (chats[chat]!.name, chats[chat]!.pinned) = (name, isPinned)
        save()
    }

    func forgetChats() {
        for chat in chats.keys { edits[chat, default: 0] += 1 }
        (chats, charts) = ([:], [:])
        save()
    }

    func saved() async -> [SavedChat] {
        await loading?.value
        learn(from: await tools.window.moves())
        return kept.sorted { $0.date > $1.date }
    }

    func forget(fact: String) {
        facts.removeAll { $0 == fact }
        save()
    }

    func forgetEverything() {
        for chat in chats.keys { edits[chat, default: 0] += 1 }
        (chats, charts, facts) = ([:], [:], [])
        life = -1
        settings.reset()
        erasing = Task { [store, web = tools.web] in
            let next = await store.erase()
            await web.forget()
            if life == -1 { life = next }
        }
    }

    /// The same, back once the file is gone too.
    func erase() async {
        forgetEverything()
        await erasing?.value
    }

    /// The chats without the places where a secret was stopped.
    private var kept: [SavedChat] {
        chats.values.map { chat in
            var chat = chat
            chat.turns.removeAll(where: \.isStopped)
            return chat
        }.filter { !$0.turns.isEmpty }
    }

    private var memory: ChatStore.Memory { .init(chats: kept, facts: facts) }

    private func save() {
        guard life >= 0 else { return }
        Task { [store, memory, life] in await store.save(memory, life: life) }
    }

    // MARK: Secrets

    /// What the app says by itself to a message with a secret in it, or to one that says that the last one was a key. A stopped message leaves its place in the chat, so that going
    /// back counts the same messages as the screen does.
    private func stop(_ text: String, in chat: UUID) -> (words: String, secret: Secret)? {
        var mark: String?, wasOut = false, secret = Secret(key: nil), words = String(localized: "That looks like your seed phrase, so I stopped it here. Nobody has seen it and it wasn't saved. Never type it into a chat, not even this one. If you have already shared it anywhere else, move your money to a new wallet.")
        if OwnWords.holdsSecret(text) { mark = secret.mark } else {
            guard let key = KeyTalk.key(in: text, after: chats[chat]?.turns ?? [], known: keys) else { return nil }
            keys.insert(key)
            secret = Secret(key: key)
            (mark, wasOut) = (KeyTalk.find(in: text) == nil ? nil : KeyTalk.mark, takeOut(key))
            words = wasOut
                ? String(localized: "If that was a private key, somebody may have seen it, because I had already read it as a transaction. It won't be sent or saved again. Move what that wallet holds to a new one.")
                : String(localized: "That looks like a private key, so I stopped it here. Nobody has seen it and it wasn't saved. Never type one into a chat, not even this one. If it's a transaction, send me its link instead.")
        }
        chats[chat, default: SavedChat(id: chat)].turns += [(true, mark ?? text), (false, words)].map { .init(isMine: $0.0, text: $0.1, date: now(), isStopped: mark != nil) }
        if mark == nil || wasOut { save() }
        return (words, secret)
    }

    /// Out of every chat that has it. Whether there was one: then it has been sent before anybody said what it is.
    private func takeOut(_ key: KeyTalk.Key) -> Bool {
        var wasThere = false
        for (id, chat) in chats {
            for (index, turn) in chat.turns.enumerated() {
                // They can have written it in pieces. The agent only ever repeats a whole word, and months of its words are looked through here.
                let texts = turn.isMine ? [turn.text] : ([turn.text] + turn.notes).filter { $0.utf8.split { $0 < 0x21 }.contains { $0.count >= 64 } }
                guard texts.contains(where: { KeyTalk.find(in: $0) == key }) else { continue }
                wasThere = true
                chats[id]!.turns[index].text = turn.isMine ? KeyTalk.mark : KeyTalk.cut(turn.text)
                chats[id]!.turns[index].notes = turn.notes.map(KeyTalk.cut)
            }
        }
        return wasThere
    }

    // MARK: One answer

    private func answer(_ text: String, _ chat: UUID, _ stream: AsyncStream<AgentSignal>.Continuation) async {
        // Before anything else: what opens a wallet is not sent to a model, not looked up in public, and not written to a file either.
        if let (words, secret) = stop(text, in: chat) {
            stream.yield(.hide(secret))
            return _ = stream.yield(.text(words))
        }
        let edit = edits[chat, default: 0]
        chats[chat, default: SavedChat(id: chat)].turns.append(.init(isMine: true, text: text, date: now()))
        chats[chat]!.turns.append(.init(isMine: false, text: "", date: now()))
        save()
        defer { save() }

        async let moves = tools.window.moves()
        let snapshot = await tools.window.snapshot(), past = await moves
        // Before the turns are read: what is still open in them depends on it.
        learn(from: past)
        let turns = Array((chats[chat]?.turns ?? []).dropLast()), fresh = Self.fresh(turns), standing = Self.standing(turns, past)
        var moment = Toolbox.Moment(
            fresh: fresh.map(\.text), all: turns.filter(\.isMine).map(\.text), snapshot: snapshot, moves: past, settings: settings.values, sawOutside: Self.sawOutside(turns), charts: charts[chat] ?? [:],
            offers: fresh.map(\.offer), standing: standing.card, isStandingOpen: standing.isOpen
        )
        var messages = Prompt.messages(.init(moment: moment, facts: facts, turns: turns, now: now()))
        var filter = AnswerFilter(typed: moment.all, names: Dictionary(uniqueKeysWithValues: Toolbox.addressBook(moment).map { ($0.name, $0.address.shortAddress) })), card = CardWords(snapshot?.coins ?? [], standing: standing.isOpen ? standing.card : nil), hasText = false, called = 0, thinks = true

        /// Into the chat, unless it was taken back while this was being written.
        func write(_ change: (inout SavedChat.Turn) -> Void) {
            guard edits[chat, default: 0] == edit, let last = chats[chat]?.turns.indices.last, chats[chat]?.turns[last].isMine == false else { return }
            change(&chats[chat]!.turns[last])
        }
        /// A card about money is on file before it is on the screen, with the older ones it takes the place of. From then on it can be approved, and whenever the app is ended, the file
        /// never has both of them open.
        let newer = NewerCard(after: turns, coins: snapshot?.coins ?? [])
        func add(_ card: AgentCard, _ id: UUID) async -> Bool {
            let replaces = newer.replaced(by: card)
            write { $0.cards.append(.init(id: id, card: card, replaces: replaces.isEmpty ? nil : replaces)) }
            if card.isMoney, life >= 0 { await store.save(memory, life: life) }
            stream.yield(.card(id: id, card, replaces: replaces))
            return !replaces.isEmpty
        }
        func say(_ words: String) {
            guard !words.isEmpty else { return }
            hasText = true
            write { $0.text += words }
            stream.yield(.text(words))
        }

        /// A card is an answer too. The model may put one up without a word.
        var hasCard = false
        for round in 0..<Self.mostRounds {
            // Taken back while this was being worked on.
            guard settings.isAgreed else { return }
            let isLast = round == Self.mostRounds - 1 || called >= Self.mostCalls
            var calls: [ModelCall] = [], words = ""
            do {
                for try await piece in door.ask(ModelAsk(messages: messages, tools: isLast ? [] : Toolbox.specs, thinks: thinks)) {
                    switch piece {
                    case .text(let more):
                        // A second go at talking starts on a line of its own.
                        if words.isEmpty, hasText { say("\n\n") }
                        words += more
                        say(card.take(filter.take(more)))
                    case .call(let call): calls.append(call)
                    }
                }
            } catch {
                if Task.isCancelled { return }
                say(filter.finish())
                stream.yield(.trouble(AgentTrouble(error)))
                return
            }
            if Task.isCancelled { return }
            say(card.take(filter.finish()) + card.finish(isOver: calls.isEmpty || isLast))
            guard !calls.isEmpty, !isLast else {
                if hasText || hasCard { return }
                // All thinking and no answer. Asked once more without the thinking.
                guard thinks, !isLast else { break }
                thinks = false
                continue
            }
            messages.append(ModelMessage(role: .assistant, text: words, calls: calls))
            for (call, result) in await run(Array(calls.prefix(Self.mostCalls - called)), &moment, stream, add) { [self] in Self.standing(Array((chats[chat]?.turns ?? []).prefix(turns.count)), past) } {
                called += 1
                if result.card != nil { hasCard = true }
                messages.append(ModelMessage(role: .tool, text: result.text, callID: call.id))
                if result.isOutside { filter.outside += " " + result.text.lowercased() }
                // Taken back or logged out since: nothing of it stays.
                guard edits[chat, default: 0] == edit else { return }
                if let shown = result.card { card.add(shown, told: result.text) }
                if let chart = result.chart { charts[chat, default: [:]][chart.name] = chart }
                if let drawn = result.drawn { write { turn in Self.keep(drawn.drawings, on: drawn.card, &turn) } }
                if let fact = result.fact, !facts.contains(fact) { facts = Array((facts + [fact]).suffix(ChatStore.mostFacts)) }
                write { turn in
                    turn.notes.append("\(call.name): \(result.text)")
                    if result.isOutside { turn.readOutside = true }
                }
            }
            // Each call needs an answer, also one that was too many.
            for call in calls where !messages.contains(where: { $0.callID == call.id }) { messages.append(ModelMessage(role: .tool, text: "Not run: too many calls for one answer. Answer with what you have.", callID: call.id)) }
            if Task.isCancelled { return }
        }
        if !hasText, !hasCard { stream.yield(.trouble(.busy)) }
    }

    /// Runs what the model asked for. Looking things up happens side by side. Cards and drawings come one after the other,
    /// because each has to know about the one before.
    private func run(
        _ calls: [ModelCall], _ moment: inout Toolbox.Moment, _ stream: AsyncStream<AgentSignal>.Continuation, _ add: @MainActor (AgentCard, UUID) async -> Bool,
        standing: @MainActor () -> (card: AgentCard?, isOpen: Bool)
    ) async -> [(ModelCall, Toolbox.Result)] {
        let lookups = Set(["price", "chart", "explain", "address", "news", "balance", "activity"]), calls = calls.map(Toolbox.settled)
        var steps: [Int: UUID] = [:], results: [Int: Toolbox.Result] = [:]
        func begin(_ index: Int) {
            let title = Toolbox.title(calls[index].name), step = UUID()
            steps[index] = step
            stream.yield(.began(id: step, title: title.now, past: title.past))
        }
        func end(_ index: Int, _ result: Toolbox.Result) async {
            var result = result
            // Two charts asked for at once would both be called chart1.
            if calls[index].name == "chart", let chart = result.chart, moment.charts[chart.name] != nil {
                let name = "chart\(moment.charts.count + 1)"
                result.text = result.text.replacing(chart.name + " is on", with: name + " is on")
                result.chart = .init(card: chart.card, name: name, ask: chart.ask, candles: chart.candles, facts: chart.facts)
            }
            results[index] = result
            if let chart = result.chart { moment.charts[chart.name] = chart }
            if result.isOutside { moment.sawOutside = true }
            if let step = steps[index] { stream.yield(.finished(id: step, detail: result.detail, missed: Toolbox.missed(calls[index].name, result))) }
            if let card = result.card {
                if await add(card, result.cardID) { results[index]?.text += " It takes the place of the card before, which is closed now." }
                moment.cards.append(card)
            }
            if let drawn = result.drawn { stream.yield(.draw(on: drawn.card, drawn.drawings)) }
        }
        let now = moment, tools = tools
        await withTaskGroup(of: (Int, Toolbox.Result).self) { group in
            for (index, call) in calls.enumerated() where lookups.contains(call.name) {
                begin(index)
                group.addTask { (index, await tools.run(call, now)) }
            }
            for await (index, result) in group where !Task.isCancelled { await end(index, result) }
        }
        for (index, call) in calls.enumerated() where !lookups.contains(call.name) && !Task.isCancelled {
            begin(index)
            // As it is now. They can have changed it by hand while the model was thinking.
            (moment.standing, moment.isStandingOpen) = standing()
            await end(index, await tools.run(call, moment))
        }
        return calls.indices.compactMap { index in results[index].map { (calls[index], $0) } }
    }

    /// New drawings on a chart that was shown in this same answer belong to its saved card.
    private static func keep(_ drawings: [ChartDrawing], on card: UUID, _ turn: inout SavedChat.Turn) {
        guard let index = turn.cards.firstIndex(where: { $0.id == card }), case .chart(var ask) = turn.cards[index].card else { return }
        ask.drawings = drawings
        turn.cards[index].card = .chart(ask)
    }

    // MARK: What counts as new

    /// Their messages since the last card about money, each with what the agent said right before it. One wish makes one card, so an old one can't be used again,
    /// and an answer that came with a card about money is settled on that card.
    nonisolated static func fresh(_ turns: [SavedChat.Turn]) -> [(text: String, offer: String?)] {
        let start = turns.lastIndex { $0.cards.contains(where: \.card.isMoney) }.map { $0 + 1 } ?? 0
        return turns.indices[start...].filter { turns[$0].isMine }.suffix(6).map { (turns[$0].text, $0 > start && !turns[$0 - 1].isMine ? turns[$0 - 1].text : nil) }
    }

    /// The last card about money, as they see it now, if it came alone and they didn't approve it. "Make it 30" is about that one. Where a part of it got through, only the rest is left of it.
    nonisolated static func standing(_ turns: [SavedChat.Turn], _ moves: [WalletActivity]) -> (card: AgentCard?, isOpen: Bool) {
        let cards = turns.last { $0.cards.contains(where: \.card.isMoney) }?.cards.filter(\.card.isMoney) ?? [], isOpen = cards.contains { $0.outcome == nil || $0.outcome == .failed }
        guard cards.count == 1 else { return (nil, isOpen) }
        if case .approved = cards[0].outcome { return (nil, false) }
        // What came back is this phone's own to say. A move from another device could name any amount here.
        let rest = moves.first { !$0.isElsewhere && $0.card == cards[0].id }?.rest
        let card: AgentCard = switch cards[0].card {
        case .send(var draft): { draft.amount = rest ?? draft.amount; return .send(draft) }()
        case .swap(var draft): { draft.pay = rest ?? draft.pay; return .swap(draft) }()
        default: cards[0].card
        }
        return (card, isOpen && rest == nil)
    }

    /// Whether anything in front of the model was written by strangers.
    nonisolated static func sawOutside(_ turns: [SavedChat.Turn]) -> Bool { turns.suffix(Prompt.mostTurns * 2).contains(where: \.readOutside) }
}

extension AgentTrouble {
    init(_ error: any Error) {
        self = switch error {
        case DoorProblem.offline, is HTTP.NoAnswer: .offline
        case DoorProblem.dailyLimit(let until): .dailyLimit(until: until)
        case DoorProblem.notPrivate: .notPrivate
        default: .busy
        }
    }
}
