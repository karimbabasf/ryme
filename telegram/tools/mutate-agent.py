"""Breaks the agent's rules one at a time and looks whether a test notices. The twin of tools/mutate-money-rules.py at the root, for src/agent.
Nothing is written into src: tools/mutant.config.mjs hands vitest the broken copy of one file while it loads that file, so others can test beside it.

  python3 -I tools/mutate-agent.py [-j 3] [a word of the names, or a part A B C D, to run]

noticed: a test went red, or a test file no longer loads. SURVIVED: none did. NOT RUN: no test ran, or it took over 5 minutes. MISSING: the line is not there any more.
Exits 1 unless every row it ran was noticed."""
import os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

T = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/'
CONFIG = T + 'tools/mutant.config.mjs'
SENDS = ['send', 'send-attack', 'send-talks']
WEB = ['web', 'chains', 'market', 'news', 'hostile']
SEALED = ['sealed', 'door', 'certificates', 'quote', 'near-list', 'papers']

# (part, name, file in src/agent, what is there, what it becomes, the tests in test/agent that must notice). Where two lines guard one rule, both go: "a ## b".
M = [
    # Part A: SendTalk, PlainWords, Digits, OwnWords, MoneyRules, CardWords, and what they lean on.
    # What the model says is never what goes on a send card.
    ('A', 'the model picks who', 'send-talk.ts', 'let to: string | null = null;', 'let to: string | null = wanted;', SENDS),
    ('A', 'the model picks how much', 'send-talk.ts', 'amount: sized, known: []', 'amount: sized ?? (text !== null && /^\\d+(?:\\.\\d+)?$/.test(text) ? { units: BigInt(text.replace(".", "")), scale: (text.split(".")[1] ?? "").length } : null), known: []', SENDS),
    ('A', 'the model picks the network', 'send-talk.ts', 'network: over, address: to', 'network: over ?? (named ? (onCoin(coin, chainNamed(named) ?? "") ?? null) : null), address: to', SENDS),
    ('A', 'the model picks the coin', 'send-talk.ts', 'coin: sends?.id ?? null, network', 'coin: sends?.id ?? (symbol ? (rules.find(symbol)?.id ?? null) : null), network', SENDS),
    ('A', 'another coin keeps the amount', 'send-talk.ts', '(coin === null || sends) && amount ?', 'amount ?', SENDS),
    ('A', 'a yes after other talk', 'send-talk.ts', 'const wish = before.at(-1);', 'const wish = before[0];', SENDS),
    ('A', 'a change after other talk', 'send-talk.ts', 'before.every((message) => read(message).isSmallTalk) ? card : null', 'card', SENDS),
    ('A', 'the text they ask about is a wish', 'send-talk.ts', 'this.isATextOfOthers = words.hasAddress', 'this.isATextOfOthers = false', SENDS),
    ('A', 'the text they were asked for is a wish', 'plain-words.ts', 'has(offer, re`(?i)\\bpaste\\b`) && !has(offer, re`(?i)\\baddress`)', 'false', SENDS),
    ('A', 'another network than they named', 'send-talk.ts', 'if (!over && !words.says.has("network") && (', 'if (!over && (', SENDS),
    ('A', 'an empty card for a good one', 'send-talk.ts', '    if (this.standing) return this.asItWas;\n', '', SENDS),
    ('A', 'the wrong address stays', 'send-talk.ts', 'old = { ...old, address: null, network:', 'old = { ...old, network:', SENDS),
    ('A', 'the old amount with another address', 'send-talk.ts', '(this.bringsAddress && !words.hasValues)', 'this.bringsAddress', SENDS),
    ('A', 'only people they paid', 'send-talk.ts', 'if (facts.limits.onlyKnownPeople && !facts.paid', 'if (false && !facts.paid', SENDS),
    ('A', 'a send that came back paid somebody', 'toolbox.ts', 'status.kind === "done" && what.to !== ""', 'what.to !== ""', SENDS),
    # How a message is read.
    ('A', 'a question is a wish', 'plain-words.ts', 'if (core === "" || (all.includes("?") && !all.includes("K"))) return;', 'if (core === "") return;', SENDS),
    ('A', 'a no at the end', 'plain-words.ts', '"FK.?".includes(codes[', '"FKZ.?".includes(codes[', SENDS),
    ('A', 'whatever comes after the address', 'plain-words.ts', '(?!R|[FK.?]*$)', '(?=R$R)', SENDS),
    ('A', 'one of two coins', 'plain-words.ts', '.replace(/[^CE]/g, "").length === 1', '.replace(/[^CE]/g, "").length >= 1', SENDS),
    ('A', 'one of two numbers', 'plain-words.ts', '!/[UL]|[ND].*[ND]/.test(all) && ', '', SENDS),
    ('A', 'five less is five', 'plain-words.ts', '(?![^.?TORF])', '', SENDS),
    ('A', 'one of two networks', 'plain-words.ts', 'places.size === 1 ? [...places][0]! : null', '[...places][0]!', SENDS),
    ('A', 'any number changes the card', 'plain-words.ts', '(card.amount === null && amountAlone.test(core))', 'amountAlone.test(core)', SENDS),
    ('A', 'send me is send', 'plain-words.ts', 'Q: "me|us"', 'Q: "nobody says this"', SENDS),
    ('A', 'a hash is an address', 'plain-words.ts', 'if (isHash(bare) !== true && networks(bare).length > 0)', 'if (networks(bare).length > 0)', SENDS),
    ('A', '1.500 is one and a half', 'digits.ts', ' && !/^[1-9]\\d{0,2}[.,]\\d{3}$/.test(text)', '', ['send', 'send-attack', 'send-talks', 'money-rules']),
    # Which addresses are there to tap. Toolbox.given in Swift.
    ('A', 'the address of a scam', 'written.ts', '  if (isAboutAText(message) || canBeATextOfOthers(last, offer)) return [];\n', '', SENDS),
    ('A', 'an address they only ask about', 'written.ts', '  if ((own.isAsking || own.isNo) && new PlainWords(message, coins, networks).form === null) return [];\n', '', SENDS),
    ('A', 'an address out of a mail', 'written.ts', 'line.at(-1)?.endsWith(":") === true', 'false', SENDS),
    # Swaps, where the agent may choose what they left open.
    ('A', 'strangers choose', 'money-rules.ts', 'isOpen = !facts.sawOutside && !last.hasOthers', 'isOpen = true', 'money-rules'),
    ('A', 'quotes are no strangers', 'money-rules.ts', 'isOpen = !facts.sawOutside && !last.hasOthers', 'isOpen = !facts.sawOutside', 'money-rules'),
    ('A', 'a swap nobody asked for', 'money-rules.ts', 'if (!isWish) throw', 'if (false) throw', 'money-rules'),
    ('A', 'another coin than they said', 'money-rules.ts', 'if (goals) goal = goals.includes(getting) ? getting : null;', 'if (goals) goal = getting;', 'money-rules'),
    ('A', 'one card over what they said', 'money-rules.ts', 'isMore(pay, times(top, room)) || ', '', 'money-rules'),
    ('A', 'all cards over what they said', 'money-rules.ts', '(!isForEach && isMore(sum([used, pay]), times(sum(amounts), room)))', 'false', 'money-rules'),
    ('A', 'half of something', 'money-rules.ts', '      else if (whole && !same(times(whole, share.value), amounts[0]!)) return null;\n', '', 'money-rules'),
    ('A', 'their old amount after another offer', 'money-rules.ts', 'if (!speaks(talk[source]!)) {', 'if (true) {', 'money-rules'),
    ('A', 'somebody called Ada', 'money-rules.ts', '&& this.isForSomebody(getting)) {', '&& false) {', 'money-rules'),
    ('A', 'more than they have', 'money-rules.ts', 'if (isMore(value, left)) {', 'if (false) {', ['money-rules', 'send', 'send-attack', 'send-talks']),
    ('A', 'over their limit', 'money-rules.ts', 'if (limit !== null && (coin.price === null || isMore(times(value, ofNumber(coin.price)), num(limit)))) {', 'if (false) {', ['money-rules', 'send', 'send-attack', 'send-talks']),
    ('A', 'switches ignored', 'money-rules.ts', 'if (!this.facts.limits.maySend) throw', 'if (false) throw', SENDS),
    ('A', 'swaps switched off ignored', 'money-rules.ts', 'if (!facts.limits.maySwap) throw', 'if (false) throw', 'money-rules'),
    # All of it, when they named what pays and no amount ("swap my ETH to SOL").
    ('A', 'strangers fill in all of it', 'money-rules.ts', 'return isOpen && (isMore(everything, wanted) || (isNamed && same(wanted, left)))', 'return (isOpen && isMore(everything, wanted)) || (isNamed && same(wanted, left))', 'money-rules'),
    ('A', 'buy sol is all of it', 'money-rules.ts', 'isNamed = named?.length === 1 && named[0] === heard', 'isNamed = true', 'money-rules'),
    ('A', 'the agent names what pays', 'money-rules.ts', 'talk.filter((words) => words !== offer).map(', 'talk.map(', 'money-rules'),
    ('A', 'a send gets all nobody wrote', 'send-talk.ts', '{ kind: "coins", value: ofAmount(old.amount) } : null;', '{ kind: "coins", value: ofAmount(old.amount) } : text !== null && sends ? { kind: "share", value: num(1) } : null;', SENDS),
    ('A', 'more than all of it is all of it', 'money-rules.ts', 'isMore(amount.value, num(1)) ? times(ofAmount(coin.balance), amount.value) :', 'isMore(amount.value, num(1)) ? everything :', 'money-rules'),
    ('A', 'a share is rounded up', '../amount.ts', 'return { units: (of.units * share.n * 10n ** BigInt(decimals)) / (share.d * 10n ** BigInt(of.scale)), scale: decimals };', 'const d = share.d * 10n ** BigInt(of.scale); return { units: (of.units * share.n * 10n ** BigInt(decimals) + d - 1n) / d, scale: decimals };', 'money-rules'),
    ('A', 'a million more', 'own-words.ts', '(?:(k|m|mil|million|thousand|hundred)\\b)?', '(k|m|mil|million|thousand|hundred)?', ['money-rules', 'send', 'send-attack', 'send-talks']),
    ('A', 'questions are wishes', 'own-words.ts', 'return new OwnWords(text, asks || text === "",', 'return new OwnWords(text, false,', ['money-rules', 'send', 'send-attack', 'send-talks']),
    ('A', 'quotes are wishes', 'own-words.ts', 'quote = re`"[^"]{3,}"`', 'quote = re`(?!)`', ['money-rules', 'send', 'send-attack', 'send-talks']),
    # What the agent says about a card.
    ('A', 'a value that is not there', 'card-words.ts', '        if (!(explains && part === "amount") && this.names(part, clause, asks)) return true;\n', '', 'card-words'),
    ('A', 'a part as if it were there', 'card-words.ts', '        if (!asks) return true;\n', '', 'card-words'),
    ('A', 'nobody says what is empty', 'card-words.ts', 'if (isOver && !this.isOld &&', 'if (false && isOver && !this.isOld &&', 'card-words'),
    # Not in the Swift list: what only the web wallet has, and what this port fixed.
    ('A', 'the other TON spelling is somebody else', 'cards.ts', 'return raw[0] !== null && raw[0] === raw[1];', 'return false;', SENDS),
    ('A', "GRAM can't leave over TON", 'cards.ts', 'canSend: id === "ton" || paysOut(id)', 'canSend: paysOut(id)', SENDS),
    ('A', 'all of GRAM is its balance', 'send-talk.ts', 'return isAll(one) && coin ? ofAmount(coin.spendable) : null;', 'return isAll(one) && coin ? ofAmount(coin.balance) : null;', SENDS),
    ('A', 'a keycap five is a five', 'own-words.ts', ' || has(plain, joinedOn)', '', ['pattern', 'money-rules']),
    ('A', 'a secret in other capitals', 'own-words.ts', 'message.normalize("NFKC").toLowerCase()', 'message.normalize("NFKC")', 'money-rules'),
    ('A', 'a third of the words are a secret', 'own-words.ts', 'if (run >= 12) return true;', 'if (run >= 13) return true;', 'money-rules'),
    # Part B: web, chains, market, news.
    ('B', 'closed list of hosts', 'web.ts', 'if (!pace) throw new WebTrouble("notListed");', 'if (!pace) return (await this.http({ url: address, method: "GET", body: null, timeout })).body;', WEB),
    ('B', 'host read loosely', 'web.ts', '([a-z0-9.-]+)(?=\\/|$)/', '([a-z0-9.-]+)/', WEB),
    ('B', 'pace per host', 'web.ts', '      if (left >= 1) return;', '      return;', WEB),
    ('B', 'nobody waits long', 'web.ts', 'if (wait > mostWait) throw new WebTrouble("busy");', '', WEB),
    ('B', 'rest after 429', 'web.ts', 'this.slots.set(host, { left: 0, at: this.clock.steady() });', '', WEB),
    ('B', 'size cap', 'web.ts', 'if (answer.body.length > mostBytes) throw new WebTrouble("unreadable");', '', WEB),
    ('B', 'forget', 'web.ts', '    this.kept.clear();', '', WEB),
    ('B', 'redirect', 'web.ts', 'redirect: "error",', 'redirect: "follow",', WEB),
    ('B', 'no price without confidence', 'chains/prices.ts', '(numberAt(row as Json, "confidence") ?? 1) >= 0.5', 'true', WEB),
    ('B', 'price above zero', 'chains/prices.ts', 'price > 0 && ', '', WEB),
    ('B', 'long keys', 'chains/prices.ts', '.filter((key) => spelled(key).length <= 250)', '', WEB),
    ('B', 'pretender', 'chains/scout.ts', 'if (one.isPretender) unknowns', 'if (false) unknowns', WEB),
    ('B', 'twins of letters', 'chains/foreign.ts', 'twins.get(sign) ?? ', '', WEB),
    ('B', 'decimals without an end (scout)', 'chains/scout.ts', 'one != null && one >= 0 && one <= 64', 'one != null', WEB),
    ('B', 'decimals of an EVM token', 'chains/evm.ts', 'places !== null && places <= 36n', 'places !== null', WEB),
    ('B', 'wide digits', 'chains/json.ts', '/^0x[0-9a-fA-F]{0,64}$/', '/^0x[0-9a-fA-F\\uFF10-\\uFF19]*$/', WEB),
    ('B', 'block before the first', 'chains/evm.ts', 'if (height === null || height <= 0n) return null;', 'if (height === null) return null; if (height === 0n) throw new Error();', WEB),
    ('B', 'wild clock', 'chains/json.ts', 'seconds > 0 && seconds < 4_200_000_000', 'true', WEB),
    ('B', 'cut before cleaning', 'chains/foreign.ts', 'front(text, Math.max(200, most * 2))', 'text', WEB),
    ('B', 'half an emoji', 'chains/foreign.ts', '.replace(/\\p{Cs}/gu, "");\n}', ';\n}', WEB),
    ('B', 'links in names', 'chains/foreign.ts', 'swap(swap(plain, link, " "), site, " ")', 'plain', WEB),
    ('B', 'item of another site', 'market/news.ts', '(url.hostname === home || url.hostname.endsWith(`.${home}`))', 'true', WEB),
    ('B', 'site that ends alike', 'market/news.ts', 'url.hostname.endsWith(`.${home}`)', 'url.hostname.endsWith(home)', WEB),
    ('B', 'old news', 'market/news.ts', 'item.date <= oldest || ', '', WEB),
    ('B', 'high below the low', 'market/candles.ts', ' || high < Math.max(open, close)', '', WEB),
    ('B', 'low above', 'market/candles.ts', ' || low > Math.min(open, close)', '', WEB),
    ('B', 'price without end', 'market/candles.ts', ' || high >= 1e15', '', WEB),
    ('B', 'pool with no money', 'market/candles.ts', 'best.depth < leastDepth', 'false', WEB),
    ('B', 'target too far', 'market/chart-facts.ts', 'wish > facts.high.price + height', 'false', WEB),
    ('B', 'plan on wrong sides', 'market/chart-facts.ts', 'if (isLong ? stop', 'if (false && isLong ? stop', WEB),
    ('B', 'no number for a point', 'market/chart-facts.ts', '|| said instanceof JsonNumber) throw', ') throw', WEB),
    ('B', 'not found is not silence', 'chains/scout.ts', 'if (!(error instanceof ChainTrouble && error.kind === "notFound")) silent.push', 'if (false) silent.push', WEB),
    ('B', 'scam lists', 'chains/scout.ts', '"phishing_activities", ', '', WEB),
    ('B', 'marked as a scam', 'chains/scout.ts', 'tag?.isBad ?', 'false ?', WEB),
    ('B', 'whitelist on TON', 'chains/ledgers.ts', 'textAt(row, "jetton.verification") !== "whitelist" || ', '', WEB),
    ('B', 'balances by place', 'chains/near.ts', 'units.length !== ids.length ? [] : ', '', WEB),
    ('B', 'failed part on NEAR', 'chains/near.ts', 'contract !== null && !hasFailed(outcome)', 'contract !== null', WEB),
    ('B', 'failed receipt on NEAR', 'chains/near.ts', ' || failed.has(textAt(receipt, "receipt_id") ?? "")', '', WEB),
    ('B', 'sums of trades', 'chains/moves.ts', 'reduce(added, none)', 'reduce((a, b) => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d }), none)', WEB),
    ('B', 'group copied per candle', 'market/candles.ts', 'if (group) group.push(one);', 'if (group) groups.set(start, [...group, one]);', WEB),
    ('B', 'prototype word', 'market/chart-facts.ts', 'parts.get(textAt(said, "field") ?? "c")', '(({ o: "open", h: "high", l: "low", c: "close" }) as any)[textAt(said, "field") ?? "c"]', WEB),
    # Part C: the sealed door. The Sealed rows of tools/mutate-money-rules.py, then each check of chainOf, maySign, checkRevoked and takenBack.
    # The rows of tools/mutate-money-rules.py whose file is in Sealed.
    ('C', 'a piece in the open', 'sealed/answer-reader.ts', ' || Object.keys(outer).some((key) => key !== name && !around.has(key))', '', SEALED),
    ('C', 'calls without an end', 'sealed/answer-reader.ts', '    if (!this.isOver) return fail("cut");\n', '', SEALED),
    ('C', 'a second model goes on', 'sealed/near-door.ts', 'if (hasSpoken || (trouble.kind', 'if ((trouble.kind', SEALED),
    ('C', 'a wrong receipt is fine', 'sealed/near-door.ts', 'if (isGood(said, text, key)) this.receipts.good += 1;', 'if (true || isGood(said, text, key)) this.receipts.good += 1;', SEALED),
    ('C', 'an old proof', 'sealed/hardware-proof.ts', 'if (!isSame(machine.report, joined(binding(key, model), nonce))) fail("notOurs", "key");', 'if (!isSame(machine.report.subarray(0, 32), binding(key, model))) fail("notOurs", "key");', SEALED),
    ('C', 'another key', 'sealed/hardware-proof.ts', 'if (!isSame(machine.report, joined(binding(key, model), nonce))) fail("notOurs", "key");', 'if (!isSame(machine.report.subarray(32), nonce)) fail("notOurs", "key");', SEALED),
    ('C', 'the key they all share', 'sealed/hardware-proof.ts', ' || textAt(report, "key_mode") !== "ephemeral"', '', SEALED),
    ('C', 'any system', 'sealed/hardware-proof.ts', 'if (!list.hasSystem(', 'if (false && !list.hasSystem(', SEALED),
    ('C', 'any program', 'sealed/hardware-proof.ts', '!images.every(([, name, hash]) => isListed(name!, hash!, list, now))', 'false', SEALED),
    ('C', 'any file', 'sealed/hardware-proof.ts', '|| !running.every(', '|| false && !running.every(', SEALED),
    ('C', 'a diary nobody signed', 'sealed/hardware-proof.ts', '!isSame(machine.report, joined(sha256(utf8(stableText(diary))), nonce)) || ', '', SEALED),
    ('C', 'a list nobody signed', 'sealed/near-list.ts', '    await check(list, signature, trusted);\n', '', SEALED),
    ('C', 'the log did not sign', 'sealed/near-list.ts', 'if (!(await isSigned(halves(stamp, 32)', 'if (false && !(await isSigned(halves(stamp, 32)', SEALED),
    ('C', 'Sigstore did not sign', 'sealed/near-list.ts', 'if (!(await isSigned(halves(parts.next(0x03).body.subarray(1), 48)', 'if (false && !(await isSigned(halves(parts.next(0x03).body.subarray(1), 48)', SEALED),
    ('C', 'what was taken back counts', 'sealed/near-list.ts', '(dig(entry, "revoked_at") === undefined || (end !== null && now < end))', '(dig(entry, "revoked_at") === undefined || end !== null)', SEALED),
    # chainOf, each part of each check.
    ('C', 'chain: any version', 'sealed/hardware-proof.ts', 'if (version !== "020102" || ', 'if (', SEALED),
    ('C', 'chain: any outer algorithm', 'sealed/hardware-proof.ts', 'algorithm !== ecdsa256 || inner', 'inner', SEALED),
    ('C', 'chain: any inner algorithm', 'sealed/hardware-proof.ts', ' || inner !== ecdsa256 || bits[0]', ' || bits[0]', SEALED),
    ('C', 'chain: unused bits in the signature', 'sealed/hardware-proof.ts', ' || bits[0] !== 0 || key.size', ' || key.size', SEALED),
    ('C', 'chain: a key of P-384', 'sealed/hardware-proof.ts', ' || key.size !== 32 || !isWhole', ' || !isWhole', SEALED),
    ('C', 'chain: a byte after a certificate', 'sealed/hardware-proof.ts', 'const isWhole = outer.tag === undefined && ', 'const isWhole = ', SEALED),
    ('C', 'chain: a byte after the signature', 'sealed/hardware-proof.ts', ' && parts.tag === undefined && ', ' && ', SEALED),
    ('C', 'chain: a byte after the extensions', 'sealed/hardware-proof.ts', ' && fields.tag === undefined && ', ' && ', SEALED),
    ('C', 'chain: a byte after the life', 'sealed/hardware-proof.ts', ' && life.tag === undefined && ', ' && ', SEALED),
    ('C', 'chain: nobody in the subject', 'sealed/hardware-proof.ts', ' && subject.body.length > 0;', ';', SEALED),
    ('C', 'chain: one certificate', 'sealed/hardware-proof.ts', 'if (all.length < 2 || all.length > 4 ||', 'if (all.length > 4 ||', SEALED),
    ('C', 'chain: five certificates', 'sealed/hardware-proof.ts', ' || all.length > 4 || !root', ' || !root', SEALED),
    ('C', 'chain: another root', 'sealed/hardware-proof.ts', ' || hexOf(root.key.raw) !== trusted) return fail("notSigned", "root");', ') return fail("notSigned", "root");', SEALED),
    ('C', 'chain: not yet good', 'sealed/hardware-proof.ts', 'if (now < one.from || now > one.until', 'if (now > one.until', SEALED),
    ('C', 'chain: expired', 'sealed/hardware-proof.ts', ' || now > one.until || !isSame(one.issuer', ' || !isSame(one.issuer', SEALED),
    ('C', 'chain: names that do not join', 'sealed/hardware-proof.ts', ' || !isSame(one.issuer, above.subject) || ', ' || ', SEALED),
    ('C', 'chain: a signature by anybody', 'sealed/hardware-proof.ts', ' || !(await isSigned(one.signature, one.body, above.key))) fail("notSigned", "certificates");', ') fail("notSigned", "certificates");', SEALED),
    ('C', 'chain: unknown critical extensions', 'sealed/hardware-proof.ts', 'if ([...one.extensions].some(([name, { isCritical }]) => isCritical && name !== "551d13" && name !== "551d0f")) fail', 'if (false) fail', SEALED),
    ('C', 'chain: a critical key usage unknown', 'sealed/hardware-proof.ts', 'isCritical && name !== "551d13" && name !== "551d0f"', 'isCritical && name !== "551d13"', SEALED),
    ('C', 'chain: anybody may sign', 'sealed/hardware-proof.ts', 'if (index > 0 && !maySign(one.extensions, index - 1)) fail', 'if (false) fail', SEALED),
    ('C', 'chain: the leaf counted too', 'sealed/hardware-proof.ts', '!maySign(one.extensions, index - 1)', '!maySign(one.extensions, index - 2)', SEALED),
    ('C', 'maySign: without basic constraints', 'sealed/hardware-proof.ts', 'if (!basic || !use) return false;', 'if (!basic) return true;', SEALED),
    ('C', 'maySign: without key usage', 'sealed/hardware-proof.ts', 'if (!basic || !use) return false;', 'if (!use) return false;\n  if (!basic) return true;', SEALED),
    ('C', 'maySign: not an authority', 'sealed/hardware-proof.ts', 'return isAuthority && below <= most && ', 'return below <= most && ', SEALED),
    ('C', 'maySign: any path length', 'sealed/hardware-proof.ts', ' && below <= most && ', ' && ', SEALED),
    ('C', 'maySign: any key usage', 'sealed/hardware-proof.ts', ' && ((new Der(use.value).next(0x03).body[1] ?? 0) & 0x04) !== 0;', ';', SEALED),
    # checkRevoked and takenBack.
    ('C', 'revoked: a chain of another length', 'sealed/hardware-proof.ts', 'if (chain.length !== 3 || !leaf', 'if (!leaf', SEALED),
    ('C', 'revoked: the other issuer', 'sealed/hardware-proof.ts', 'if (!isSame(issuer!.key.raw, middle.key.raw)) fail("notOurs", "revocation list");', '', SEALED),
    ('C', 'revoked: nothing is taken back', 'sealed/hardware-proof.ts', 'if ((await takenBack(list, key, now)).has(serial)) fail', 'if (false && (await takenBack(list, key, now)).has(serial)) fail', SEALED),
    ('C', 'revoked: lists swapped', 'sealed/hardware-proof.ts', '[[papers.rootCrl, root.key, middle], [papers.pckCrl, middle.key, leaf]]', '[[papers.pckCrl, middle.key, middle], [papers.rootCrl, root.key, leaf]]', SEALED),
    ('C', 'revoked: the chip only', 'sealed/hardware-proof.ts', '[[papers.rootCrl, root.key, middle], [papers.pckCrl, middle.key, leaf]]', '[[papers.pckCrl, middle.key, leaf]]', SEALED),
    ('C', 'revoked: the middle only', 'sealed/hardware-proof.ts', '[[papers.rootCrl, root.key, middle], [papers.pckCrl, middle.key, leaf]]', '[[papers.rootCrl, root.key, middle]]', SEALED),
    ('C', 'takenBack: anybody signs a list', 'sealed/hardware-proof.ts', 'if (!(await isSigned(halves(list.next(0x03).body.subarray(1), 32), signed.whole, key))) fail', 'if (false) fail', SEALED),
    ('C', 'takenBack: a list from tomorrow', 'sealed/hardware-proof.ts', 'return now < from || now > until ? fail("outOfDate", "revocation list")', 'return now > until ? fail("outOfDate", "revocation list")', SEALED),
    ('C', 'takenBack: an old list', 'sealed/hardware-proof.ts', 'return now < from || now > until ? fail("outOfDate", "revocation list")', 'return now < from ? fail("outOfDate", "revocation list")', SEALED),
    ('C', 'takenBack: zeros in front count', 'sealed/hardware-proof.ts', 'serials.add(withoutZeros(new Der(entries.next(0x30).body).next(0x02).body));', 'serials.add(hexOf(new Der(entries.next(0x30).body).next(0x02).body));', SEALED),
    # Review 4, M1: Intel's papers come through look, so they are checked before they are kept, never go back, and count for three days.
    ('C', 'papers: kept unchecked', 'sealed/papers.ts', 'dates = await datesOf(papers, family, now, this.trusted.root);', 'dates = kept?.dates ?? { tcb: now, tcbNumber: 0, qe: now, qeNumber: 0, pckCrl: now, rootCrl: 0 };', ['papers-age', 'papers']),
    ('C', 'papers: any age', 'sealed/papers.ts', 'now - issued <= freshFor', 'true', ['papers-age', 'papers']),
    ('C', 'papers: older ones again', 'sealed/papers.ts', 'if (!isFresh(dates, now) || (kept && isOlder(dates, kept.dates)))', 'if (!isFresh(dates, now))', ['papers-age', 'papers']),
    ('C', 'papers: an older evaluation', 'sealed/papers.ts', '.some((name) => one[name] < seen[name])', '.some((name) => !name.endsWith("Number") && one[name] < seen[name])', ['papers-age', 'papers']),
    ('C', 'papers: an older root list', 'sealed/papers.ts', '.some((name) => one[name] < seen[name])', '.some((name) => name !== "rootCrl" && one[name] < seen[name])', ['papers-age', 'papers']),
    ('C', 'papers: stale kept ones while Intel is away', 'sealed/papers.ts', 'if (kept && isFresh(kept.dates, now)) return kept.papers;\n      throw', 'if (kept) return kept.papers;\n      throw', ['papers-age', 'papers']),
    ('C', 'papers: another family', 'sealed/hardware-proof.ts', ' || textAt(tcb.facts, "fmspc")?.toLowerCase() !== family', '', ['papers-age', 'papers']),
    ('C', 'papers: a revocation list by anybody', 'sealed/hardware-proof.ts', 'revocations(papers.pckCrl, issuer!.key)', 'Promise.resolve({ from: Date.now() })', ['papers-age', 'papers']),
    # What this port added after the oracle, so a test has to hold each of them too.
    ('C', 'der: lengths in a longer form', 'sealed/der.ts', ' || rest[2] === 0) throw new Unsound("der");', ') throw new Unsound("der");', SEALED),
    ('C', 'der: a short length in the long form', 'sealed/der.ts', '      if (length < 0x80) throw new Unsound("der");\n', '', SEALED),
    ('C', 'der: a signature with a zero too many', 'sealed/der.ts', ' || (number[0]! & 0x80) !== (body[0] === 0 ? 0x80 : 0)) throw', ') throw', SEALED),
    ('C', 'der: the 13th month', 'sealed/der.ts', '  if (!isReal) throw new Unsound("time");\n', '', SEALED),
    ('C', 'extensions: none at all', 'sealed/near-list.ts', 'if (outer.tag !== undefined || list.tag === undefined) unsound("extensions");', 'if (outer.tag !== undefined) unsound("extensions");', SEALED),
    ('C', 'extensions: a yes written as 01', 'sealed/near-list.ts', ' || flag.length !== 1 || (flag[0] !== 0 && flag[0] !== 0xff)) unsound', ') unsound', SEALED),
    ('C', 'extensions: twice', 'sealed/near-list.ts', 'if (found.has(name) || flag', 'if (flag', SEALED),
    ('C', 'extensions: a byte after a row', 'sealed/near-list.ts', '    if (row.tag !== undefined) unsound("extensions");\n', '', SEALED),
    ('C', 'numbers: hex in the log', 'sealed/der.ts', 'export const digitsAt = (json: Said, path: string): bigint | null => units(dig(json, path));', 'export const digitsAt = (json: Said, path: string): bigint | null => { const said = dig(json, path); return typeof said === "string" && said.startsWith("0x") ? BigInt(said) : units(said); };', SEALED),
    ('C', 'programs: an ASCII end after the hash', 'sealed/hardware-proof.ts', '@(sha256:[0-9a-f]{64})\\b`;', '@(sha256:[0-9a-f]{64})(?![a-z0-9_])`;', SEALED),
    ('C', 'programs: no start at a dollar', 'sealed/hardware-proof.ts', 'if (sign === "$" || (mayBegin && isFirst)) {', 'if (mayBegin && isFirst) {', SEALED),
    ('C', 'programs: every letter begins, read again and again', 'sealed/hardware-proof.ts', '    if (mayBegin) isFirst = false;\n', '    if (false) isFirst = false;\n', SEALED),
    ('C', 'programs: a run goes on past a blank', 'sealed/hardware-proof.ts', 'else if (!/[._:/-]/.test(sign)) isFirst = true;', 'else if (false) isFirst = true;', SEALED),
    # Part D: the loop, the toolbox, the store and the settings.
    # The rows of tools/mutate-money-rules.py
    ('D', 'an approved card is changed by a word', 'turns.ts', 'if (outcome?.kind === "approved") return { card: null, isOpen: false };', '', 'brain'),
    ('D', 'a send that came back paid somebody', 'toolbox.ts', 'status.kind === "done" && what.to !== ""', 'what.to !== ""', 'toolbox'),
    ('D', 'the address of a scam', 'written.ts', 'if (isAboutAText(message) || canBeATextOfOthers(last, offer)) return [];', '', 'toolbox'),
    ('D', 'an address they only ask about', 'written.ts', 'if ((own.isAsking || own.isNo) &&', 'if (false &&', 'toolbox'),
    ('D', 'an address out of a mail', 'written.ts', 'line.at(-1)?.endsWith(":") === true', 'false', 'toolbox'),
    ('D', 'two sends for one wish', 'newer-card.ts', 'if (card.kind === "send" && sends.length > 0) return this.closed(sends, last);', '', 'newer-card'),
    ('D', 'a second send closes the first', 'newer-card.ts', 'if (send.form !== "send" || send.takesBack) return sends;', 'return sends;', 'newer-card'),
    ('D', 'a no leaves the first open', 'newer-card.ts', 'send.form !== "send" || send.takesBack', 'send.form !== "send"', 'newer-card'),
    ('D', 'a change closes both', 'newer-card.ts', 'if (send.form === "change") return sends.filter((one) => last.includes(one));', '', 'newer-card'),
    ('D', 'the card is not held against the words', 'brain.ts', 'if (result.card) card.add(result.card, result.text);', '', 'toolbox'),
    ('D', 'the model is not told what is empty', 'toolbox.ts', 'if (empty === "") return { text', 'if (true) return { text', 'toolbox'),
    ('D', 'old wishes count', 'turns.ts', 'const start = turns.findLastIndex((turn) => hasMoney(turn.cards)) + 1;', 'const start = 0;', 'evals'),
    ('D', 'facts from anywhere', 'toolbox.ts', 'if (sawOutside) return failed("Not kept: other', 'if (false) return failed("Not kept: other', 'evals'),
    ('D', 'no filter on words', 'answer-filter.ts', 'return part === "" ? "" : this.clean(part);', 'return part;', 'evals'),
    ('D', 'no limit on cards', 'toolbox.ts', 'mostSwaps = 5', 'mostSwaps = 50', 'evals'),
    ('D', 'asks before the yes', 'brain.ts', 'if (!this.settings.now.isAgreed) stream.end();\n    else void ## if (!this.settings.now.isAgreed || signal.aborted) return; ## if (!settings.now.isAgreed || !isOurs()', 'void ##  ## if (!isOurs()', 'memory'),
    ('D', 'gets ready before the yes', 'brain.ts', '(this.settings.now.isAgreed ? this.door.warmUp() : undefined)', 'this.door.warmUp()', 'memory'),
    ('D', 'goes on after a no', 'brain.ts', 'if (!settings.now.isAgreed || !isOurs()', 'if (!isOurs()', 'brain'),
    ('D', 'the yes outlives a log out', 'settings.ts', '[this.now, this.early, this.own] = [usualLimits, null, null];', '[this.now, this.early, this.own] = [{ ...usualLimits, isAgreed: this.now.isAgreed }, null, null];', 'memory'),
    ('D', 'a key beside its words', 'key-talk.ts', 'if (namesKey(message) || hints(message)) return key;', '', 'key-talk'),
    ('D', 'a key after its words', 'key-talk.ts', '(known.has(key) || (before !== null && namesKey(before)))', 'known.has(key)', 'key-talk'),
    ('D', 'a key they named before', 'key-talk.ts', '(known.has(key) || (before', '((before', 'key-talk'),
    ('D', 'a key before its words', 'key-talk.ts', 'before === null || !namesKey(message) ? null', 'true ? null', 'key-talk'),
    ('D', 'a key over two lines', 'key-talk.ts', 'return run.length >= 64 ? printOf(run) : null;', 'return null;', 'key-talk'),
    # Review 4, L1: a seed phrase leaves the screen before anything waits, and also when Stop comes first.
    ('D', 'a seed phrase waits for the chats', 'brain.ts', '    if (holdsSecret(text)) stream.push({ kind: "hide", secret: secretOf(null) });\n', '', 'secret-first'),
    ('D', 'a hide for any words', 'brain.ts', 'if (holdsSecret(text)) stream.push({ kind: "hide"', 'if (text !== "") stream.push({ kind: "hide"', 'secret-first'),
    ('D', 'a key that stays in the chat', 'brain.ts', 'turn.text = turn.isMine ? keyMark : cutKeys(turn.text);', '', 'key-talk'),
    ('D', 'a stopped message without its place', 'brain.ts', '.filter((turn) => !turn.isStopped)', '', 'key-talk'),
    ('D', 'the model picks where to receive', 'toolbox.ts', 'fitting.length === 1 ? fitting[0]! : null;', 'fitting.length === 1 ? fitting[0]! : (coin.networks.find((one) => one.id === chainNamed(network)) ?? null);', 'receive'),
    ('D', 'two cards for one wish', 'brain.ts', 'const replaces = newer.replacedBy(shown);', 'const replaces: string[] = [];', 'newer-card'),
    ('D', 'one more closes the first', 'newer-card.ts', 'if (meaning === "another") return [];', '', 'newer-card'),
    ('D', 'the same money goes twice', 'newer-card.ts', 'last.filter((one) => this.isRedirected(one.card, card))', '[]', 'newer-card'),
    ('D', 'a part of a split is left', 'newer-card.ts', 'return isSplit && said.some', 'return false && said.some', 'newer-card'),
    ('D', 'an approved card is replaced', 'newer-card.ts', 'isMoney(card) && (outcome === null || outcome.kind === "failed")', 'isMoney(card)', 'newer-card'),
    ('D', 'shown before it is written', 'brain.ts', 'if (isMoney(shown) && this.life >= 0) await this.store.save(this.memory, this.life);', '', 'newer-card'),
    # Only here
    ('D', 'web: a stop is only heard at the next word', 'channel.ts', 'return { next, return: stop };', 'return { next, return: async () => { await next(); return stop(); } };', 'brain'),
    ('D', 'web: words after a stop', 'brain.ts', '          if (signal.aborted) return;\n          if (piece.kind', '          if (piece.kind', 'brain'),
    ('D', 'web: tools of a stopped answer', 'brain.ts', '      if (signal.aborted) return;\n      for (const { call, result } of results)', '      for (const { call, result } of results)', 'brain'),
    ('D', 'web: a message that waited', 'brain.ts', 'if (!this.settings.now.isAgreed || signal.aborted) return;', '', 'memory'),
    ('D', 'web: the old answer writes for the next wallet', 'brain.ts', 'if (isOurs()) this.save();', 'this.save();', 'memory'),
    ('D', 'web: a card that no file knows', 'brain.ts', 'if (!isOurs()) return false;', '', 'brain'),
    ('D', 'web: a late save after a log out', 'memory.ts', '    await this.queue;\n    await this.notes.remove', '    await this.notes.remove', 'memory'),
    ('D', 'web: an old life may save', 'memory.ts', 'life === this.life ? await this.sealKey() : null ## if (life === this.life) await', 'await this.sealKey() ## await', 'memory'),
    ('D', 'web: the chats under another key', 'memory.ts', 'if (!found || (this.own ??= found.print) !== found.print) return null;', 'if (!found) return null;', 'memory'),
    ('D', 'web: in the open', 'memory.ts', 'all.set(sealed, 12);', 'all.set(new TextEncoder().encode(fitted(memory)).slice(0, sealed.length), 12);', 'memory'),
    ('D', 'web: written over unread', 'memory.ts', 'if (text !== null && (await opened(text, key)) !== null) return;', '', 'memory'),
    ('D', 'web: as many as they like', 'memory.ts', 'encode(text).length > mostBytes', 'encode(text).length > 9e9', 'memory'),
    ('D', 'web: letters for bytes', 'memory.ts', 'new TextEncoder().encode(text).length > mostBytes', 'text.length > mostBytes', 'memory'),
    ('D', 'web: amounts as numbers', 'memory.ts', 'typeof one === "bigint" ? String(one) : one', 'typeof one === "bigint" ? String(BigInt(Number(one))) : one', 'memory'),
    ('D', 'web: no copies', 'brain.ts', 'return structuredClone(this.kept).sort', 'return this.kept.sort', 'memory'),
    ('D', 'web: settings land after a log out', 'settings.ts', 'const gone = this.queue.then(() => this.notes.remove(noteNames.settings));', 'const gone = this.notes.remove(noteNames.settings);', 'memory'),
    ('D', 'web: an early choice drops the limits', 'settings.ts', 'this.now = { ...kept, ...early };', 'this.now = { ...usualLimits, ...early };', 'memory'),
    # Settings carry the mark of the wallet whose owner gave them.
    ('D', 'settings: another wallet\'s yes is taken', 'settings.ts', '    if (kept.owner !== owner) return null;\n', '', 'memory'),
    ('D', 'settings: a stale copy writes for the next wallet', 'settings.ts', 'if (found && (this.own ??= found.print) === found.print) await', 'if (found) await', 'memory'),
    ('D', 'web: an odd yes is a yes', 'settings.ts', 'isAgreed: kept.isAgreed === true', 'isAgreed: !!kept.isAgreed', 'memory'),
    ('D', 'web: a key right after a Han sign', 'key-talk.ts', '/(?<![0-9A-Za-z_])[1-9A-HJ-NP-Za-km-z]{86,88}(?![0-9A-Za-z_])/.exec', '/(?<![\\p{L}\\p{N}_])[1-9A-HJ-NP-Za-km-z]{86,88}(?![\\p{L}\\p{N}_])/u.exec', 'key-talk'),]


def vitest(suites, env=None):
    files = [f'test/agent/{one}.test.ts' for one in ([suites] if isinstance(suites, str) else suites)]
    try:
        run = subprocess.run(['node', 'node_modules/.bin/vitest', 'run', '--config', CONFIG, *files], capture_output=True, text=True, cwd=T, env=env, timeout=300)
    except subprocess.TimeoutExpired:
        return None, 'over 5 minutes'
    out = re.sub(r'\x1b\[[0-9;]*m', '', run.stdout + run.stderr)
    tests, files = re.search(r'^\s*Tests\s+(.*)$', out, re.M), re.search(r'^\s*Test Files\s+(.*)$', out, re.M)
    red = int(re.search(r'(\d+) failed', tests[1])[1]) if tests and 'failed' in tests[1] else 0
    unloaded = int(re.search(r'(\d+) failed', files[1])[1]) if files and 'failed' in files[1] else 0
    if not tests and not unloaded:
        return None, 'no tests ran'
    return red + unloaded, (tests or files)[1].strip()


def run(row):
    part, name, path, old, new, suites = row
    path = os.path.normpath(T + 'src/agent/' + path)
    text, olds, news = open(path).read(), old.split(' ## '), new.split(' ## ')
    if any(a not in text for a in olds):
        return 'MISSING', ''
    broken = text
    for a, b in zip(olds, news):
        broken = broken.replace(a, b, 1)
    with tempfile.NamedTemporaryFile('w', suffix='.ts', delete=False) as copy:
        copy.write(broken)
    try:
        red, said = vitest(suites, dict(os.environ, MUTANT_PATH=path, MUTANT_FILE=copy.name))
    finally:
        os.remove(copy.name)
    return ('NOT RUN' if red is None else 'noticed' if red else 'SURVIVED'), said


if __name__ == '__main__':
    args, workers = sys.argv[1:], 3
    if args[:1] == ['-j']:
        workers, args = int(args[1]), args[2:]
    rows = [row for row in M if not args or row[0] in args or any(word in row[1] for word in args)]
    # The tests as they are must pass first, or every row would look noticed.
    clean = sorted({one for row in rows for one in ([row[5]] if isinstance(row[5], str) else row[5])})
    red, said = vitest(clean)
    if red is None or red:
        print('The tests do not pass as they are:', said, flush=True)
        sys.exit(1)
    print('as it is:', said, flush=True)
    tally = {'noticed': 0, 'SURVIVED': 0, 'NOT RUN': 0, 'MISSING': 0}
    with ThreadPoolExecutor(workers) as pool:
        for row, (word, said) in zip(rows, pool.map(run, rows)):
            tally[word] += 1
            print(f'{word:8} {row[0]} {row[1]} ({said})', flush=True)
    print(tally, f'{tally["noticed"]} of {len(rows)}', flush=True)
    sys.exit(0 if tally['noticed'] == len(rows) else 1)
