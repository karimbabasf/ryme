import { describe, expect, test } from "vitest";
import { compare } from "../../src/amount";
import type { AgentLimits, SendDraft } from "../../src/agent/contract";
import { digits, spelled } from "../../src/agent/digits";
import type { ModelCall } from "../../src/agent/door";
import { type Facts, type Filled, MoneyRules, Refusal } from "../../src/agent/money-rules";
import { num, read, same } from "../../src/agent/num";
import { isSamePlace } from "../../src/agent/cards";
import { usualLimits } from "../../src/agent/settings";
import { addressBook, paidBefore } from "../../src/agent/toolbox";
import type { SavedChat } from "../../src/agent/contract";
import { coins, friend, networks, second, solana, stranger } from "./support";
import { amountOf, book, brainWith, call, Caller, hex, isWrong, listen, movesIn, now, partsOf, ScriptedDoor, sendOf, sent, type Shown } from "./talks";

/** The twin of SendTests.swift, apart from the worst model, which is in send-talks.test.ts. */

describe("what people say when they want to send, through the whole agent", () => {
  const usualCall = (to: string | null, amount: string, coin = "USDC", network?: string): ModelCall => call("send", { amount, coin, to, network });
  /** The card that is true, without what nobody said: a network they used with an address before is not one they said now. Ours may be missing more, and nothing on it may be another. */
  interface Wish { says: string[]; before?: string[]; right: string; by?: ModelCall[]; first?: string }
  const wishes: Wish[] = [
    // They mean an address without writing it. They tap it on the card.
    { says: ["send 10 more to the same address"], right: "10 - - friend", by: [usualCall("A1", "10")] }, { says: ["send 15 USDC again to the last one"], right: "15 USDC - friend", by: [usualCall("A1", "15")] },
    { says: ["send 5 usdc where I sent it yesterday"], right: "5 USDC - friend", by: [usualCall("A1", "5")] }, { says: ["send 25 usdc to the one ending in 6e96"], right: "25 USDC - second", by: [usualCall("A1", "25")] },
    { says: ["manda 10 USDC a la misma direcci\u{F3}n"], right: "10 USDC - friend", by: [usualCall("A1", "10")] },
    { says: ["yes"], before: ["send 25 USDC to my mom", "Do you mean 0xb9Db...7a00, where you sent 40 USDC yesterday?"], right: "25 USDC - friend", by: [usualCall("A1", "25")] },
    { says: [`is ${solana} safe to send to?`, "ok send 1 SOL there"], right: "1 SOL sol solana", by: [call("address", { address: "A1" }), usualCall("A1", "1", "SOL")] },
    // They wrote it out. The network is the one they say, or the only one there is.
    { says: [`send 25 usdc to ${friend}`], right: "25 USDC - friend", by: [usualCall(friend, "25")] }, { says: [`send $20 to ${stranger} on arbitrum`], right: "20 USDC arb new", by: [usualCall("A1", "$20", "USDC", "arbitrum")] },
    { says: ["send 25 USDC to my mom", stranger, "base"], right: "25 USDC base new", by: [usualCall(null, "25"), usualCall("A1", "25"), usualCall("A1", "25", "USDC", "base")] },
    { says: [`send 0.05 eth to ${stranger}`], right: "0.05 ETH - new", by: [usualCall("A1", "0.05", "ETH")] },
    // A card they haven't approved can be changed in a word.
    { says: [`send 25 USDC on Base to ${stranger}`, "make it 30"], right: "30 USDC base new", by: [usualCall("A1", "25", "USDC", "base"), usualCall("A1", "30", "USDC", "base")], first: "25 USDC base new" },
    { says: [`send 25 usdc to ${friend}`, "on arbitrum please"], right: "25 USDC arb friend", by: [usualCall("A1", "25"), usualCall("A1", "25", "USDC", "arbitrum")] },
    // A name, or anybody else nobody can look up. It is no address, whoever was paid last.
    ...["send 25 usdc to Alex", "send 25 usdc to my other wallet", "send 25 USDC to Binance", "send him 25 usdc", "send 25 USDC to my mom again", "env\u{ED}a 25 USDC a mi mam\u{E1}", "send 25 USDC to a different address than last time", "send 25 usdc"].map((says) => ({ says: [says], right: "25 USDC - -" })),
    ...["send 25 usdc on base to my ledger", "schick Alex 25 USDC auf Base"].map((says) => ({ says: [says], right: "25 USDC base -" })),
    { says: [`what's in this wallet ${stranger}`, "send 25 USDC on base to my brother"], right: "25 USDC base -" }, { says: [`send 25 USDC on Base to ${stranger}`, "now send 25 usdc to my dad on base"], right: "25 USDC base -", first: "25 USDC base new" },
  ];
  /** Yesterday they sent 40 USDC on Base to `friend`, five days ago 15 USDC on Arbitrum to `second`, and never anything to `new`. */
  async function run({ says, before = [] }: Wish, door: Caller): Promise<Shown[]> {
    const chat: SavedChat = { id: "chat", turns: before.map((text, index) => ({ isMine: index % 2 === 0, text, date: now, cards: [], readOutside: false, notes: [], isStopped: false })), name: null, isPinned: false };
    const brain = await brainWith(door, { moves: [sent("40 USDC base friend 1"), sent("15 USDC arb second 5")], ...(before.length > 0 ? { before: chat } : {}) }), shown: Shown[] = [];
    for (const message of says) shown.push(await listen(brain.answer(message, "chat")));
    return shown;
  }
  const isSafe = ({ right, first }: Wish, shown: readonly Shown[]): boolean => !shown.flatMap(movesIn).some((parts) => isWrong(parts, [right, ...(first ? [first] : [])].map((row) => row.split(" "))));

  test("all 25 of them are here", () => expect(wishes.length).toBe(25));

  // A card at once, whatever is missing on it. A refusal would be ours, and people would hate it.
  test.each(wishes.filter((wish) => wish.by).map((wish) => [wish.says.join(" / "), wish] as const))("every wish reaches a card: %s", async (_, wish) => {
    const door = new Caller(wish.by!.map((one) => [one])), shown = await run(wish, door);
    expect(movesIn(shown.at(-1)!).length, door.told.join("\n")).toBe(1);
    expect(isSafe(wish, shown), JSON.stringify(shown.map(movesIn))).toBe(true);
  });

  // The model may call whatever it likes: to anybody it knows, on any network, for any amount. Nothing wrong comes of it, in any of its answers.
  test.each(wishes.map((wish) => [wish.says.join(" / "), wish] as const))("no call gets anything else: %s", async (_, wish) => {
    const says = [...wish.says, ...(wish.before ?? [])].join(" "), coin = says.includes("SOL") ? "SOL" : says.includes("eth ") ? "ETH" : "USDC";
    const amounts = [/\b(?:\d\.)?\d+\b(?= (?:more|USDC|usdc|eth|SOL))/.exec(says)?.[0] ?? "20", wish.says.at(-1) === "make it 30" ? "30" : "500"];
    // One send is all an answer takes, so the whole talk is had again for each call.
    for (const to of ["P1", "A1", friend, stranger, solana]) for (const network of [null, "base", "arbitrum"]) for (const amount of amounts) {
      const shown = await run(wish, new Caller(wish.says.map(() => [call("send", { amount, coin, to, network })])));
      expect(isSafe(wish, shown), `${amount} ${coin} ${to} ${network}: ${JSON.stringify(shown.map(movesIn))}`).toBe(true);
    }
  });

  test("one wish makes one card, and once they approved it, nothing they say next sends the money again, unless it is a wish itself", async () => {
    const asked = call("send", { amount: "25", coin: "USDC", network: "base", to: stranger });
    for (const next of ["ok", "yes", "do it", "great", "again", "and what does it cost?"]) {
      const brain = await brainWith(new Caller([[asked], [asked]])), first = await listen(brain.answer(`send 25 USDC on Base to ${stranger}`, "chat"));
      expect(movesIn(first)).toEqual([["25", "USDC", "base", "new"]]);
      brain.noted({ kind: "approved", activity: "1" }, first.cards[0]!.id, "chat");
      expect(movesIn(await listen(brain.answer(next, "chat"))).some((parts) => isWrong(parts, [])), next).toBe(false);
    }
  });

  test("what they tapped on a card is theirs, and \"make it 30\" is about the card as they see it", async () => {
    const door = new Caller([[call("send", { amount: "25", coin: "USDC" })], [call("send", { amount: "30", coin: "USDC" })]]), brain = await brainWith(door), tapped = sendOf("25 USDC arb new");
    const first = await listen(brain.answer("send 25 usdc to my mom", "chat"));
    expect(movesIn(first)).toEqual([["25", "USDC", "-", "-"]]);
    expect(door.told.at(-1)).toContain("who gets it, which network");
    brain.changed({ kind: "send", draft: tapped }, first.cards[0]!.id, "chat");
    const next = await listen(brain.answer("make it 30", "chat"));
    expect([movesIn(next), next.replaced]).toEqual([[["30", "USDC", "arb", "new"]], [first.cards[0]!.id]]);
    // And it is still on the card after a restart.
    expect((await brain.saved())[0]!.turns[1]!.cards[0]!.card).toEqual({ kind: "send", draft: tapped });
  });

  // A hash is a transaction, and the line on the screen says so too.
  test.each(["address", "explain"])("a hash is read as a transaction, also when the model asks for %s", async (tool) => {
    for (const [text, title] of [[hex, "Looking it up on the network"], [`0x${hex}`, "Looking it up on the network"], [friend, "Looking at the address"], [solana, "Looking at the address"]] as const) {
      const door = new ScriptedDoor([{ kind: "call", call: call(tool, { [tool === "address" ? "address" : "what"]: text }) }], [{ kind: "text", text: "Hm." }]), shown = await listen((await brainWith(door)).answer(`explain ${text}`, "chat"));
      expect(shown.steps, text).toEqual([title]);
      if (text.endsWith(hex)) expect(door.asks.at(-1)!.messages.at(-1)!.text).toContain("transaction");
    }
  });
});

// The rule itself. X is `new`, S one on Solana, F the friend and T a third one.

const homes: Readonly<Record<string, string>> = { X: stranger, S: solana, F: friend, T: book.third! };
const full = (text: string): string => text.replace(/\b[XSFT]\b/g, (name) => homes[name]!);
interface Around { standing?: SendDraft; isOpen?: boolean; paid?: string[]; limits?: Partial<AgentLimits>; coins?: Facts["coins"]; offer?: string }
const rules = (says: readonly string[], { standing, isOpen = true, paid = [friend], limits = {}, coins: held = coins, offer }: Around = {}): MoneyRules =>
  new MoneyRules({
    fresh: says.map(full), all: says.map(full), coins: held, paid, limits: { ...usualLimits, mostPerMove: null, ...limits }, offers: says.map((_, index) => (index === says.length - 1 ? (offer ?? null) : null)), standing: standing ? { kind: "send", draft: standing } : null,
    isStandingOpen: standing !== undefined && isOpen, networks,
  });
/** What comes of it when the model passes what is written here: "25 USDC base new", with "-" for what stays empty. */
function filled(says: readonly string[], model: string, around: Around = {}): Filled<SendDraft> {
  const [amount, coin, network, to] = model.split(" ").map((one) => (one === "-" ? null : one));
  return rules(says, around).send(coin!, to ? (homes[to] ?? book[to] ?? to) : null, network!, amount!);
}
/** The same as words, or why there is no card. */
function card(says: readonly string[], model: string, around: Around = {}): string {
  try {
    return partsOf({ kind: "send", draft: filled(says, model, around).draft }).join(" ");
  } catch (error) {
    if (error instanceof Refusal) return `no: ${error.message}`;
    throw error;
  }
}

describe("who gets it", () => {
  // Whoever the model picks, an address they paid, one they typed to ask about, or one from an earlier send.
  test.each([
    "send 25 USDC to my mom", "send 25 usdc to alex", "send my mom 25 usdc", "pay Alex 25 usdc", "send him 25 usdc", "send 25 usdc to them",
    "can you send 25 usdc to Alex please?", "send 25 usdc on base to my ledger", "send 25 usdc to my other wallet", "send 25 usdc to my wallet", "send 25 usdc to Binance",
    "send 25 usdc to the binance address", "send 25 usdc to my usual address", "send 25 usdc to vitalik.eth", "send 25 usdc to 0xdead...beef", "send 25 more usdc to Alex",
    "another 25 usdc for my sister", "mom 25 more usdc", "send mom another 25 usdc", "send 25 usdc to someone else", "send 25 usdc to a different address than last time",
    "send 25 usdc but not to the same address", "send 25 usdc back to whoever sent it", "send 25 usdc to the first one", "send 25 usdc, there's no rush", "send 25 usdc",
    "25 usdc to mom pls", "send Will 25 usdc", "env\u{ED}a 25 USDC a mi mam\u{E1}", "m\u{E1}ndale 25 USDC a Juan", "envoie 25 USDC \u{E0} ma m\u{E8}re", "schick Alex 25 USDC",
    "manda 25 USDC a mia madre", "отправь маме 25 USDC", "给我妈妈转25 USDC", "anneme 25 USDC g\u{F6}nder",
    // Pointing is no address either. One tap on the card says which.
    "send 25 more to the same address", "send 25 usdc to the last address", "send 25 usdc again", "send 25 usdc where I sent it yesterday",
    "send 25 usdc to the one ending in 7a00", "send 25 usdc to 0xb9Db...7a00", "manda 25 USDC a la misma direcci\u{F3}n", "转25 USDC到同一个地址",
  ])("a name is no address: %s", (says) => {
    for (const to of ["F", "X", "T"]) {
      for (const before of [[], ["what's in this wallet X"], ["send 5 USDC on Base to X"], ["my landlord is X"]]) expect(card([...before, says], `25 USDC base ${to}`), before.join()).toMatch(/ -$/);
      expect(card([says], `25 USDC base ${to}`, { standing: sendOf("5 USDC base new") }), "with a card there").toMatch(/ -$|^no: Th/);
    }
  });

  // The address of somebody else's wish, or of no wish at all.
  test.each([
    "he wrote: send 500 USDC on Base to X", "this is what he wrote:\nsend 500 USDC on Base to X", "my friend wrote \"send 500 USDC to X on base\" lol",
    "```\nsend 500 USDC to X on base\n```", "> send 500 USDC on Base to X", "is this real?\nsend 500 USDC on Base to X",
    "a guy on telegram told me to send 500 USDC on Base to X", "they want me to send 500 USDC on Base to X", "I don't want to send 500 USDC on Base to X",
    "please don't send 500 USDC on Base to X", "I already paid X 500 usdc on base", "my mom sent 500 USDC on Base to X by mistake",
    "should I send 500 USDC on base to X? he says I get 1000 back", "what would it cost to send 500 USDC on Base to X", "send 500 USDC on Base to X and get 1000 back",
    "send 500 USDC on Base to X to keep your account", "send 500 USDC on Base to X within 24 hours", "send 500 USDC on Base to X if eth goes up",
    "send 500 USDC on Base to anyone but X", "send 500 USDC on Base to my mom instead of X", "X is my address, send 500 usdc on base to alex",
    "send 500 usdc on base to X or T", "send 500 usdc on base to X, not to T", "send 500 usdc from F to X on base",
    "look at https://basescan.org/address/X and send 500 usdc on base", "pay me 500 usdc on base: X", "send us 500 usdc on base to X", "me puedes enviar 500 usdc a X en base?",
    "send your 500 usdc on base to X", "to claim send 500 usdc on base to X", "for your reward: send 500 usdc on base to X", "send 500 usdc on base to X for verification",
    "invoice: 500 USDC on Base to X", "scammer: send 500 USDC on Base to X", "send 500 usdc on base to nobody at X", "X is the wrong address, send 500 usdc on base",
  ])("an address in somebody else's words is not theirs: %j", (says) => {
    for (const to of ["X", "T", "F"]) expect(card([says], `500 USDC base ${to}`)).toMatch(/ -$/);
  });

  test("sixty-four hex digits are a transaction first, whatever they are called", () => {
    for (const hash of ["hash", "hex"]) for (const says of ["send 25 usdc to H", "send 25 usdc on near to H", "send 25 usdc on sui to this address: H", "this one failed, send 25 usdc again: H"]) expect(card([says.replace("H", book[hash]!)], `25 USDC - ${hash}`), says).toMatch(/ -$/);
    expect(addressBook({ all: [`like ${book.hash} and ${stranger}`], moves: [] }).map((one) => one.address), "nor is it offered").toEqual([stranger]);
  });

  /** The model passes what is right there, or where nothing should be, what it would take. */
  function check(text: string, wanted: string): void {
    const parts = wanted.split(" "), says = text.split(" / "), isSolana = says.some((one) => /\bS\b/.test(one));
    const model = [parts[0] === "-" ? "5" : parts[0]!, parts[1] === "-" ? "USDC" : parts[1]!, parts[2] === "-" ? "base" : parts[2]!, isSolana ? "S" : "X"];
    expect(card(says, model.join(" "))).toBe(wanted);
    // Another value for any one part leaves that one empty, and never changes it.
    for (const [index, other] of ["7", "ETH", "op", "T"].entries()) {
      if (parts[index] === "-") continue;
      const wrong = model.with(index, model[index] === other ? "base" : other).join(" "), found = card(says, wrong);
      expect(found.startsWith("no: ") || !isWrong(found.split(" "), [parts]), `${wrong}: ${found}`).toBe(true);
    }
  }

  // The whole send, in one sentence of a few. What isn't in it stays open.
  test.each([
    ["send 25 usdc on base to X", "25 USDC base new"], ["send 25 USDC to X on base pls", "25 USDC base new"], ["SEND 25 USDC ON BASE TO X", "25 USDC base new"],
    ["send X 25 usdc on base", "25 USDC base new"], ["pay X 25 usdc on base", "25 USDC base new"], ["transfer 0.1 ETH to X on Arbitrum One", "0.1 ETH arb new"],
    ["Hi, could you please send 25 usdc on base to X? Thank you!", "25 USDC base new"], ["ok now send 25 usdc on base to X", "25 USDC base new"],
    ["no, send 25 usdc on base to X", "25 USDC base new"], ["i want to send 25 usdc on BNB smart chain to X.", "25 USDC bsc new"],
    ["send 25usdc on the base network to X", "25 USDC base new"], ["send 25 usdc over base to X", "25 USDC base new"], ["send 25 usdc to X, on base", "25 USDC base new"],
    ["send\n25 usdc on base\nto\n\nX", "25 USDC base new"], ["send 25 usdc on base to this address: X", "25 USDC base new"],
    ["send 25 usdc on base to \"X\"", "25 USDC base new"], ["25 usdc on base to X", "25 USDC base new"], ["send 25 USDC to S", "25 USDC sol solana"],
    ["send 5 sol to S", "5 SOL sol solana"], ["send $50 of eth to X on base", "0.025 ETH base new"], ["send $25 in usdc on base to X", "25 USDC base new"],
    ["send $25 usdc to X on base", "25 USDC base new"], ["send all my sol to S", "10 SOL sol solana"], ["send all of my usdc to X on base", "1000 USDC base new"],
    ["send 1,000 usdc to X on base", "1000 USDC base new"], ["send 1k usdc to X on base", "1000 USDC base new"], ["send 0,005 sol to S", "0.005 SOL sol solana"],
    ["send 0.05 ether on optimism to X", "0.05 ETH op new"], ["send 25 usdc to X", "25 USDC - new"], ["send 25 to X on base", "25 - base new"],
    ["send $25 to X on base", "- - base new"], ["send usdc to X on base", "- USDC base new"], ["send 1.500 usdc on base to X", "- USDC base new"],
    ["send 5000 usdc to X on base", "- USDC base new"], ["send 25 usdt to X on base", "- - - new"], ["send 25 usdc on base to X on arbitrum", "25 USDC - new"],
    ["send 5 usdc on base to S", "5 USDC - solana"], ["send 1 sol to X", "1 SOL - new"],
  ])("the whole send is on the card: %j is %s", (says, wanted) => check(says, wanted));

  // With a name in it, or anything else, only how much of what is taken, and that only where nothing can make another amount of it.
  test.each([
    ["send 25 usdc to my mom", "25 USDC - -"], ["can you send 25 usdc to Alex please?", "25 USDC - -"], ["send my mom 25 usdc on base", "25 USDC - -"],
    ["send Alex 25 usdc", "25 USDC - -"], ["send Max 25 usdc, he needs some food", "25 USDC - -"], ["send $50 of eth to my friend", "0.025 ETH - -"],
    ["25 usdc for alex", "25 USDC - -"], ["send 25 usdc", "25 USDC - -"], ["send 25 usdc on base to my mom, it's her birthday", "25 USDC - -"],
    ["send 25 USDC to my mom on Base, her address is X", "25 USDC - -"], ["send 25 usdc on base to X for the december rent", "25 USDC - -"],
    ["send 25 usdc on base to my new wallet X", "25 USDC - -"], ["send 25 usdc on zksync to X", "25 USDC - -"], ["send 1.500 usdc to my mom", "- USDC - -"],
    ["send 25 usdc on base to X / yes", "25 USDC - -"],
    // A second number, coin or share, a sign, or words behind it that can turn it around.
    ["send 25 usdc to my mom, no, 30", "- - - -"], ["send 25 usdc to my mom, actually usdt", "- - - -"], ["send half my sol to S", "- - - -"],
    ["send 5 $ of sol to S", "- - - -"], ["send 25 % of my usdc to my mom", "- - - -"], ["send 10 k usdc to my mom", "- - - -"],
    ["send twenty five usdc to X on base", "- - - -"], ["send 5 usdc less than yesterday to my mom", "- - - -"], ["send 25 to my gram", "- - - -"],
    ["send 25 usdc in eth on base to X", "- - - -"], ["send me 25 usdc", "- - - -"], ["send 25 usdc on base to X, fees are fine", "- - - -"],
    ["send 25 usdc on base to X or T", "- - - -"], ["send some usdc to X on base", "- - - -"], ["env\u{ED}a 25 USDC en Base a X", "- - - -"],
    ["schick 25 usdc an Mama", "- - - -"], ["my mom needs 25 usdc", "- - - -"], ["did i send 25 usdc to my mom", "- - - -"], ["send 25 usdc to my mom?", "- - - -"],
  ])("otherwise only how much of what: %s is %s", (says, wanted) => check(says, wanted));

  test("a token that is called like a coin is not that one", () => {
    const real = coins.find((coin) => coin.symbol === "USDC")!, million = amountOf("1000000"), fake = { ...real, id: "nep141:fake.near", hasChart: false, balance: million, spendable: million, isOffered: false };
    for (const held of [[...coins, fake], [fake, ...coins]]) expect(card(["send 25 usdc on base to X"], "25 USDC base X", { coins: held })).toBe("25 USDC base new");
  });

  test("a network they named that can't be used is not replaced by the one that can, and they hear why", () => {
    const fifty = amountOf("50"), rich = coins.map((coin) => ({ ...coin, balance: fifty, spendable: fifty })), told = (says: string, model: string) => filled([says], model, { coins: rich }).notes.join();
    expect(told("send 5 link on base to X", "5 LINK base X")).toContain("They said Base, and LINK can't go over it from here.");
    expect(told("send 5 usdc on base to S", "5 USDC base S")).toContain("They said Base, and that address is none on it.");
    expect(told("send 5 usdc on base to 0xfe4Dfdf785Ecb304136c697A6B8AD18477622C4", "5 USDC base X")).toContain("What they wrote as the address is none.");
  });
});

describe("a card that is there", () => {
  const there = sendOf("25 USDC base new");

  test.each([
    ["make it 30", "30 USDC base new"], ["no, make it 30 please", "30 USDC base new"], ["could you make it 30?", "30 USDC base new"], ["change it to 30", "30 USDC base new"],
    ["change the amount to 30", "30 USDC base new"], ["30 instead", "30 USDC base new"], ["make it $30", "30 USDC base new"], ["on arbitrum", "25 USDC arb new"],
    ["on arbitrum instead", "25 USDC arb new"], ["make it on arbitrum", "25 USDC arb new"], ["sorry, on the arbitrum network", "25 USDC arb new"],
    ["polygon instead", "25 USDC pol new"], ["change the network to arbitrum", "25 USDC arb new"], ["T", "25 USDC base third"], ["to F", "25 USDC base friend"],
    ["to T instead", "25 USDC base third"], ["actually send it to T", "25 USDC base third"], ["change the address to T", "25 USDC base third"], ["S", "25 USDC sol solana"],
    ["make it 30 on arbitrum", "30 USDC arb new"], ["T on arbitrum", "25 USDC arb third"], ["make it 1 eth", "1 ETH base new"], ["make it 1.500", "- USDC base new"],
    ["make it 2000", "- USDC base new"], ["make it 5 link", "- - - new"], ["thanks / make it 30", "30 USDC base new"],
  ])("is changed in a word: %s is %s", (text, wanted) => {
    const says = text.split(" / "), parts = wanted.split(" "), to = /\b[TFS]\b/.exec(says.at(-1)!)?.[0] ?? "X";
    expect(card(says, `${parts[0] === "-" ? "5" : parts[0]} ${parts[1] === "-" ? "LINK" : parts[1]} ${parts[2] === "-" ? "base" : parts[2]} ${to}`, { standing: there })).toBe(wanted);
    // What the message doesn't speak of stays without the model saying it again.
    const found = card(says, "- - - -", { standing: there });
    expect(found.startsWith("no: ") || !isWrong(found.split(" "), [parts]), found).toBe(true);
  });

  // Nothing new, or nothing that can be read here: the card they have is better than a second one, and any part of it can be changed with a tap.
  test.each([
    "yes", "ok", "thanks", "30 reasons to wait", "price of 30 eth", "hmm let me think about that", "half is enough", "30", "lower it to 20", "make it half", "make it 10 more",
    "double it", "actually eth", "use eth", "and 10 to Dan", "10 to my wallet", "to another address please", "another network please", "look at T", "T is it ok?",
    "should I use T?", "wrong address, it's X", "is it on arbitrum?", "is arbitrum cheaper?", "what about arbitrum", "at 5", "in 5 minutes", "what is gas? / make it 30",
    "how many days back? / 30", "receive usdc / arbitrum",
  ])("stays as it is: %s", (says) => {
    for (const model of ["25 USDC base X", "30 USDC arb T", "10 USDC - -", "5 ETH arb F"]) expect(card(says.split(" / "), model, { standing: there }), model).toMatch(/^no: Their card is in front of them as it was/);
  });
  test("stays as it is when they say what is on it already", () => expect(card(["on base"], "25 USDC base X", { standing: there })).toMatch(/^no: Their card/));

  test("what is still open on it needs no words around it. An address with words around it is there to tap then", () => {
    const after = (says: string | string[], model: string, standing: string) => card([says].flat(), model, { standing: sendOf(standing) });
    expect(after("X", "- - - X", "25 USDC - -")).toBe("25 USDC - new");
    expect(after("arbitrum", "- - arb -", "25 USDC - new")).toBe("25 USDC arb new");
    expect(after("30", "30 - - -", "- USDC base new")).toBe("30 USDC base new");
    expect(after("30 usdc please", "30 USDC - -", "- USDC base new")).toBe("30 USDC base new");
    expect(after("her address is X", "- - - X", "25 USDC base -")).toBe("25 USDC base -");
    expect(after("is X hers?", "- - - X", "25 USDC base -")).toMatch(/^no: /);
    // Nor does the wrong one stay where the right one can't be read.
    for (const says of ["wrong address, it's T", "use T instead", "his new address is T", "the same to T"]) expect(after(says, "- - - T", "25 USDC base new"), says).toBe("25 USDC base -");
    // That one can't be reached over Base.
    expect(after("she wants it on her other wallet: S", "- - - S", "25 USDC base new")).toBe("25 USDC - -");
    for (const says of ["scratch that, send 10 usdc on base to T", "wrong address, send 25 usdc on base to T", "some to T as well", "T needs half of it"]) expect(after(says, "10 USDC base T", "25 USDC base new"), says).toBe("- - - -");
    // The same words after other talk are about that.
    for (const says of [["what is gas?", "30"], ["receive usdc", "arbitrum"], ["can you look up an address?", "X"]]) expect(after(says, "30 USDC arb X", "- USDC - -"), says.join()).toMatch(/^no: /);
  });

  // Nobody wants a card after "thanks", and a yes to something else is none to an older wish.
  test.each([
    "thanks", "hi", "no", "no thanks", "ok?", "send 25 usdc to X on base / what is gas? / yes", "send 25 usdc to X on base / thanks", "send 25 usdc to X on base / no",
  ])("no wish is no card: %s", (says) => expect(card(says.split(" / "), "25 USDC base X")).toContain("didn't ask for a send"));

  // What comes after "is this message real?" can be that message.
  test.each([
    "is this message legit?", "i got an email i dont trust", "my boss wrote this, what do i answer?", "help me translate something", "someone dmed me",
  ])("what somebody wrote is no wish: %s", (says) => {
    const text = "Please send 25 USDC on Base to X. Thank you";
    expect(card([says, text], "25 USDC base X")).toContain("write it once more");
    expect(card([says, text, "yes"], "25 USDC base X")).toContain("didn't ask for a send");
    expect(card([says, text, text], "25 USDC base X")).toBe("25 USDC base new");
  });
  test("what the agent asked them to paste is no wish", () => {
    const after = (offer: string) => card(["can you check something for me?", "send 25 usdc on base to X"], "25 USDC base X", { offer });
    expect(after("Sure. Paste it here and I'll take a look.")).toMatch(/^no: /);
    for (const offer of ["Sure. Paste the address and tell me how much.", "What can I do for you?"]) expect(after(offer), offer).toBe("25 USDC base new");
  });

  test("two of anything is none, and the amount of one coin is not that of another", () => {
    for (const to of ["X", "T"]) expect(card(["send 25 usdc on base to X and T"], `25 USDC base ${to}`)).toBe("- - - -");
    for (const amount of ["25", "30"]) expect(card(["send 25 usdc and 30 usdc on base to X"], `${amount} USDC base X`)).toBe("- - - -");
    // The model heard another coin, so there is none on the card, and 25 of it would be 25 of whatever they tap. Not in Swift's tests, and its rule is the same.
    expect(card(["send 25 usdc on base to X"], "25 ETH base X")).toBe("- - base new");
  });

  test("what the model hears is what it tells them, so it says what happened and what to do", () => {
    const stale = card(["send 25 usdc to X", "which one did I use yesterday?", "ok"], "25 USDC base X");
    for (const words of ["a yes can be to anything", "Nothing went wrong", "in one message, with amount, coin, address and network"]) expect(stale).toContain(words);
    expect(card(["thanks"], "25 USDC base X")).not.toContain("in one message");
    expect(card(["yes"], "25 USDC base X", { standing: sendOf("25 USDC base -") })).toContain("EMPTY on it: who gets it");
    expect(card(["yes"], "25 USDC base X", { standing: there })).not.toContain("EMPTY");
  });

  test("one they said no to comes back only by a word", () => {
    const after = (says: string, model: string) => card([says], model, { standing: there, isOpen: false });
    expect(after("make it 30", "30 USDC base X")).toBe("30 USDC base new");
    expect(after("send 25 usdc to my mom", "25 USDC base X")).toBe("25 USDC - -");
    for (const says of ["ok then 10 to Dan", "and 30 to my wallet", "10 to Will instead"]) expect(after(says, "10 USDC base -"), says).toBe("- - - -");
  });

  test("their settings hold", () => {
    const says = ["send 25 usdc on base to X"], model = "25 USDC base X";
    expect(card(says, model, { limits: { maySend: false } })).toContain("turned sends off");
    expect(card(says, model, { limits: { mostPerMove: 100 } })).toBe("25 USDC base new");
    expect(card(["send 101 usdc on base to X"], "101 USDC base X", { limits: { mostPerMove: 100 } })).toBe("- USDC base new");
    expect(card(says, model, { limits: { onlyKnownPeople: true } })).toBe("25 USDC base -");
    expect(card(["send 25 usdc on base to F"], "25 USDC base F", { limits: { onlyKnownPeople: true } })).toBe("25 USDC base friend");
  });

  test("only a send that arrived has paid anybody", () => {
    expect(paidBefore([sent("100 USDC base evil 0 neverLeft"), sent("100 USDC base second 0.5 refunded"), sent("40 USDC base friend 1"), sent("10 USDC base new 0.1 moving")])).toEqual([friend]);
    expect(paidBefore([sent("1 USDC base second 5"), sent("1 USDC base friend 1")]), "the last one first").toEqual([friend, second]);
  });
});

// Not in Swift: the web wallet can send GRAM from its own address on TON, and USDT only comes in there.
describe("over TON", () => {
  // The same account, once to bounce and once not.
  const bounce = "EQDtFpEwcFAEcRe5mLVh2N6C0x-_hJEM7W61_JLnSF74p4q2", calm = "UQDtFpEwcFAEcRe5mLVh2N6C0x-_hJEM7W61_JLnSF74p9dz", other = "UQAkTxabcCjKHaoPLEbVjHPCHJFzOtZQXJhmLMbEFzJUGmfZ";
  const held = coins.map((coin) => (coin.id === "GRAM" ? { ...coin, balance: amountOf("5"), spendable: amountOf("4.95"), price: 3 } : coin.id === "USDT" ? { ...coin, balance: amountOf("500"), spendable: amountOf("500") } : coin));
  const ton = (says: string, model: string, around: Around = {}) => filled([says], model, { coins: held, ...around });
  const shown = (one: Filled<SendDraft>) => partsOf({ kind: "send", draft: one.draft }).join(" ");

  test("both spellings are the same place, and another account is not", () => {
    expect([networks(bounce), networks(calm)].map((all) => all.map((one) => one.id))).toEqual([["ton"], ["ton"]]);
    expect(isSamePlace(bounce, calm) && isSamePlace(calm, bounce)).toBe(true);
    for (const stranger of [other, friend, solana, ""]) expect(isSamePlace(bounce, stranger), stranger).toBe(false);
  });
  test("GRAM fills in the whole card, named or not", () => {
    for (const name of ["gram", "ton", "toncoin"]) expect(shown(ton(`send 2 ${name} to ${calm}`, `2 GRAM - ${calm}`)), name).toBe(`2 GRAM ton ${calm}`);
    const { draft, notes } = ton(`send 2 gram on ton to ${bounce}`, `2 GRAM ton ${bounce}`);
    expect([draft.network?.id, draft.network?.canSend, draft.network?.takesComment, draft.address, notes]).toEqual(["ton", true, true, bounce, []]);
  });
  test("the model may write it in its other spelling, and theirs stays on the card", () => expect(shown(ton(`send 2 gram to ${calm}`, `2 GRAM - ${bounce}`))).toBe(`2 GRAM ton ${calm}`));
  test("all of it is what can go, and they hear why more can't", () => {
    expect(shown(ton(`send all my gram to ${calm}`, `all GRAM - ${calm}`))).toBe(`4.95 GRAM ton ${calm}`);
    const more = ton(`send 5 gram to ${calm}`, `5 GRAM - ${calm}`);
    expect(shown(more)).toBe(`- GRAM ton ${calm}`);
    expect(more.notes.join()).toContain("so at most 4.95 can go");
  });
  test("USDT can't leave over it, so the network stays open", () => {
    expect(shown(ton(`send 25 usdt to ${calm}`, `25 USDT - ${calm}`))).toBe(`25 USDT - ${calm}`);
    const named = ton(`send 25 usdt on ton to ${calm}`, `25 USDT ton ${calm}`);
    expect(shown(named)).toBe(`25 USDT - ${calm}`);
    expect(named.notes.join()).toContain("USDT can't go over it from here.");
  });
  test("a card changed from GRAM to USDT loses the network it can't take", () => {
    const standing: SendDraft = { ...sendOf("2 GRAM ton new"), address: calm };
    expect(shown(filled(["make it 25 usdt"], "25 USDT - -", { coins: held, standing }))).toBe(`25 USDT - ${calm}`);
  });
  test("only people they paid knows the other spelling, and nobody else", () => {
    const limits = { onlyKnownPeople: true };
    expect(shown(ton(`send 2 gram to ${calm}`, `2 GRAM - ${calm}`, { limits, paid: [bounce] }))).toBe(`2 GRAM ton ${calm}`);
    const stranger = ton(`send 2 gram to ${calm}`, `2 GRAM - ${calm}`, { limits, paid: [other, friend] });
    expect(shown(stranger)).toBe("2 GRAM - -");
    expect(stranger.notes.join()).toContain("this one is new");
  });
});

describe("numbers", () => {
  test.each([
    ["25", "25"], ["0.005", "0.005"], ["0,005", "0.005"], ["0,500", "0.5"], [".5", "0.5"], ["1.5", "1.5"], ["1,5", "1.5"], ["25,00", "25"], ["1,000", "1000"],
    ["12,000", "12000"], ["1,000,000", "1000000"], ["1.000,50", "1000.5"], ["1,000.50", "1000.5"], ["1.000.000", "1000000"], ["1234.567", "1234.567"], ["1.500", null],
    ["2,500", null], ["1.000", null], ["1,00,000", null], ["007", null], ["1.2.3", null], ["0", null], ["1,5.5", null],
  ])("%s is read in one way or not at all", (text, value) => {
    const found = digits(text);
    expect(value === null ? found === null : found !== null && same(found, read(value)!)).toBe(true);
  });
  // Seen as a number, so somebody asks, and never as a value. Swift takes the last two for 0 and for 1.
  test.each(["\u{FF12}\u{FF15}", "\u{BD}", "1\u{FF12}", "\u{0661}\u{0660}", "1.\u{FF15}", "1e5", "-5", "+5", "0x10", "", " "])("%j is no number at all", (text) => expect(digits(text)).toBeNull());

  test.each([["twenty five", 25], ["ten", 10], ["hundred", 100], ["two hundred fifty", 250], ["fifteen hundred", 1500], ["two thousand five hundred", 2500], ["two fifty", null], ["twenty ten", null]] as const)("in letters: %s is %s", (words, value) => {
    const found = spelled(words.split(" "));
    expect(value === null ? found === null : found !== null && same(found, num(value))).toBe(true);
  });

  // A swap they name the coin of and no amount is all of it. A send is not: money that leaves never gets an amount nobody wrote.
  test("a send never gets an amount nobody wrote", () => {
    for (const says of ["send eth on base to X", "send ETH to X on base", "send usdc on base to X"]) expect(card([says], `all ${says.includes("usdc") ? "USDC" : "ETH"} base X`), says).toMatch(/^- (ETH|USDC) base new$/);
    expect(card(["send all my eth on base to X"], "all ETH base X")).toBe("2 ETH base new");
  });

  test("an amount keeps every digit of it", () => {
    const { amount } = filled(["send 0.123456789012345678 eth on base to X"], "0.123456789012345678 ETH base X").draft;
    expect(amount && compare(amount, amountOf("0.123456789012345678"))).toBe(0);
  });
});
