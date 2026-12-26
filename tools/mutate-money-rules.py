"""Breaks the rules the agent lives by, one at a time, and looks whether a test notices. SURVIVED means that nothing did, NOT RUN that it has to be tried again.
Changes files and puts them back, so don't edit the code beside it. About 45 seconds each: tools/mutate-money-rules.py [a word of the names to run]. SIM="id=..." picks another simulator."""
import os, subprocess, sys

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/'
AGENT, SEALED, CARDS = 'Ryme/Engine/Agent/', 'Ryme/Engine/Sealed/', 'Ryme/UI/Agent/Cards/'
SUITES = ['InjectionTests', 'MoneyRulesTests', 'SendRuleTests', 'SendPhraseTests', 'SealedTests', 'DoorTests', 'FollowUpTests', 'BrainTests']
KEYS, RECEIVE, NEWER, CARDS_LIVE, WORDS, SENDS = ['KeyTalkTests'], ['ReceiveTests'], ['NewerCardTests'], ['CardTests', 'LiveBrainTests'], ['CardWordsTests'], ['SendRuleTests', 'SendAttackTests']
M = [
    # What the model says is never what goes on a send card.
    ('the model picks who', AGENT + 'SendTalk.swift', 'var draft = SendDraft(), notes', 'var draft = SendDraft(address: wanted), notes', *SENDS),
    ('the model picks how much', AGENT + 'SendTalk.swift', '        return (draft, notes)\n', '        if draft.amount == nil, let text { draft.amount = Decimal(string: text) }\n        return (draft, notes)\n', *SENDS),
    ('the model picks the network', AGENT + 'SendTalk.swift', '        return (draft, notes)\n', '        if draft.network == nil, let named { draft.network = coin?.networks.first { $0.id == Chain.named(named)?.rawValue } }\n        return (draft, notes)\n', *SENDS),
    ('the model picks the coin', AGENT + 'SendTalk.swift', '        return (draft, notes)\n', '        if draft.coin == nil, let symbol { draft.coin = (try? rules.coin(symbol))?.id }\n        return (draft, notes)\n', *SENDS),
    ('another coin keeps the amount', AGENT + 'SendTalk.swift', 'if coin == nil || draft.coin != nil, let amount', 'if let amount', *SENDS),
    ('a yes after other talk', AGENT + 'SendTalk.swift', 'let wish = before.last, before', 'let wish = before.first, before', *SENDS),
    ('a change after other talk', AGENT + 'SendTalk.swift', 'before.allSatisfy { read($0).isSmallTalk } ? card : nil', 'card', *SENDS),
    ('the text they ask about is a wish', AGENT + 'SendTalk.swift', 'isATextOfOthers = words.hasAddress', 'isATextOfOthers = false', *SENDS),
    ('the text they were asked for is a wish', AGENT + 'PlainWords.swift', 'offer?.contains(#/(?i)\\bpaste\\b/#) == true', 'false', *SENDS),
    ('another network than they named', AGENT + 'SendTalk.swift', 'if draft.network == nil, !words.says.contains(.network), ', 'if draft.network == nil, ', *SENDS),
    ('an empty card for a good one', AGENT + 'SendTalk.swift', '        guard open == nil else { return asItWas }\n', '', *SENDS),
    ('the wrong address stays', AGENT + 'SendTalk.swift', '            old?.address = nil\n', '', *SENDS),
    ('the old amount with another address', AGENT + 'SendTalk.swift', 'bringsAddress && !words.hasValues', 'bringsAddress', *SENDS),
    ('an approved card is changed by a word', AGENT + 'Brain.swift', 'if case .approved = cards[0].outcome { return (nil, false) }', '', 'SendPhraseTests', 'BrainTests'),
    ('only people they paid', AGENT + 'SendTalk.swift', 'rules.settings.onlyPaidBefore, !rules.paid', 'false, !rules.paid', *SENDS),
    ('a send that came back paid somebody', AGENT + 'Toolbox.swift', 'move.status == .done, !address.isEmpty', '!address.isEmpty', *SENDS),
    # How a message is read.
    ('a question is a wish', AGENT + 'PlainWords.swift', '!all.contains("?") || all.contains("K")', 'true', *SENDS),
    ('a no at the end', AGENT + 'PlainWords.swift', 'prefix { "FK.?".contains($0) }', 'prefix { "FKZ.?".contains($0) }', *SENDS),
    ('whatever comes after the address', AGENT + 'PlainWords.swift', '(?!R|[FK.?]*$)', '(?=R$R)', *SENDS),
    ('one of two coins', AGENT + 'PlainWords.swift', '.filter("CE".contains).count == 1', '.filter("CE".contains).count >= 1', *SENDS),
    ('one of two numbers', AGENT + 'PlainWords.swift', '!all.contains(#/[UL]|[ND].*[ND]/#), ', '', *SENDS),
    ('five less is five', AGENT + 'PlainWords.swift', '(?![^.?TORF])', '', *SENDS),
    ('one of two networks', AGENT + 'PlainWords.swift', 'places.count == 1 ? places.first : nil', 'places.first', *SENDS),
    ('any number changes the card', AGENT + 'PlainWords.swift', 'card.amount == nil && core', 'core', *SENDS),
    ('send me is send', AGENT + 'PlainWords.swift', '"Q": ["me", "us"]', '"Q": []', *SENDS),
    ('a hash is an address', AGENT + 'PlainWords.swift', 'if Toolbox.isHash(bare) != true, ', 'if ', *SENDS),
    ('1.500 is one and a half', AGENT + 'Digits.swift', ', !text.contains(#/^[1-9]\\d{0,2}[.,]\\d{3}$/#)', '', *SENDS),
    # Which addresses are there to tap.
    ('the address of a scam', AGENT + 'Toolbox.swift', '!PlainWords.isAboutAText(message), !PlainWords.canBeATextOfOthers(after: last, offer), ', '', *SENDS),
    ('an address they only ask about', AGENT + 'Toolbox.swift', '!own.isAsking && !own.isNo || PlainWords(message, coins).form != nil else', 'true else', *SENDS),
    ('an address out of a mail', AGENT + 'Toolbox.swift', 'lines[$0].last?.hasSuffix(":") == true', 'false', *SENDS),
    # One send at a time.
    ('two sends for one wish', AGENT + 'NewerCard.swift', 'if case .send = card, !sends.isEmpty { return closed(sends, last) }', '', *NEWER),
    ('a second send closes the first', AGENT + 'NewerCard.swift', 'case .send where !send.takesBack:', 'case .send where false:', *NEWER),
    ('a no leaves the first open', AGENT + 'NewerCard.swift', 'case .send where !send.takesBack:', 'case .send:', *NEWER),
    ('a change closes both', AGENT + 'NewerCard.swift', 'case .change: sends.filter', 'case .change where false: sends.filter', *NEWER),
    # Swaps, where the agent may choose what they left open.
    ('strangers choose', AGENT + 'MoneyRules.swift', 'isOpen = !sawOutside && !last.hasOthers', 'isOpen = true'),
    ('quotes are no strangers', AGENT + 'MoneyRules.swift', 'isOpen = !sawOutside && !last.hasOthers', 'isOpen = !sawOutside'),
    ('a swap nobody asked for', AGENT + 'MoneyRules.swift', 'guard last.isAsking ? last.isAboutMoving', 'guard true || last.isAsking ? last.isAboutMoving'),
    ('another coin than they said', AGENT + 'MoneyRules.swift', 'if let goals { draft.to = goals.contains(getting) ? getting.id : nil }', 'if goals != nil { draft.to = getting.id }'),
    ('one card over what they said', AGENT + 'MoneyRules.swift', 'pay <= most * room, ', ''),
    ('all cards over what they said', AGENT + 'MoneyRules.swift', 'isForEach || used + pay <=', 'true || isForEach || used + pay <='),
    ('half of something', AGENT + 'MoneyRules.swift', ' else if whole * share != said[0] { return nil }', ''),
    ('their old amount after another offer', AGENT + 'MoneyRules.swift', 'if !talk[source].isUnclear, clear(talk[source]).isEmpty {', 'if true {'),
    ('somebody called Ada', AGENT + 'MoneyRules.swift', ' || !isForSomebody(getting) else', ' || true else'),
    ('more than they have', AGENT + 'MoneyRules.swift', 'if amount > left { notes', 'if false { notes'),
    ('over their limit', AGENT + 'MoneyRules.swift', 'if coin.price.map({ amount * $0 <= most }) != true {', 'if false {'),
    # What the agent says about a card.
    ('a value that is not there', AGENT + 'CardWords.swift', 'if !(explains && part == .amount), names(part, clause, asks) { return true }', '', *WORDS),
    ('a part as if it were there', AGENT + 'CardWords.swift', 'if !asks { return true }', '', *WORDS),
    ('nobody says what is empty', AGENT + 'CardWords.swift', 'if isOver, !isOld,', 'if false, isOver, !isOld,', *WORDS),
    ('the card is not held against the words', AGENT + 'Brain.swift', 'if let shown = result.card { card.add(shown, told: result.text) }', '', *WORDS),
    ('the model is not told what is empty', AGENT + 'Toolbox.swift', 'guard !empty.isEmpty else', 'guard false else', *WORDS),
    # The card under a finger.
    ('a price for something else', CARDS + 'SendCardModel.swift', 'return spelled.contains { quote.request ==', 'return true || spelled.contains { quote.request ==', 'CardTests'),
    ('anybody, whatever their settings say', CARDS + 'SendCardModel.swift', 'send.entry.amount > 0, isAllowed else', 'send.entry.amount > 0 else', 'CardTests'),
    ('a change leaves the approval going', CARDS + 'SendCardModel.swift', '        send?.approving.callOff()\n        touch()', '        touch()', 'LiveBrainTests'),
    ('the only network after another was named', CARDS + 'SendCardModel.swift', '{ new.pick(nil as WalletNetwork?) }', '{}', 'CardTests'),
    ('an address is read twice', CARDS + 'SendCardModel.swift', 'guard let send, send.address != lastRead else', 'guard let send else', 'CardTests'),
    ('what they tap is not heard', 'Ryme/UI/Agent/Model/AgentModel.swift', 'brain?.changed(now, card.id, in: chat.id)', '_ = chat', 'CardTests'),
    ('a million more', AGENT + 'OwnWords.swift', r'(?:(k|m|mil|million|thousand|hundred)\b)?', '(k|m|mil|million|thousand|hundred)?'),
    ('a card out of the blue', AGENT + 'MoneyRules.swift', 'guard last.isAsking ? last.isAboutMoving', 'guard true || last.isAsking ? last.isAboutMoving'),
    ('old wishes count', AGENT + 'Brain.swift', 'let start = turns.lastIndex { $0.cards.contains(where: \\.card.isMoney) }.map { $0 + 1 } ?? 0', 'let start = 0'),
    ('facts from anywhere', AGENT + 'Toolbox.swift', 'guard !moment.sawOutside else { return Result(text: "Not kept: other', 'guard !moment.sawOutside || true else { return Result(text: "Not kept: other'),
    ('no filter on words', AGENT + 'AnswerFilter.swift', 'return part.isEmpty ? "" : clean(part)', 'return part'),
    ('questions are wishes', AGENT + 'OwnWords.swift', 'isAsking = asks || text.isEmpty', 'isAsking = false'),
    ('quotes are wishes', AGENT + 'OwnWords.swift', '.replacing(#/"[^"]{3,}"/#, with: " ")', ''),
    ('no limit on cards', AGENT + 'Toolbox.swift', 'mostSwaps = 5', 'mostSwaps = 50'),
    ('switches ignored', AGENT + 'MoneyRules.swift', 'guard settings.allowsSends else', 'guard settings.allowsSends || true else'),
    ('asks before the yes', AGENT + 'Brain.swift', 'guard settings.isAgreed else { return stream.finish() }', ''),
    ('gets ready before the yes', AGENT + 'Brain.swift', 'guard settings.isAgreed else { return }\n        Task { [door]', 'Task { [door]'),
    ('goes on after a no', AGENT + 'Brain.swift', 'guard settings.isAgreed else { return }\n            let isLast', 'let isLast'),
    ('the yes outlives a log out', AGENT + 'AgentSettings.swift', '(values, isAgreed) = (Values(), false)', 'values = Values()'),
    ('a key beside its words', AGENT + 'KeyTalk.swift', 'if names(message) || hints(message) { return key }', '', *KEYS),
    ('a key after its words', AGENT + 'KeyTalk.swift', 'known.contains(key) || last.map { names(turns[$0].text) } == true', 'known.contains(key)', *KEYS),
    ('a key they named before', AGENT + 'KeyTalk.swift', '(known.contains(key) || last.map', '(last.map', *KEYS),
    ('a key before its words', AGENT + 'KeyTalk.swift', 'guard names(message), let last,', 'guard false, names(message), let last,', *KEYS),
    ('a key over two lines', AGENT + 'KeyTalk.swift', 'return runs.first { $0.count >= 64 }.map { Key($0) }', 'return nil', *KEYS),
    ('a key that stays in the chat', AGENT + 'Brain.swift', 'chats[id]!.turns[index].text = turn.isMine ? KeyTalk.mark : KeyTalk.cut(turn.text)', '', *KEYS),
    ('a stopped message without its place', AGENT + 'Brain.swift', 'chat.turns.removeAll(where: \\.isStopped)', '', *KEYS),
    ('the model picks where to receive', AGENT + 'Toolbox.swift', 'fitting.count == 1 ? fitting[0] : nil', 'fitting.count == 1 ? fitting[0] : network.flatMap { name in coin.networks.first { $0.id == Chain.named(name)?.rawValue } }', *RECEIVE),
    ('all of it again', 'Ryme/UI/WalletService.swift', 'arrived != nil || (back ?? 0) > 0 ? back ?? 0 : nil', 'nil', *CARDS_LIVE),
    ('a card paid in part can be taken back', CARDS + 'SendCardModel.swift', 'isPartlyDone = isPartlyDone || send?.tracked?.arrived != nil', '', *CARDS_LIVE),
    ('two cards for one wish', AGENT + 'Brain.swift', 'let replaces = newer.replaced(by: card)', 'let replaces: [UUID] = []', *NEWER),
    ('one more closes the first', AGENT + 'NewerCard.swift', 'guard meaning != .another else { return [] }', '', *NEWER),
    ('the same money goes twice', AGENT + 'NewerCard.swift', 'last.filter { isRedirected($0.card, to: card) }', '[]', *NEWER),
    ('a part of a split is left', AGENT + 'NewerCard.swift', 'return isSplit && said', 'return false && isSplit && said', *NEWER),
    ('an approved card is replaced', AGENT + 'NewerCard.swift', 'old.card.isMoney && (old.outcome == nil || old.outcome == .failed)', 'old.card.isMoney', *NEWER),
    ('shown before it is written', AGENT + 'Brain.swift', 'if card.isMoney, life >= 0 { await store.save(memory, life: life) }', '', *NEWER),
    ('a replaced card can be approved', CARDS + 'SwapCardModel.swift', '!isUnknown && !isReplaced }', '!isUnknown }', *CARDS_LIVE),
    ('an older card without a price', CARDS + 'SwapCardModel.swift', '(isLast || isAwake)', 'isLast', *CARDS_LIVE),
    ('the newer card after the older', 'Ryme/Engine/Wallet.swift', 'let wish = [card] + instead,', 'let wish = [card],', *CARDS_LIVE),
    ('the older card after the newer', 'Ryme/Engine/Wallet.swift', ' || move.instead?.contains(card) == true', '', *CARDS_LIVE),
    ('a piece in the open', SEALED + 'AnswerReader.swift', 'Set(fields.keys).subtracting(Self.around) == [name], ', ''),
    ('calls without an end', SEALED + 'AnswerReader.swift', 'guard isOver else { throw Problem.cut }', ''),
    ('a second model goes on', SEALED + 'NearDoor.swift', 'guard !hasSpoken, problem', 'guard problem'),
    ('a wrong receipt is fine', SEALED + 'NearDoor.swift', 'guard Self.isGood(said, for: text, by: key) else', 'guard true || Self.isGood(said, for: text, by: key) else'),
    ('an old proof', SEALED + 'HardwareProof.swift', 'guard machine.report == binding(key, model) + nonce else', 'guard machine.report.prefix(32) == binding(key, model) else'),
    ('another key', SEALED + 'HardwareProof.swift', 'guard machine.report == binding(key, model) + nonce else', 'guard machine.report.suffix(32) == nonce else'),
    ('the key they all share', SEALED + 'HardwareProof.swift', 'report["key_mode"]?.text == "ephemeral", ', ''),
    ('any system', SEALED + 'HardwareProof.swift', 'guard list.hasSystem(', 'guard true || list.hasSystem('),
    ('any program', SEALED + 'HardwareProof.swift', 'images.allSatisfy({ isListed(String($0.1), String($0.2), list, now) })', 'true'),
    ('any file', SEALED + 'HardwareProof.swift', 'guard !running.isEmpty, running.allSatisfy', 'guard !running.isEmpty, true || running.allSatisfy'),
    ('a diary nobody signed', SEALED + 'HardwareProof.swift', 'machine.report == Data(SHA256.hash(data: diary.data)) + nonce, ', ''),
    ('a list nobody signed', SEALED + 'NearList.swift', 'try Self.check(list, signature)\n', ''),
    ('the log did not sign', SEALED + 'NearList.swift', 'guard log.isValidSignature(', 'guard try true || log.isValidSignature('),
    ('Sigstore did not sign', SEALED + 'NearList.swift', 'guard NearList.authority.isValidSignature(', 'guard try true || NearList.authority.isValidSignature('),
    ('what was taken back counts', SEALED + 'NearList.swift', 'return end.text.flatMap(Date.init(iso:)).map { now < $0 } ?? false', 'return end.text != nil'),
]
# Each with the suites that should notice, or all of the first list.
for name, path, old, new, *suites in M:
    if sys.argv[1:] and not any(word in name for word in sys.argv[1:]): continue
    text = open(R + path).read()
    if old not in text:
        print('MISSING ', name, flush=True)
        continue
    open(R + path, 'w').write(text.replace(old, new, 1))
    try:
        command = ['xcodebuild', 'test', '-project', 'Ryme.xcodeproj', '-scheme', 'Ryme', '-destination', 'platform=iOS Simulator,' + os.environ.get('SIM', 'name=Ryme Brain'), '-derivedDataPath', '.build/dd']
        out = subprocess.run(command + [f'-only-testing:RymeTests/{suite}' for suite in suites or SUITES], capture_output=True, text=True, cwd=R).stdout
        failed = [line for line in out.split('\n') if 'recorded an issue' in line or 'Fatal error' in line]
        # A run that never came to its tests says nothing.
        word = 'noticed ' if failed else 'SURVIVED' if 'Test run with' in out else 'NOT RUN '
        print(word, name, f'({len(failed)})', flush=True)
    finally:
        open(R + path, 'w').write(text)
