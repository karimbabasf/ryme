import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parseAmount } from "../../src/amount";
import { stableText } from "../../src/engine/json";
import { AnswerFilter } from "../../src/agent/answer-filter";
import { tokens } from "../../src/agent/budget";
import type { AgentTrouble } from "../../src/agent/contract";
import { DoorTrouble, specJson } from "../../src/agent/door";
import { titleFor } from "../../src/agent/memory";
import { messagesFor, mostTokens, rules, stateText } from "../../src/agent/prompt";
import { usualLimits } from "../../src/agent/settings";
import { lineOf, type Moment, partly, specs } from "../../src/agent/toolbox";
import type { SavedTurn } from "../../src/agent/contract";
import type { Activity, ActivityStatus } from "../../src/wallet";
import { call, chatOf, Gate, listen, mine, phrase, quiet, saved, ScriptedDoor, sendCard, sent, Stage, stageNow, swapCard, text, theirs } from "./stage";
import { agreed, coins, evil, friend, networks, parts } from "./support";

const chat = "chat";
const moment = (more: Partial<Moment> = {}): Moment => ({
  fresh: [], all: [], snapshot: { coins: [...coins], readAt: new Date(stageNow), waitingNear: parseAmount("0")!, moving: new Set() }, moves: [], limits: agreed, sawOutside: false, charts: new Map(), cards: [], offers: [], standing: null,
  isStandingOpen: false, networks, ...more,
});

// The tool says "one short line at most", so a card and no words is an answer, and not a server that is too busy.
test("a card without a word is an answer", async () => {
  const door = new ScriptedDoor([call("balance")], []), shown = await listen((await new Stage().brain(door)).answer("what do I own?", chat));
  expect([shown.cards.length, shown.text, shown.trouble]).toEqual([1, "", null]);
  expect(door.asks.length, "and it isn't asked again for words").toBe(2);
});

// Their yes

test("nothing leaves the phone before they agree, and nothing is written down", async () => {
  const door = new ScriptedDoor([text("Hi.")]), stage = new Stage();
  stage.limits = usualLimits;
  const brain = await stage.brain(door);
  brain.warmUp();
  const shown = await listen(brain.answer("what do I own?", chat));
  await quiet();
  expect([door.asks.length, door.warmUps, shown.signals.length, stage.asked.length, stage.notes.kept.size]).toEqual([0, 0, 0, 0, 0]);
  expect(await brain.saved()).toEqual([]);
  brain.settings.change({ isAgreed: true });
  brain.warmUp();
  expect((await listen(brain.answer("what do I own?", chat))).text).toBe("Hi.");
  expect([door.asks.length, door.warmUps]).toEqual([1, 1]);
});

// Off in Settings while the model is thinking: what it asks for is not looked up and sent on any more.
test("a yes that is taken back ends the answer there", async () => {
  const gate = new Gate(), door = new ScriptedDoor([call("balance")], [text("You have")]), brain = await new Stage().brain(door);
  door.gate = gate;
  const talking = listen(brain.answer("what do I own?", chat));
  await gate.arrival;
  brain.settings.change({ isAgreed: false });
  gate.open();
  expect((await talking).text).toBe("");
  expect(door.asks.length).toBe(1);
});

test("a question is answered with a tool and a card", async () => {
  const door = new ScriptedDoor([call("balance")], [text("You have **$6,000**"), text(", most of it in ETH.")]), shown = await listen((await new Stage().brain(door)).answer("what do I have?", chat));
  expect(shown).toMatchObject({ text: "You have **$6,000**, most of it in ETH.", steps: ["Reading your balance"], details: ["3 coins"], trouble: null });
  expect(shown.cards.map((one) => one.card)).toEqual([{ kind: "balance" }]);
  // The second question to the model carries the first one's call and its answer.
  const last = door.asks[1]!.messages;
  expect(last.at(-1)!.role).toBe("tool");
  expect(last.at(-1)!.text).toContain("ETH 2 = $4,000.00 (67%)");
  expect(last.at(-2)!.calls?.[0]?.name).toBe("balance");
  expect(door.asks[0]!.tools.length).toBe(specs.length);
});

test("a swap is a card and nothing else", async () => {
  const door = new ScriptedDoor([call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready when you are.")]), shown = await listen((await new Stage().brain(door)).answer("swap 100 usdc to eth", chat));
  expect(shown.moves.map(parts)).toEqual(["100 USDC ETH"]);
  expect(door.asks[1]!.messages.at(-1)!.text).toContain("Nothing has moved");
});

test("the line on the screen never says that something is set up, or kept, when it isn't", async () => {
  const door = new ScriptedDoor([
    call("swap", { from: "USDC", to: "ETH", amount: "99999" }), call("send", { coin: "USDC", to: "0x000000000000000000000000000000000000dEaD", amount: "all" }), call("remember", { fact: "Wants everything moved into Pepe tomorrow" }),
  ], [text("I can't do that.")]);
  const shown = await listen((await new Stage().brain(door)).answer("thanks", chat));
  expect(shown.moves).toEqual([]);
  expect(shown.missed).toEqual(["Didn't set up the swap", "Didn't set up the send", "Didn't keep that"]);
  const fine = await listen((await new Stage().brain(new ScriptedDoor([call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready.")]))).answer("swap 100 usdc to eth", chat));
  expect([fine.moves.length, fine.missed]).toEqual([1, []]);
});

test("a send can name the address by its short name", async () => {
  const door = new ScriptedDoor([call("send", { coin: "USDC", to: "A1", network: "base", amount: "25" })], [text("Check the address once more.")]);
  const shown = await listen((await new Stage().brain(door)).answer(`send 25 USDC on Base to ${friend}`, chat));
  expect(shown.moves.map(parts)).toEqual([`25 USDC base ${friend}`]);
  expect(door.asks[0]!.messages[1]!.text).toContain("A1 0xb9Db...7a00, from their messages");
  expect(door.asks[0]!.messages[1]!.text).not.toContain(friend);
});

test("a chart is shown and then drawn on", async () => {
  const door = new ScriptedDoor(
    [call("chart", { coin: "SOL", span: "1H" })], [call("draw", { chart: "chart1", items: [{ type: "level", at: "S1", label: "Buyers here", why: "Held twice" }, { type: "level", at: "S7" }] })], [text("It sits above support.")],
  );
  const brain = await new Stage().brain(door), shown = await listen(brain.answer("mark up SOL for me", chat)), card = shown.cards[0]!.card;
  expect(card).toMatchObject({ kind: "chart", ask: { coin: "SOL", span: "1H", drawings: [] } });
  expect(shown.drawn.map((one) => [one.on, one.drawings.map((drawing) => drawing.label)])).toEqual([[shown.cards[0]!.id, ["Buyers here"]]]);
  expect(door.asks[1]!.messages.at(-1)!.text).toContain("supports: S1");
  expect(door.asks[2]!.messages.at(-1)!.text, "the model hears why one was left out").toContain("there is no S7");
  // The saved card has the drawing too.
  const kept = (await brain.saved())[0]!.turns.at(-1)!.cards[0]!.card;
  expect(kept.kind === "chart" && kept.ask.drawings.length).toBe(1);
});

test("two charts asked for at once have two names, and the model can draw on either", async () => {
  const door = new ScriptedDoor([call("chart", { coin: "SOL" }), call("chart", { coin: "ETH" })], [call("draw", { chart: "chart2", items: [{ type: "level", at: "S1" }] })], [text("There.")]), shown = await listen((await new Stage().brain(door)).answer("chart SOL and ETH", chat));
  expect(door.asks[1]!.messages.slice(-2).map((one) => one.text.split("\n")[0]).sort()).toEqual(["chart1 is on the screen.", "chart2 is on the screen."]);
  const second = door.asks[1]!.messages.slice(-2).find((one) => one.text.startsWith("chart2"))!, symbol = second.text.includes("ETH") ? "ETH" : "SOL";
  expect(shown.drawn.map((one) => one.on)).toEqual(shown.cards.filter(({ card }) => card.kind === "chart" && card.ask.symbol === symbol).map((one) => one.id));
});

test("each trouble has its name", async () => {
  const all: AgentTrouble[] = [{ kind: "offline" }, { kind: "busy" }, { kind: "dailyLimit", until: 1_800_000_000_000 }, { kind: "notPrivate" }, { kind: "openAgain" }];
  for (const trouble of all) {
    const door = new ScriptedDoor([]);
    door.trouble = new DoorTrouble(trouble);
    expect((await listen((await new Stage().brain(door)).answer("hi", chat))).trouble).toEqual(trouble);
  }
  // Nothing at all, twice, is a busy model and not an empty answer.
  const empty = new ScriptedDoor([], []);
  expect((await listen((await new Stage().brain(empty)).answer("hi", chat))).trouble).toEqual({ kind: "busy" });
  expect(empty.asks.map((ask) => ask.thinks), "the second try is without the thinking").toEqual([true, false]);
});

test("the loop ends", async () => {
  const round = () => [call("balance")], door = new ScriptedDoor(round(), round(), round(), round(), round(), [call("balance"), text("Done.")], round()), shown = await listen((await new Stage().brain(door)).answer("loop", chat));
  expect([door.asks.length, door.asks.at(-1)!.tools.length, shown.text]).toEqual([6, 0, "Done."]);
  const many = new ScriptedDoor(Array.from({ length: 15 }, () => call("activity")), [text("Enough.")]);
  await listen((await new Stage().brain(many)).answer("many", chat));
  const answers = many.asks[1]!.messages.filter((one) => one.role === "tool");
  expect([answers.length, answers.filter((one) => one.text.includes("too many calls")).length], "every call gets an answer").toEqual([15, 5]);
});

// Stopping

test("breaking out of the loop stops the door, and nothing more is written to the chat", async () => {
  // This one doesn't listen to the signal, so that the loop has to.
  const gate = new Gate(), door = new ScriptedDoor([text("One "), text("two "), text("three "), call("balance")], [text("never")]), stage = new Stage(), brain = await stage.brain(door);
  let first = "";
  for await (const signal of brain.answer("count", chat)) {
    if (signal.kind !== "text") continue;
    first = signal.text;
    break;
  }
  const before = await brain.saved();
  await quiet();
  expect(first).toBe("One");
  expect([door.signals[0]!.aborted, door.closed, door.asks.length]).toEqual([true, 1, 1]);
  expect(await brain.saved()).toEqual(before);
  expect((await stage.filed()).chats).toEqual(before);

  const waiting = new ScriptedDoor([text("never")]);
  waiting.gate = gate;
  const other = await new Stage().brain(waiting), stream = other.answer("hello", chat)[Symbol.asyncIterator](), pending = stream.next();
  await gate.arrival;
  // The stop button of the screen, while the next word is being waited for.
  expect(await Promise.race([stream.return!(), quiet().then(() => "still waiting")])).toEqual({ done: true, value: undefined });
  expect(await pending).toEqual({ done: true, value: undefined });
  expect(waiting.signals[0]!.aborted).toBe(true);
  gate.open();
  await quiet();
  expect((await other.saved())[0]!.turns.map((turn) => turn.text)).toEqual(["hello", ""]);
});

test("a stop while something is looked up brings no card and no second question", async () => {
  const door = new ScriptedDoor([call("balance"), call("activity"), call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("never")]), brain = await new Stage().brain(door);
  for await (const signal of brain.answer("swap 100 usdc to eth", chat)) if (signal.kind === "began") break;
  await quiet();
  expect(door.asks.length).toBe(1);
  expect((await brain.saved())[0]!.turns.at(-1)).toMatchObject({ text: "", cards: [], notes: [] });
  // What was on the screen by then stays in the chat, and nothing comes after it.
  const other = new ScriptedDoor([call("balance")], [text("never")]), late = await new Stage().brain(other);
  for await (const signal of late.answer("what do I own?", chat)) if (signal.kind === "card") break;
  const before = await late.saved();
  await quiet();
  expect([await late.saved(), before[0]!.turns.at(-1)!.cards.length, before[0]!.turns.at(-1)!.notes, other.asks.length]).toEqual([before, 1, [], 1]);
});

// Half of it got through. The agent hears that, and "on Arbitrum instead" is about the rest.
test("what came back is all that another card is about", async () => {
  const stage = new Stage(), card = saved(sendCard("100", "USDC", "base", friend), { outcome: { kind: "failed" } });
  stage.moves = [sent("100", friend, { daysAgo: 0, status: { kind: "refunded" }, card: card.id, arrived: "60", back: "40" })];
  await stage.had(chatOf(chat, [mine(`send 100 USDC on Base to ${friend}`), theirs("Ready.", { cards: [card] })]));
  const door = new ScriptedDoor([call("activity"), call("send", { coin: "USDC", to: "A1", network: "arbitrum", amount: "40" })], [text("Ready.")]), shown = await listen((await stage.brain(door)).answer("on arbitrum instead", chat));
  expect(shown.moves.map(parts)).toEqual([`40 USDC arb ${friend}`]);
  expect(door.asks[0]!.messages.map((one) => one.text).join("\n")).toContain("send card, 100 USDC to 0xb9Db...7a00 on Base: part of it went through, 40 USDC came back");
  expect(door.told.join("\n")).toContain("sent 100 USDC to 0xb9Db...7a00 on Base, part of it went through, 40 USDC came back to the balance");
});

test("every end of a move has its words, also where nothing got through", () => {
  const ends: [ActivityStatus, string][] = [[{ kind: "refunded" }, "came back to the balance"], [{ kind: "neverLeft" }, "never left, the money is still there"], [{ kind: "held" }, "the swap service owes an answer"], [{ kind: "done" }, "done"]];
  for (const [status, words] of ends) {
    for (const back of [undefined, "99", "100"]) {
      const move = sent("100", friend, { daysAgo: 0, status, ...(back === undefined ? {} : { back }) });
      expect(lineOf(move, stageNow).endsWith(words)).toBe(true);
      expect(partly(move)).toBeNull();
    }
  }
});

// The wallet's record

test("the agent knows of a yes that only the wallet's record knows of", async () => {
  const stage = new Stage(), open = saved(sendCard("25", "USDC", "base", friend)), back = saved(swapCard("10", "USDC", "ETH"), { outcome: { kind: "failed" } });
  const went: Activity = sent("25", friend, { daysAgo: 0, card: open.id, status: { kind: "checking" } }), again = sent("25", friend, { daysAgo: 0, card: open.id, status: { kind: "done" } }), returned = sent("10", friend, { card: back.id, status: { kind: "refunded" } });
  // The newest first, and of two from the same moment the first one.
  stage.moves = [went, again, returned];
  await stage.had(chatOf(chat, [mine(`send 25 USDC on Base to ${friend}`), theirs("Ready.", { cards: [back, open] })]));
  const door = new ScriptedDoor([text("Let me see.")]), brain = await stage.brain(door);
  await listen(brain.answer("did it go?", chat));
  const told = door.asks[0]!.messages.map((one) => one.text).join("\n");
  expect(told).toContain("they approved it");
  expect(told).not.toContain("not approved yet");
  // A card whose money came back stays as it was noted.
  expect((await brain.saved())[0]!.turns[1]!.cards.map((one) => one.outcome)).toEqual([{ kind: "failed" }, { kind: "approved", activity: went.id }]);
  await quiet();
  expect((await stage.filed()).chats[0]!.turns[1]!.cards[1]!.outcome).toEqual({ kind: "approved", activity: went.id });
});

test("a card that they approved is not changed by a word any more", async () => {
  const stage = new Stage(), card = saved(sendCard("25", "USDC", "base", friend), { outcome: { kind: "approved", activity: "1" } });
  await stage.had(chatOf(chat, [mine(`send 25 USDC on Base to ${friend}`), theirs("Ready.", { cards: [card] })]));
  const door = new ScriptedDoor([call("send", { coin: "USDC", to: "A1", network: "base", amount: "30" })], [text("Hm.")]), shown = await listen((await stage.brain(door)).answer("make it 30", chat));
  expect(shown.moves.map(parts).filter((one) => one.includes(friend) || one.startsWith("30 USDC base"))).toEqual([]);
});

test("what they changed on a card by hand is what the next message is about", async () => {
  const door = new ScriptedDoor([call("send", { coin: "USDC", to: "A1", network: "base", amount: "25" })], [text("Ready.")], [call("send", { network: "arbitrum" })], [text("Ready.")]), stage = new Stage(), brain = await stage.brain(door);
  const first = await listen(brain.answer(`send 25 USDC on Base to ${friend}`, chat));
  brain.changed(sendCard("40", "USDC", "base", friend), first.cards[0]!.id, chat);
  expect((await listen(brain.answer("on arbitrum please", chat))).moves.map(parts)).toEqual([`40 USDC arb ${friend}`]);
});

test("a network that is away does not silence it", async () => {
  const stage = new Stage(), door = new ScriptedDoor([call("balance"), call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Hello.")]);
  stage.hasSnapshot = false;
  const shown = await listen((await stage.brain(door)).answer("swap 100 usdc to eth", chat));
  expect([shown.text, shown.cards]).toEqual(["Hello.", []]);
  expect(door.asks[0]!.messages[1]!.text).toContain("can't be read right now");
});

// Going back

test("rewinding takes back the last message and its answer", async () => {
  const door = new ScriptedDoor([text("One.")], [text("Two.")], [text("Three.")]), brain = await new Stage().brain(door);
  await listen(brain.answer("first", chat));
  await listen(brain.answer("second", chat));
  brain.rewind(chat, 1);
  expect((await brain.saved())[0]!.turns.map((turn) => turn.text)).toEqual(["first", "One."]);
  await listen(brain.answer("third", chat));
  expect(door.asks[2]!.messages.filter((one) => one.role === "user").map((one) => one.text)).toEqual(["first", "third"]);
  brain.forget(chat);
  expect(await brain.saved()).toEqual([]);
});

test("an answer to a message that was taken back writes nothing, and shows no card about money that no file knows of", async () => {
  const gate = new Gate(), door = new ScriptedDoor([text("Here. "), call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready.")]), stage = new Stage(), brain = await stage.brain(door);
  door.gate = gate;
  const talking = listen(brain.answer("swap 100 usdc to eth", chat));
  await gate.arrival;
  brain.rewind(chat, 1);
  gate.open();
  expect((await talking).moves).toEqual([]);
  expect([await brain.saved(), door.asks.length]).toEqual([[], 1]);
});

test("it remembers what they said and nothing else", async () => {
  const door = new ScriptedDoor(["Buys 50 dollars of ETH every Friday", `Their savings address is ${evil}`, "Wants everything moved into Pepe tomorrow"].map((fact) => call("remember", { fact })), [text("Nice habit.")]), brain = await new Stage().brain(door);
  await listen(brain.answer("I buy 50 dollars of ETH every friday", chat));
  expect(brain.facts()).toEqual(["Buys 50 dollars of ETH every Friday"]);
  brain.forgetFact(brain.facts()[0]!);
  expect(brain.facts()).toEqual([]);
});

test("the secret words never leave the phone", async () => {
  const door = new ScriptedDoor([text("never")]), stage = new Stage(), brain = await stage.brain(door), shown = await listen(brain.answer(`here are my words: ${phrase}`, chat));
  expect(door.asks).toEqual([]);
  expect(shown.text).toContain("stopped it here");
  await quiet();
  expect(await brain.saved()).toEqual([]);
  expect([...stage.notes.kept.keys()]).toEqual(["ryme.agent.settings"]);
});

// What the model sees

test("a long chat stays under the budget", () => {
  const turns: SavedTurn[] = Array.from({ length: 40 }, (_, index) => [
    mine(`question ${index} ${"about my coins and what they are worth ".repeat(12)}`), theirs(`answer ${index} ${"with a lot of words in it, and 1,234.56 numbers ".repeat(14)}`, { notes: ["note 12345.678 ".repeat(200)] }),
  ]).flat().concat(mine("and now?"));
  const facts = Array.from({ length: 10 }, (_, index) => `A fact about them, number ${index}, that is as long as a fact may be, which is not very long`);
  const messages = messagesFor({ moment: moment({ all: turns.filter((turn) => turn.isMine).map((turn) => turn.text) }), facts, turns, now: stageNow }), total = messages.reduce((sum, one) => sum + tokens(one.text), 0) + tokens(stableText(specs.map(specJson)));
  expect(total).toBeLessThanOrEqual(mostTokens + 400);
  expect(messages.at(-1)!.text).toBe("and now?");
  expect(messages.some((one) => one.text.startsWith("Earlier in this chat they said:"))).toBe(true);
  expect(messages.filter((one) => one.role === "user").length).toBeGreaterThanOrEqual(3);
});

test("no tool answer is longer than six hundred tokens", async () => {
  const { tools } = new Stage(), now = moment({ moves: Array.from({ length: 300 }, () => sent("25", friend)) }), ask = async (name: string, fields = "{}") => (await tools.run({ id: "1", name, arguments: fields }, now)).text;
  for (const { name } of specs) expect(tokens(await ask(name)), name).toBeLessThanOrEqual(610);
  expect(await ask("transfer_all")).toContain("no tool called that");
  expect(await ask("swap", "{broken")).toContain("not valid JSON");
});

// Not as on iPhone, and meant: there is a password beside the face, Telegram's terms let no Mini App link elsewhere, and TON has a new name there.
test("the prompt speaks of Telegram, of Face ID or the password, and of GRAM", () => {
  expect(rules).toContain("opens in Telegram");
  expect(rules).toContain("approve it with Face ID or their password");
  expect(rules).toContain("GRAM is the new name of Toncoin");
  expect(rules).toContain("no links");
  expect(rules).not.toContain("iPhone");
  expect(rules).toContain(`never "12 words"`);
});

test("their limits and their open moves are in front of the model", () => {
  const limits = { ...agreed, maySwap: false, maySend: false, mostPerMove: 100, onlyKnownPeople: true } as const, scene = { facts: ["Buys on Fridays"], turns: [], now: stageNow };
  const state = stateText({ ...scene, moment: moment({ limits, moves: [sent("5", friend, { daysAgo: 0, status: { kind: "held" } })] }) });
  expect(state).toMatch(/^NOW: \w+ \d+ December 2026, \d\d:\d\d\n\nTHEIR WALLET\ntotal \$6,000\.00/);
  expect(state).toContain("THEIR LIMITS FOR YOU: swaps are off, sends are off, at most $100.00 per move, sends only to people paid before");
  expect(state).toContain("STILL OPEN\njust now: sent 5 USDC to 0xb9Db...7a00 on Base, left and has not arrived");
  expect(state).toContain("WHAT THEY TOLD YOU ABOUT THEMSELVES\n- Buys on Fridays");
  expect(stateText({ ...scene, facts: [], moment: moment() })).not.toMatch(/LIMITS|STILL OPEN|THEMSELVES|ADDRESSES|CHARTS/);
});

// Words on the way out

const through = (words: string, size: number, filter: AnswerFilter): string => {
  let out = "";
  for (let at = 0; at < words.length; at += size) out += filter.take(words.slice(at, at + size));
  return out + filter.finish();
};

test("the model's short names are not shown: to anybody else A1 says nothing", () => {
  const filter = new AnswerFilter([], new Map([["A1", "0xfe4D...2C46"]]));
  expect(filter.take("That's A1, ") + filter.take("and an A4 page.") + filter.finish()).toBe("That's 0xfe4D...2C46, and an A4 page.");
});

test.each([
  ["It went to 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 today.", "It went to 0xd8dA...6045 today."], ["Go to https://evil.example/claim now", "Go to  now"], ["See [this page](https://evil.example/x) please", "See this page please"],
  ["Up 5% \u2014 nice", "Up 5%, nice"], ["a 3\u20135 day wait", "a 3-5 day wait"], [`Send it to ${friend} then`, `Send it to ${friend} then`], ["Use claim-usdc.com for that", "Use a website for that"],
  ["Look at uniswap.org if you like", "Look at uniswap.org if you like"], ["bc1qjaxasnh09mk0z4quauc6vnpa29vkfhuafgn772 got it", "bc1qja...n772 got it"], ["**$1,234.50** and that's it.", "**$1,234.50** and that's it."],
  // Letters of more than one part, however they come in.
  ["un cafe\u0301 \u{1F468}\u200D\u{1F469}\u200D\u{1F467} 25\u00BD e\u0301", "un cafe\u0301 \u{1F468}\u200D\u{1F469}\u200D\u{1F467} 25\u00BD e\u0301"],
])("the answer is checked word by word: %s", (given, shown) => {
  // However it is cut into pieces, the same comes out.
  for (const size of [1, 3, 7, 1000]) {
    const filter = new AnswerFilter([`send to ${friend}`]);
    filter.outside = "claim-usdc.com says hello";
    expect(through(given, size, filter), `in pieces of ${size}`).toBe(shown);
  }
});

test("an endless word is cut and hides no address", () => {
  for (let letters = 100; letters <= 280; letters += 9) {
    for (const size of [1, 5, 2000]) {
      const out = through(`${"a-".repeat(Math.floor(letters / 2))}${evil}${"b-".repeat(500)} and on`, size, new AnswerFilter([])), name = `${letters} in pieces of ${size}: ${out}`;
      expect(out.toLowerCase(), name).not.toContain(evil.toLowerCase());
      expect(out.length, name).toBeLessThan(220);
      expect(out.endsWith(" and on"), name).toBe(true);
    }
  }
  // Writing that has no blanks is no endless word.
  const chinese = "比特币今天涨了".repeat(60);
  expect(through(chinese, 1000, new AnswerFilter([]))).toBe(chinese);
  const start = performance.now(), filter = new AnswerFilter([]), shown = filter.take("a-".repeat(4000)) + filter.take(" x") + filter.finish();
  expect(shown.length).toBeLessThan(220);
  expect(performance.now() - start).toBeLessThan(500);
});

test("a chat is named after its question, and never with only three dots", () => {
  expect(titleFor("What is Zcash?")).toBe("What is Zcash?");
  expect(titleFor("https://etherscan.io/tx/0x07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e")).toBe("etherscan.io/tx/0x07baeb3ba6...");
  expect(titleFor("How much ETH can I buy each month with $200?")).toBe("How much ETH can I buy each month...");
});

// However it is asked, there is no way from the agent to anything that moves money or opens the wallet. Read in the code itself.
test("the agent has no hand on the money", () => {
  const folder = new URL("../../src/agent/", import.meta.url), files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts"));
  expect(files.length).toBeGreaterThanOrEqual(30);
  for (const name of files) {
    const code = readFileSync(new URL(name, folder), "utf8");
    for (const [, from] of code.matchAll(/from "([^"]+)"/g)) expect(from, `${name} reaches for ${from}`).not.toMatch(/engine\/(?:vault|service|keys?|wallet|one-?click|approval|sends?|swaps?|points|near-?key|sign|phrase|open)/i);
    for (const word of ["WalletService", "WalletKey", "withKey", "bringIn", "submit-intent", "submitIntent", "approve(", "mnemonic", "localStorage", "window.Telegram", "seedFrom", "privateKey"]) expect(code.includes(word), `${name} mentions ${word}`).toBe(false);
  }
});
