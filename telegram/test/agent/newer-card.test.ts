import { expect, test } from "vitest";
import type { Brain } from "../../src/agent/brain";
import { isMoney } from "../../src/agent/cards";
import type { CardOutcome } from "../../src/agent/contract";
import type { ModelPiece } from "../../src/agent/door";
import { call, listen, ScriptedDoor, type Shown, Stage, text } from "./stage";
import { friend, stranger } from "./support";

/** Two cards for one wish are two ways to pay for it. What the person says decides which card stays, with a model that does what it was asked. */

/** One message, the cards the model fills in for it, and what it says then. "100 USDC ETH" is a swap, "25 USDC base friend" a send. */
type Step = [says: string, cards: string[], answer?: string];
const chat = "chat";

function asked(card: string): ModelPiece {
  const [amount, coin, place, to] = card.split(" ");
  return to === undefined ? call("swap", { amount, from: coin, to: place }) : call("send", { amount, coin, network: place, to: to === "friend" ? friend : stranger });
}
const full = (says: string): string => says.replaceAll("FRIEND", friend).replaceAll("NEW", stranger);
/** Calls what it was given for each message, then says its line. */
const phrased = (steps: readonly Step[]): ScriptedDoor => new ScriptedDoor(...steps.flatMap(([, cards, answer = "Ready."]) => [...(cards.length === 0 ? [] : [cards.map(asked)]), [text(answer)]]));

/** The places of the cards that were replaced, in the order the cards came. */
async function talk(steps: readonly Step[], between: (brain: Brain, index: number, shown: Shown) => void = () => undefined): Promise<{ replaced: number[]; brain: Brain; door: ScriptedDoor }> {
  const door = phrased(steps), stage = new Stage(), brain = await stage.brain(door), cards: string[] = [], gone = new Set<string>();
  for (const [index, [says, wanted]] of steps.entries()) {
    const shown = await listen(brain.answer(full(says), chat));
    expect(shown.moves.length, `${says}: ${door.told.at(-1) ?? ""}`).toBe(wanted.length);
    cards.push(...shown.cards.filter((one) => isMoney(one.card)).map((one) => one.id));
    for (const id of shown.replaced) gone.add(id);
    between(brain, index, shown);
  }
  // The file says the same as the screen was told.
  const kept = ((await brain.saved())[0]?.turns ?? []).flatMap((turn) => turn.cards).flatMap((card) => card.replaces);
  expect(new Set(kept)).toEqual(gone);
  return { replaced: cards.flatMap((id, index) => (gone.has(id) ? [index] : [])), brain, door };
}
const first: Step = ["swap 100 USDC to ETH", ["100 USDC ETH"]];

test.each([
  ["make it 50", "50 USDC ETH"], ["only 50 please", "50 USDC ETH"], ["half of that", "50 USDC ETH"], ["swap 50 USDC to ETH", "50 USDC ETH"], ["que sean 50", "50 USDC ETH"], ["and make it 50", "50 USDC ETH"], ["no, to SOL", "100 USDC SOL"], ["SOL instead", "100 USDC SOL"],
  ["SOL please", "100 USDC SOL"], ["make it SOL", "100 USDC SOL"], ["actually I'd rather have SOL", "100 USDC SOL"], ["mejor a SOL", "100 USDC SOL"], ["lieber SOL", "100 USDC SOL"], ["换成SOL", "100 USDC SOL"], ["no, 50 to SOL", "50 USDC SOL"],
  ["swap 50 USDC to SOL instead", "50 USDC SOL"], ["sorry, I meant 50 USDC to SOL", "50 USDC SOL"], ["pay with SOL", "1 SOL ETH"], ["not ETH, SOL", "100 USDC SOL"], ["cancel that, swap 50 USDC to SOL", "50 USDC SOL"], ["that's too much, 50", "50 USDC ETH"], ["now make it 50", "50 USDC ETH"],
])("a changed swap closes the old card: %s", async (says, card) => {
  const { replaced, brain, door } = await talk([first, [says, [card]]]);
  expect(replaced).toEqual([0]);
  // The model hears it too, or it goes on about two cards.
  expect(door.told.at(-1)).toContain("takes the place of the card before");
  await listen(brain.answer("which one is open?", chat));
  expect(door.asks.at(-1)!.messages.map((one) => one.text).join("\n")).toContain("swap card, 100 USDC to ETH: a newer card took its place");
});

test.each([
  ["also 50 to SOL", "50 USDC SOL"], ["and SOL", "100 USDC SOL"], ["SOL too please", "100 USDC SOL"], ["swap 50 USDC to SOL", "50 USDC SOL"], ["swap another 50 USDC to ETH", "50 USDC ETH"], ["and 50 to SOL as well", "50 USDC SOL"], ["swap 50 more to ETH", "50 USDC ETH"],
  ["swap 1 SOL to USDC", "1 SOL USDC"], ["swap 1 SOL to ETH", "1 SOL ETH"], ["y también 50 a SOL", "50 USDC SOL"], ["the same for SOL", "100 USDC SOL"], ["now SOL", "100 USDC SOL"], ["then do SOL", "100 USDC SOL"], ["send 25 USDC on Base to NEW", "25 USDC base new"],
])("a second move leaves the first open: %s", async (says, card) => {
  expect((await talk([first, [says, [card]]])).replaced).toEqual([]);
});

// Only a whole new one to somebody else leaves the first where it is.
test.each<[string, string, boolean]>([
  ["make it 30", "30 USDC base friend", true], ["on arbitrum instead", "25 USDC arbitrum friend", true], ["no, to NEW", "25 USDC base new", true], ["to NEW", "25 USDC base new", true], ["send 30 USDC on Base to FRIEND", "30 USDC base friend", true],
  ["send 0.1 ETH on Base to FRIEND", "0.1 ETH base friend", true], ["no, send 30 USDC on Base to NEW", "30 USDC base new", true], ["sorry, send 25 USDC on Base to NEW", "25 USDC base new", true], ["send 30 USDC to my mom", "30 USDC base new", true],
  // The card with the mistake on it closes too where the sentence can't be read.
  ["wrong address, send 25 USDC on Base to NEW", "25 USDC base new", true], ["scratch that, send 10 USDC on Base to NEW", "10 USDC base new", true], ["correction: send 25 USDC on Base to NEW", "25 USDC base new", true], ["wrong address, it's NEW", "25 USDC base new", true],
  ["send 25 USDC on Base to NEW", "25 USDC base new", false], ["also send 25 USDC on Base to NEW", "25 USDC base new", false],
])("one send is open at a time: %s", async (says, card, isReplaced) => {
  expect((await talk([["send 25 USDC on Base to FRIEND", ["25 USDC base friend"]], [says, [card]]])).replaced).toEqual(isReplaced ? [0] : []);
});

// "base is fine too" doesn't pay twice.
test.each([["base is fine too", "25 USDC base friend"], ["send 10 more USDC on Base to the same address", "10 USDC base friend"], ["and 10 to Dan", "10 USDC base new"], ["ok", "25 USDC arbitrum friend"]])("no second card for what cannot be read: %s", async (says, card) => {
  const door = phrased([["", ["25 USDC arbitrum friend"]], ["", [card]]]), brain = await new Stage().brain(door), one = await listen(brain.answer(full("send 25 USDC on Arbitrum to FRIEND"), chat)), two = await listen(brain.answer(says, chat));
  expect([one.moves.length, two.moves.length, two.replaced.length], door.told.at(-1)).toEqual([1, 0, 0]);
});

// With two of them open, a change is about the last one, a whole send about the one to the same person, and anything else closes both.
test("each of two sends", async () => {
  const two: Step[] = [["send 25 USDC on Base to FRIEND", ["25 USDC base friend"]], ["send 10 USDC on Base to NEW", ["10 USDC base new"]]];
  for (const [says, card, replaced] of [["make it 30", "30 USDC base new", [1]], ["send 30 USDC on Base to FRIEND", "30 USDC base friend", [0]], ["send 30 USDC to my mom", "30 USDC base new", [0, 1]]] as const) {
    expect((await talk([...two, [says, [card]]])).replaced, says).toEqual(replaced);
  }
  // One without a person on it is waiting for exactly this.
  expect((await talk([["send 25 USDC to my mom", ["25 USDC base new"]], ["send 25 USDC on Base to NEW", ["25 USDC base new"]]])).replaced).toEqual([0]);
});

test("each card of a split goes with its own new one", async () => {
  const split: Step = ["split 90 USDC over BTC, ETH and SOL", ["30 USDC BTC", "30 USDC ETH", "30 USDC SOL"]];
  expect((await talk([split])).replaced, "they came together").toEqual([]);
  expect((await talk([split, ["make it 120", ["40 USDC BTC", "40 USDC ETH", "40 USDC SOL"]]])).replaced).toEqual([0, 1, 2]);
  // It was one wish, so what takes all of it back closes all of it. Otherwise only the part they mean.
  const changes: [string, string[], number[]][] = [
    ["no, all of it to SOL", ["90 USDC SOL"], [0, 1, 2]], ["no, SOL", ["90 USDC SOL"], [0, 1, 2]], ["only BTC and ETH", ["45 USDC BTC", "45 USDC ETH"], [0, 1, 2]], ["BTC and ETH instead", ["45 USDC BTC", "45 USDC ETH"], [0, 1, 2]], ["no, NEAR", ["90 USDC NEAR"], [0, 1, 2]],
    ["make ETH 20", ["20 USDC ETH"], [1]], ["make the ETH one 20", ["20 USDC ETH"], [1]], ["no, make the ETH one 20", ["20 USDC ETH"], [1]], ["NEAR instead of ETH", ["30 USDC NEAR"], [1]], ["also 30 to NEAR", ["30 USDC NEAR"], []],
  ];
  for (const [says, cards, replaced] of changes) expect((await talk([split, [says, cards]])).replaced, says).toEqual(replaced);
  const amounts: Step = ["swap 50 USDC to ETH and 30 USDC to SOL", ["50 USDC ETH", "30 USDC SOL"]];
  for (const says of ["make ETH 40", "no, 40 to ETH"]) expect((await talk([amounts, [says, ["40 USDC ETH"]]])).replaced, says).toEqual([0]);
  // Two wishes in one message, and only one of them is changed.
  const two: Step = ["swap 50 USDC to ETH and 1 SOL to BTC", ["50 USDC ETH", "1 SOL BTC"]];
  expect((await talk([two, ["make the ETH one 30", ["30 USDC ETH"]]])).replaced).toEqual([0]);
  for (const says of ["NEAR instead of ETH", "no, to NEAR"]) expect((await talk([two, [says, ["50 USDC NEAR"]]])).replaced, says).toEqual([0]);
});

// Only a card about money takes the place of one. "No, show me my coins instead" leaves the swap where it is.
test.each(["100 USDC ETH", "25 USDC base friend"])("looking at something else closes nothing: %s", async (card) => {
  for (const [tool, fields] of [["balance", {}], ["receive", { coin: "USDC" }], ["price", { coin: "ETH" }]] as const) {
    const brain = await new Stage().brain(new ScriptedDoor([asked(card)], [text("Ready.")], [call(tool, fields)], [text("Here.")]));
    await listen(brain.answer(full(card.includes("base") ? "send 25 USDC on Base to FRIEND" : "swap 100 USDC to ETH"), chat));
    const shown = await listen(brain.answer("no, show me that instead", chat));
    expect([shown.cards.length, shown.replaced], tool).toEqual([1, []]);
  }
});

test("the talk in between changes nothing", async () => {
  const replaced = async (...steps: Step[]) => (await talk([first, ...steps])).replaced;
  expect(await replaced(["what's the fee?", [], "About 30 cents."], ["ok make it 50", ["50 USDC ETH"]])).toEqual([0]);
  expect(await replaced(["no, SOL", [], "How much?"], ["50", ["50 USDC SOL"]])).toEqual([0]);
  expect(await replaced(["make it 50", ["50 USDC ETH"]], ["make it 60", ["60 USDC ETH"]])).toEqual([0, 1]);
  // What they say yes to is what the agent said.
  expect(await replaced(["is that smart?", [], "Fees are high today. Want SOL instead?"], ["yes", ["100 USDC SOL"]])).toEqual([0]);
  expect(await replaced(["anything else?", [], "You could put another 50 USDC into SOL as well. Shall I?"], ["yes", ["50 USDC SOL"]])).toEqual([]);
});

test.each<[CardOutcome, boolean]>([[{ kind: "approved", activity: "1" }, false], [{ kind: "declined" }, false], [{ kind: "failed" }, true]])("only an open card can be replaced: %j", async (outcome, isReplaced) => {
  const { replaced, brain } = await talk([first, ["swap 50 USDC to ETH", ["50 USDC ETH"]]], (now, index, shown) => { if (index === 0) now.noted(outcome, shown.cards[0]!.id, chat); });
  expect(replaced).toEqual(isReplaced ? [0] : []);
  expect((await brain.saved())[0]!.turns[1]!.cards[0]!.outcome).toEqual(outcome);
});

// Taken back with "Edit" or "Try again", the newer card is gone, and the older one is as open as it was: "make it 40" is about it again.
test("without the newer card the older one is open again", async () => {
  const door = phrased(["25 USDC base friend", "30 USDC base friend", "40 USDC base friend"].map((card): Step => ["", [card]])), brain = await new Stage().brain(door);
  const one = await listen(brain.answer(full("send 25 USDC on Base to FRIEND"), chat)), two = await listen(brain.answer("make it 30", chat)), id = one.cards[0]!.id;
  expect(two.replaced).toEqual([id]);
  brain.rewind(chat, 1);
  expect((await brain.saved())[0]!.turns.flatMap((turn) => turn.cards).map((card) => card.id)).toEqual([id]);
  const three = await listen(brain.answer("make it 40", chat));
  expect([three.moves.length, three.replaced], door.told.at(-1)).toEqual([1, [id]]);
});

// Before anybody can approve it, the file knows of the new card and of what it closed. So no end of the app leaves both open.
test("a card about money is written down before it is shown", async () => {
  const stage = new Stage(), brain = await stage.brain(phrased([["", ["100 USDC ETH"]], ["", ["50 USDC ETH"]], ["", ["25 USDC base friend"]]])), seen: number[] = [];
  // A slow phone: whatever doesn't wait for it is too early.
  const set = stage.notes.set.bind(stage.notes);
  stage.notes.set = async (key, value) => { for (let left = 5; left > 0; left -= 1) await new Promise((resolve) => setImmediate(resolve)); return set(key, value); };
  for (const message of ["swap 100 USDC to ETH", "make it 50", full("send 25 USDC on Base to FRIEND")]) {
    for await (const signal of brain.answer(message, chat)) {
      if (signal.kind !== "card") continue;
      const on = stage.notes.kept.get("ryme.agent"), cards = (await stage.store.load()).memory.chats[0]!.turns.flatMap((turn) => turn.cards);
      expect(on).toBeDefined();
      expect(cards.find((card) => card.id === signal.id)?.replaces, `${cards.length} cards on file`).toEqual(signal.replaces);
      seen.push(signal.replaces.length);
    }
  }
  expect(seen).toEqual([0, 1, 0]);
});
