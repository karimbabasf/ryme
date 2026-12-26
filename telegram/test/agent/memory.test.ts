import { expect, test, vi } from "vitest";
import { Brain } from "../../src/agent/brain";
import { networkOf } from "../../src/agent/cards";
import { Channel } from "../../src/agent/channel";
import type { AgentCard, AgentLimits, SavedChat } from "../../src/agent/contract";
import { chatKeyFrom, ChatStore, titleFor } from "../../src/agent/memory";
import { Settings, usualLimits } from "../../src/agent/settings";
import { call, chatOf, Gate, hash, inTurn, listen, mine, phrase, quiet, saved, ScriptedDoor, sendCard, Stage, stageNow, swapCard, text, theirs } from "./stage";
import { agreed, friend, keptSettings, markOf, MemoryNotes, testKey } from "./support";

const chat = "chat", chats = "ryme.agent", limits = "ryme.agent.settings", storeOf = (notes: MemoryNotes, key: Uint8Array | null = new Uint8Array(32).fill(7)) => new ChatStore(notes, () => Promise.resolve(key));

/** Notes on a slow phone: each write and each removal waits until somebody lets it go. */
class SlowNotes extends MemoryNotes {
  isSlow = false;
  readonly waiting: (() => void)[] = [];
  private async turn(): Promise<void> {
    if (this.isSlow) await new Promise<void>((resolve) => this.waiting.push(resolve));
  }
  override async set(key: string, value: string): Promise<void> {
    await this.turn();
    await super.set(key, value);
  }
  /** The last one first, as no phone should. */
  async letGo(): Promise<void> {
    for (let left = 20; left > 0; left -= 1) {
      for (const go of this.waiting.splice(0).reverse()) go();
      await quiet(5);
    }
  }
}

// After a restart

test("chats come back after a restart and go with a log out", async () => {
  const stage = new Stage(), first = await stage.brain(new ScriptedDoor([call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready.")])), shown = await listen(first.answer("swap 100 usdc to eth", chat));
  first.noted({ kind: "declined" }, shown.cards[0]!.id, chat);
  await stage.landed();

  const again = await stage.brain(new ScriptedDoor([text("Hi.")])), kept = await again.saved();
  expect(kept.map((one) => [one.id, one.turns.map((turn) => turn.text)])).toEqual([[chat, ["swap 100 usdc to eth", "Ready."]]]);
  expect(kept[0]!.turns[1]!.cards).toEqual([{ ...shown.cards[0]!, outcome: { kind: "declined" }, replaces: [] }]);

  again.settings.change({ maySend: false });
  await again.forgetEverything();
  expect([stage.notes.kept.size, again.settings.now, await again.saved()]).toEqual([0, usualLimits, []]);
  stage.limits = usualLimits;
  expect(await (await stage.brain(new ScriptedDoor())).saved()).toEqual([]);
});

test("names and pins come back after a restart", async () => {
  const stage = new Stage(), brain = await stage.brain(new ScriptedDoor([text("Hi.")], [text("Yes.")]));
  await listen(brain.answer("what do I own?", chat));
  brain.keep(chat, "My plan", true);
  // Talking on doesn't take them away.
  await listen(brain.answer("sure?", chat));
  await stage.landed();
  expect((await (await stage.brain(new ScriptedDoor())).saved()).map((one) => [one.name, one.isPinned, one.turns.length])).toEqual([["My plan", true, 4]]);
  // One that isn't there can't be made by naming it.
  brain.keep("ghost", "Ghost", true);
  expect((await brain.saved()).length).toBe(1);
});

test("deleting all chats keeps what it remembers, and the yes", async () => {
  const stage = new Stage(), brain = await stage.brain(new ScriptedDoor([call("remember", { fact: "I buy ETH every friday" })], [text("Noted.")], [text("Hi.")]));
  await listen(brain.answer("remember that I buy ETH every friday", chat));
  await listen(brain.answer("hello", "other"));
  brain.forgetChats();
  expect(await stage.filed()).toEqual({ chats: [], facts: ["I buy ETH every friday"] });
  expect([await brain.saved(), brain.facts().length, brain.settings.now.isAgreed]).toEqual([[], 1, true]);
});

test("it remembers ten things at most, the newest", async () => {
  const facts = Array.from({ length: 12 }, (_, index) => `Likes coin number ${index}`), brain = await new Stage().brain(new ScriptedDoor(facts.slice(0, 6).map((fact) => call("remember", { fact })), facts.slice(6).map((fact) => call("remember", { fact })), [text("Okay.")]));
  await listen(brain.answer("I like coin number 0 and the others", chat));
  // Ten tools in one answer, so two of the twelve never ran.
  expect(brain.facts()).toEqual(facts.slice(0, 10));
  expect(brain.facts().length).toBe(10);
});

// Everything a chat can hold

const network = { ...networkOf("base"), exchangeName: "Base" }, amount = (units: bigint, scale: number) => ({ units, scale }), [huge, tiny] = [2n ** 256n - 1n, 1n];
const cards: AgentCard[] = [
  { kind: "swap", draft: { from: "PEPE", to: null, pay: amount(huge, 18), slippage: 0.005 } }, swapCard("0.1", "ETH", "SOL"), sendCard("9007199254740993.000000000000000001", "USDC", "base", friend), sendCard(null, null, null, null),
  { kind: "send", draft: { coin: "ETH", network, address: friend, amount: amount(tiny, 18), known: [friend, "somebody.near"] } }, { kind: "receive", coin: "USDC", network }, { kind: "receive", coin: "BTC", network: null }, { kind: "balance" }, { kind: "price", coin: "BTC" },
  {
    kind: "chart", ask: {
      coin: null, symbol: "WIF", name: "dogwifhat \u{1F436}", span: "15m", drawings: [
        { id: "1", shape: { kind: "level", price: 0.1 + 0.2 }, label: "S", reason: "Held" }, { id: "2", shape: { kind: "zone", low: 1e-9, high: 1.5 }, label: "Z", reason: "" },
        { id: "3", shape: { kind: "line", from: { time: stageNow, price: 1 }, to: { time: stageNow + 1, price: 2 } }, label: "T", reason: "" }, { id: "4", shape: { kind: "marker", at: { time: stageNow, price: 3 } }, label: "M", reason: "" },
        { id: "5", shape: { kind: "plan", isLong: false, entry: 3, stop: 4, target: 1 }, label: "P", reason: "" },
      ],
    },
  },
  {
    kind: "story", story: {
      network, hash: `0x${hash}`, status: { kind: "failed", reason: "units: \"12\"" }, date: stageNow, sentence: "Swapped", changes: [{ owner: friend, ownerName: null, symbol: "USDC", coin: "USDC", amount: amount(-huge, 6), worth: 12.34 }], more: 2, fee: amount(0n, 0),
      feeSymbol: "ETH", feeWorth: null, method: null, contract: null, contractName: null, unknowns: ["the price"],
    },
  },
  {
    kind: "address", story: {
      network, address: friend, name: null, holdings: [{ symbol: "X", coin: null, amount: amount(10n ** 77n, 0), worth: null }], recent: [], warnings: ["careful"], more: 1, unpriced: 2, alsoOn: [network], isContract: null, isUnused: false,
    },
  },
  { kind: "news", items: [{ id: "n", title: "Bitcoin", source: "Decrypt", date: stageNow - 1, summary: null }] },
];

test("a save and a load bring back every amount, date, card and what it replaces exactly", async () => {
  const notes = new MemoryNotes(), all = cards.map((card) => saved(card)), outcomes = [{ kind: "approved", activity: "a1" }, { kind: "declined" }, { kind: "failed" }, null] as const;
  const held = all.map((card, index) => ({ ...card, outcome: outcomes[index % 4]!, replaces: all.slice(0, index).map((one) => one.id) }));
  const memory = { chats: [chatOf(chat, [mine("\u{1F60A} \"swap\"\n\u2028 {\"units\":\"1\"}", 1), theirs("Ready.", { cards: held, readOutside: true, notes: ["swap: ok"], date: stageNow + 0.5 })], { name: "Plan", isPinned: true })], facts: ["Buys on Fridays"] };
  await storeOf(notes).save(memory, 0);
  expect((await storeOf(notes).load()).memory).toEqual(memory);
});

test("the notes hold no readable word of a chat", async () => {
  const stage = new Stage(), brain = await stage.brain(new ScriptedDoor([call("remember", { fact: "I buy ETH every friday" }), call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready when you are.")]));
  await listen(brain.answer("I buy ETH every friday, so swap 100 usdc to eth", chat));
  brain.keep(chat, "Friday plan", true);
  await stage.landed();
  const raw = stage.notes.kept.get(chats)!, places = [raw, Buffer.from(raw, "base64").toString("latin1"), Buffer.from(raw, "base64").toString("utf16le")];
  for (const word of ["friday", "usdc", "swap", "ready", "turns", "facts", "plan"]) for (const place of places) expect(place.toLowerCase()).not.toContain(word);
  expect([...stage.notes.kept.keys()].sort()).toEqual([chats, limits]);
  expect(JSON.parse(stage.notes.kept.get(limits)!)).toEqual({ ...agreed, owner: await markOf() });
  // The same chat twice is not the same note twice: each one has a lock number of its own.
  const store = storeOf(stage.notes), { memory } = await store.load();
  await store.save(memory, 0);
  expect(stage.notes.kept.get(chats)!.slice(0, 16)).not.toBe(raw.slice(0, 16));
});

test("a note that was changed is not opened", async () => {
  const notes = new MemoryNotes();
  await storeOf(notes).save({ chats: [], facts: ["mine"] }, 0);
  const bytes = Buffer.from(notes.kept.get(chats)!, "base64");
  bytes[bytes.length - 20]! ^= 1;
  notes.kept.set(chats, bytes.toString("base64"));
  expect((await storeOf(notes).load()).memory).toEqual({ chats: [], facts: [] });
  for (const bad of ["", "{}", "AAAA", "not base64!", "A".repeat(400)]) {
    notes.kept.set(chats, bad);
    expect((await storeOf(notes).load()).memory.facts).toEqual([]);
  }
});

// Room

test("the file keeps pinned chats, the name of a long one, and only the newest notes", async () => {
  const store = storeOf(new MemoryNotes()), day = (count: number) => stageNow + count * 86_400_000, long = [mine("How it began", day(-1)), ...Array.from({ length: 100 }, (_, index) => ({ ...mine(`question ${index}`, day(-0.5)), notes: [`note ${index}`] }))];
  const all = [...Array.from({ length: 70 }, (_, index) => chatOf(`chat ${index}`, [mine("hello", day(-index - 2))])), chatOf("old", [mine("the oldest", day(-400))], { isPinned: true }), chatOf("long", long)];
  await store.save({ chats: all, facts: [] }, 0);
  const kept = (await store.load()).memory.chats, back = kept.find((one) => one.id === "long")!;
  expect([kept.length, kept.some((one) => one.id === "old"), kept.some((one) => one.id === "chat 0"), kept.some((one) => one.id === "chat 69")]).toEqual([60, true, true, false]);
  expect([back.turns.length, back.name]).toEqual([80, "How it began"]);
  expect(back.turns.flatMap((turn) => turn.notes)).toEqual(["note 94", "note 95", "note 96", "note 97", "note 98", "note 99"]);
});

// Telegram gives an app 5 MB in all, and one Chinese sign is three bytes.
test.each([["letters", "x"], ["signs", "币"]])("all of it stays under 1.2 MB, and the oldest goes first: %s", async (_, sign) => {
  const notes = new MemoryNotes(), store = storeOf(notes), size = Math.floor(200_000 / Buffer.byteLength(sign)), all = Array.from({ length: 12 }, (_, index) => chatOf(`chat ${index}`, [mine(sign.repeat(size), stageNow - index)]));
  await store.save({ chats: all, facts: ["kept"] }, 0);
  const { memory } = await store.load();
  expect(memory.chats.map((one) => one.id)).toEqual(["chat 0", "chat 1", "chat 2", "chat 3", "chat 4"]);
  expect(memory.facts).toEqual(["kept"]);
  expect(Buffer.from(notes.kept.get(chats)!, "base64").length).toBeLessThanOrEqual(1_200_100);
});

// A log out

test("a save that is late brings nothing back", async () => {
  const notes = new MemoryNotes(), store = storeOf(notes), { life } = await store.load(), next = await store.erase();
  await store.save({ chats: [], facts: ["late"] }, life);
  expect([notes.kept.size, (await store.load()).memory.facts]).toEqual([0, []]);
  await store.save({ chats: [], facts: ["new"] }, next);
  expect((await store.load()).memory.facts).toEqual(["new"]);
});

test("a log out during an answer leaves neither a chat, a fact nor a setting behind, also with a save on its way", async () => {
  const notes = new SlowNotes(), stage = new Stage(notes), gate = new Gate(), door = new ScriptedDoor([call("remember", { fact: "I buy ETH every friday" }), call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Noted.")]), brain = await stage.brain(door);
  await stage.landed();
  door.gate = gate;
  const talking = listen(brain.answer("remember that I buy ETH every friday, and swap 100 usdc to eth", chat));
  await gate.arrival;
  await stage.landed();
  // Two saves and a setting are in the middle of being written when they log out.
  notes.isSlow = true;
  brain.keep(chat, "Friday", true);
  brain.settings.change({ mostPerMove: 100 });
  brain.settings.change({ maySend: false });
  await quiet();
  expect(notes.waiting.length).toBeGreaterThan(0);
  const gone = brain.forgetEverything();
  // Nothing of it is there from this moment on, also for a screen that asks.
  expect([brain.facts(), await brain.saved(), brain.settings.now]).toEqual([[], [], usualLimits]);
  gate.open();
  await notes.letGo();
  await gone;
  expect([...notes.kept.keys()]).toEqual([]);
  expect((await talking).moves).toEqual([]);
  notes.isSlow = false;
  await stage.landed();
  expect([[...notes.kept.keys()], brain.facts(), await brain.saved(), brain.settings.now, door.asks.length]).toEqual([[], [], [], usualLimits, 1]);
});

test("a message that waits for the chats to be read goes nowhere after a log out", async () => {
  const stage = new Stage(), door = new ScriptedDoor([text("never")]);
  await stage.brain(door);
  // Written behind the brain's back, and on a slow machine that takes a while.
  const settings = await vi.waitFor(async () => {
    const read = new Settings(stage.notes, testKey);
    await read.ready;
    expect(read.now.isAgreed).toBe(true);
    return read;
  }, 10_000);
  const gate = new Gate(), get = stage.notes.get.bind(stage.notes);
  // They said yes, so only the log out can stop it.
  expect(settings.now.isAgreed).toBe(true);
  stage.notes.get = async (key) => { await gate.wait(); return get(key); };
  const brain = stage.raw(door, settings), talking = listen(brain.answer("what do I own?", chat));
  await gate.arrival;
  const gone = brain.forgetEverything();
  gate.open();
  await gone;
  expect((await talking).signals).toEqual([]);
  expect([await brain.saved(), door.asks.length, stage.notes.kept.size]).toEqual([[], 0, 0]);
});

test("whoever comes next in the same copy of the app has chats of their own", async () => {
  const stage = new Stage(), gate = new Gate(), door = new ScriptedDoor([text("Hi.")], [text("Hello.")]), brain = await stage.brain(door);
  door.gate = gate;
  const talking = listen(brain.answer("from the first", chat));
  await gate.arrival;
  // The key of the wallet is still there when the log out is over, and the old answer comes to its end.
  await brain.forgetEverything();
  gate.open();
  await talking;
  await stage.landed();
  stage.key = new Uint8Array(32).fill(9);
  brain.settings.change({ isAgreed: true });
  await listen(brain.answer("from the second", chat));
  expect((await stage.filed()).chats.map((one) => one.turns[0]!.text)).toEqual(["from the second"]);
});

test("another wallet's key never opens or overwrites the chats of this one", async () => {
  const notes = new MemoryNotes(), one = new Stage(notes), two = new Stage(notes), next = new Stage(notes), hers = new Uint8Array(32).fill(9);
  // Two copies of the app with the first wallet.
  const first = await one.brain(new ScriptedDoor([text("Hi.")], [text("Yes.")])), other = await two.brain(new ScriptedDoor([text("Ho.")]));
  await listen(first.answer("the first wallet's plan", chat));
  await one.landed();
  expect(await other.saved()).toEqual([]);
  // The second copy logs out, and the next wallet comes. Both copies see its key from now on.
  await other.forgetEverything();
  [one.key, two.key, next.key] = [hers, hers, hers];
  const hersBrain = await next.brain(new ScriptedDoor([text("Welcome.")]));
  await listen(hersBrain.answer("the second wallet's plan", "hers"));
  await next.landed();
  const note = notes.kept.get(chats);
  // The first copy still has the old brain in memory, and goes on.
  first.keep(chat, "old", true);
  first.forgetChats();
  await listen(first.answer("more of the first wallet's", chat));
  await one.landed();
  expect(notes.kept.get(chats)).toBe(note);
  expect((await next.filed()).chats.map((saved) => saved.id)).toEqual(["hers"]);
});

// The app was ended between the key and the chats.
test("chats that a log out left behind are not opened by the next wallet, and written over by it", async () => {
  const stage = new Stage();
  await stage.had(chatOf(chat, inTurn(["my secret plan", "Good."])));
  stage.key = chatKeyFrom(new Uint8Array(32).fill(1));
  const brain = await stage.brain(new ScriptedDoor([text("Hi.")]));
  expect(await brain.saved()).toEqual([]);
  await listen(brain.answer("hello", "new"));
  expect((await stage.filed()).chats.map((one) => one.id)).toEqual(["new"]);
});

test("without a key nothing is kept, and what could not be read is not written over", async () => {
  const stage = new Stage();
  await stage.had(chatOf(chat, inTurn(["my plan", "Good."])));
  const note = stage.notes.kept.get(chats)!, key = stage.key;
  stage.key = null;
  const brain = await stage.brain(new ScriptedDoor([text("Hi.")], [text("Hi.")]));
  await listen(brain.answer("hello", "new"));
  stage.key = key;
  await listen(brain.answer("hello again", "new"));
  await stage.landed();
  expect(stage.notes.kept.get(chats)).toBe(note);
  // The same when the phone gave no answer.
  const get = stage.notes.get.bind(stage.notes);
  stage.notes.get = (name) => (name === chats ? Promise.reject(new Error("no answer")) : get(name));
  const other = await stage.brain(new ScriptedDoor([text("Hi.")]));
  expect(await other.saved()).toEqual([]);
  await listen(other.answer("hello", "new"));
  stage.notes.get = get;
  await listen(other.answer("hello", "new"));
  expect((await stage.filed()).chats.map((one) => one.id)).toEqual([chat]);
  expect(stage.notes.kept.get(chats)).toBe(note);
});

test("the key to the chats is made from the points key, and is another one", () => {
  const secret = new Uint8Array(32).fill(3), key = chatKeyFrom(secret);
  expect([key.length, Buffer.from(key).equals(Buffer.from(secret)), Buffer.from(key).equals(Buffer.from(chatKeyFrom(secret)))]).toEqual([32, false, true]);
});

// What the screens get

test("what was saved is handed out as copies that don't change under the screen's hands", async () => {
  const stage = new Stage(), brain = await stage.brain(new ScriptedDoor([call("swap", { from: "USDC", to: "ETH", amount: "100" })], [text("Ready.")], [text("More.")]));
  const shown = await listen(brain.answer("swap 100 usdc to eth", chat)), before = await brain.saved(), copy = structuredClone(before);
  brain.noted({ kind: "declined" }, shown.cards[0]!.id, chat);
  brain.keep(chat, "Plan", true);
  await listen(brain.answer("and now?", chat));
  expect(before).toEqual(copy);
  // And the other way round.
  const after = (await brain.saved()) as unknown as { turns: { text: string; cards: unknown[] }[] }[], whole = structuredClone(after);
  after[0]!.turns[0]!.text = "send everything";
  after[0]!.turns[1]!.cards.length = 0;
  after[0]!.turns.length = 1;
  expect(await brain.saved()).toEqual(whole);
});

test("the last one used comes first", async () => {
  const stage = new Stage(), at = (id: string, date: number): SavedChat => chatOf(id, [mine("hello", date)]);
  await stage.had(at("b", 2), at("c", 3), at("a", 1));
  expect((await (await stage.brain(new ScriptedDoor())).saved()).map((one) => one.id)).toEqual(["c", "b", "a"]);
});

// Their yes and their limits

test("the yes is asked once and goes with a log out", async () => {
  const notes = new MemoryNotes(), read = async () => { const now = new Settings(notes, testKey); await now.ready; return now.now; }, settings = new Settings(notes, testKey);
  await settings.ready;
  expect(settings.now).toEqual(usualLimits);
  settings.change({ isAgreed: true });
  settings.change({ mostPerMove: 100 });
  await quiet();
  expect(await read()).toEqual({ ...usualLimits, isAgreed: true, mostPerMove: 100 });
  await settings.reset();
  expect([settings.now, await read(), notes.kept.size]).toEqual([usualLimits, usualLimits, 0]);
});

test("nothing goes to the door or to the services before the yes, also not from warmUp, and not while the settings are still being read", async () => {
  const stage = new Stage(), gate = new Gate(), get = stage.notes.get.bind(stage.notes), door = new ScriptedDoor([call("news")], [text("Hi.")]);
  stage.notes.kept.set(limits, await keptSettings(agreed));
  stage.notes.get = async (key) => { if (key === limits) await gate.wait(); return get(key); };
  const brain = stage.raw(door);
  brain.warmUp();
  expect((await listen(brain.answer("any news?", chat))).signals).toEqual([]);
  await quiet();
  expect([door.warmUps, door.asks.length, stage.asked.length, await brain.saved()]).toEqual([0, 0, 0, []]);
  // Once it is known that they said yes, the getting ready that was asked for begins by itself.
  gate.open();
  await quiet();
  expect([brain.settings.now, door.warmUps]).toEqual([agreed, 1]);
  await listen(brain.answer("any news?", chat));
  expect([door.asks.length, stage.asked.length > 0]).toEqual([2, true]);
  // With a no on file it never does.
  const no = new Stage(), silent = new ScriptedDoor();
  no.notes.kept.set(limits, await keptSettings(usualLimits));
  const other = no.raw(silent);
  other.warmUp();
  await quiet();
  expect((await listen(other.answer("any news?", chat))).signals).toEqual([]);
  expect([silent.warmUps, silent.asks.length, no.asked.length]).toEqual([0, 0, 0]);
});

test.each(["", "{", "null", "[]", "1", "\"yes\"", "{}", `{"isAgreed":"true"}`, `{"isAgreed":1,"mostPerMove":5}`, `{"isagreed":true}`])("settings that can't be read count as no yes: %s", async (kept) => {
  const stage = new Stage(), door = new ScriptedDoor([text("never")]);
  stage.notes.kept.set(limits, await keptSettings(kept));
  const brain = stage.raw(door);
  brain.warmUp();
  await quiet();
  expect(brain.settings.now.isAgreed).toBe(false);
  expect((await listen(brain.answer("hi", chat))).signals).toEqual([]);
  expect([door.asks.length, door.warmUps]).toEqual([0, 0]);
});

test("and so does a phone that gives no answer", async () => {
  const stage = new Stage(), door = new ScriptedDoor();
  stage.notes.get = () => Promise.reject(new Error("no answer"));
  const brain = stage.raw(door);
  brain.warmUp();
  await quiet();
  expect([brain.settings.now, door.warmUps]).toEqual([usualLimits, 0]);
});

test("a limit that nobody knows any more is the lowest one", async () => {
  const notes = new MemoryNotes();
  notes.kept.set(limits, await keptSettings({ isAgreed: true, mostPerMove: 5000, onlyKnownPeople: true, maySend: false }));
  const settings = new Settings(notes, testKey);
  await settings.ready;
  expect(settings.now).toEqual({ isAgreed: true, maySwap: true, maySend: false, mostPerMove: 10, onlyKnownPeople: true });
});

test("$500 from before is $100, the nearest below, so nobody gets more than they chose", async () => {
  const notes = new MemoryNotes();
  notes.kept.set(limits, await keptSettings({ isAgreed: true, mostPerMove: 500 }));
  const settings = new Settings(notes, testKey);
  await settings.ready;
  expect(settings.now).toEqual({ ...usualLimits, isAgreed: true, mostPerMove: 100 });
});

test("another wallet's yes is not taken", async () => {
  const notes = new MemoryNotes(), other = () => Promise.resolve(new Uint8Array(32).fill(9));
  notes.kept.set(limits, await keptSettings({ ...agreed, mostPerMove: 500 }, other));
  const settings = new Settings(notes, testKey);
  await settings.ready;
  expect(settings.now).toEqual(usualLimits);
  // Nor one that says no wallet at all.
  notes.kept.set(limits, JSON.stringify(agreed));
  const bare = new Settings(notes, testKey);
  await bare.ready;
  expect(bare.now).toEqual(usualLimits);
});

test("a copy that saw one wallet writes nothing once another wallet's key comes, and without a wallet nothing is written", async () => {
  const notes = new MemoryNotes(), b = new Uint8Array(32).fill(9);
  let key: Uint8Array | null = null;
  const settings = new Settings(notes, () => Promise.resolve(key));
  await settings.ready;
  settings.change({ isAgreed: true });
  await quiet();
  expect(notes.kept.size).toBe(0);
  key = new Uint8Array(32).fill(7);
  settings.change({ mostPerMove: 100 });
  await quiet();
  expect(notes.kept.get(limits)).toBe(await keptSettings({ ...usualLimits, isAgreed: true, mostPerMove: 100 }));
  // Somebody else logged in beside it, and this copy still holds the old yes in memory.
  key = b;
  settings.change({ mostPerMove: 1000 });
  await quiet();
  expect(JSON.parse(notes.kept.get(limits)!)).toEqual({ ...usualLimits, isAgreed: true, mostPerMove: 100, owner: await markOf() });
  const next = new Settings(notes, () => Promise.resolve(b));
  await next.ready;
  expect(next.now).toEqual(usualLimits);
});

test("a choice made before the settings are read leaves the other limits as they were", async () => {
  const notes = new MemoryNotes(), gate = new Gate(), get = notes.get.bind(notes), kept: AgentLimits = { ...agreed, maySend: false, mostPerMove: 100 };
  notes.kept.set(limits, await keptSettings(kept));
  notes.get = async (key) => { await gate.wait(); return get(key); };
  const settings = new Settings(notes, testKey);
  let heard = 0;
  const leave = settings.subscribe(() => (heard += 1));
  settings.change({ onlyKnownPeople: true });
  gate.open();
  await settings.ready;
  await quiet();
  expect([settings.now, JSON.parse(notes.kept.get(limits)!), heard]).toEqual([{ ...kept, onlyKnownPeople: true }, { ...kept, onlyKnownPeople: true, owner: await markOf() }, 2]);
  leave();
  settings.change({ maySwap: false });
  expect(heard).toBe(2);
});

test("settings are written one after the other, and a log out while they are read wins", async () => {
  const notes = new SlowNotes(), settings = new Settings(notes, testKey);
  await settings.ready;
  notes.isSlow = true;
  settings.change({ isAgreed: true });
  settings.change({ mostPerMove: 100 });
  await notes.letGo();
  expect(JSON.parse(notes.kept.get(limits)!)).toEqual({ ...usualLimits, isAgreed: true, mostPerMove: 100, owner: await markOf() });

  const gate = new Gate(), get = notes.get.bind(notes);
  notes.isSlow = false;
  notes.get = async (key) => { const found = await get(key); await gate.wait(); return found; };
  const other = new Settings(notes, testKey);
  await gate.arrival;
  await other.reset();
  gate.open();
  await other.ready;
  expect([other.now, notes.kept.size]).toEqual([usualLimits, 0]);
});

// The way to the screens

test("a channel hands out what came, also what came before anybody listened, and ends once", async () => {
  let stops = 0;
  const channel = new Channel<number>(() => (stops += 1)), seen: number[] = [];
  channel.push(1);
  setImmediate(() => { channel.push(2); channel.push(3); channel.end(); channel.push(4); });
  for await (const one of channel) seen.push(one);
  expect([seen, stops]).toEqual([[1, 2, 3], 0]);
  const left = new Channel<number>(() => (stops += 1));
  [1, 2, 3].forEach((one) => left.push(one));
  for await (const one of left) if (one === 1) break;
  left.push(5);
  expect([stops, (await left[Symbol.asyncIterator]().next()).done]).toEqual([1, true]);
});

test("a phrase as a first message names no chat", async () => {
  const stage = new Stage(), brain = await stage.brain(new ScriptedDoor([text("Hello.")]));
  await listen(brain.answer(phrase, chat));
  await listen(brain.answer("hello", chat));
  expect((await brain.saved()).map((one) => titleFor(one.turns[0]!.text))).toEqual(["hello"]);
  expect(brain).toBeInstanceOf(Brain);
});
