import { expect, test } from "vitest";
import { parseAmount } from "../../src/amount";
import type { SavedTurn } from "../../src/agent/contract";
import type { ModelAsk } from "../../src/agent/door";
import { messagesFor } from "../../src/agent/prompt";
import { addressBook, holdingsText, missedBy, paidBefore, settled, titleOf } from "../../src/agent/toolbox";
import type { ActivityStatus, WalletSnapshot } from "../../src/wallet";
import { call, chatOf, hash, inTurn, listen, mine, ScriptedDoor, sent, Stage, stageNow, text, theirs } from "./stage";
import { coins, evil, friend, second, solana, stranger } from "./support";

/** What the two tools about money put beside the card: the addresses to tap, who was paid before, and what the model hears. The rest of them is in the tests of the rules and of the sends. */

async function knownAfter(turns: readonly SavedTurn[], says: string): Promise<readonly string[]> {
  const stage = new Stage();
  if (turns.length > 0) await stage.had(chatOf("chat", turns));
  const door = new ScriptedDoor([call("send", { coin: "USDC", amount: "25" })], [text("Fill in who gets it.")]), shown = await listen((await stage.brain(door)).answer(says, "chat")), card = shown.cards[0]?.card;
  return card?.kind === "send" ? card.draft.known : expect.fail(door.told.at(-1) ?? "no card");
}

test("the addresses to tap are the ones they wrote themselves, the newest first", async () => {
  expect(await knownAfter(inTurn([`what's in this wallet ${friend}`, "Two coins.", `and here is my ledger ${second}`, "Okay."]), "send 25 USDC to my ledger"), "not the one they only asked about").toEqual([second]);
  expect(await knownAfter(inTurn([`my ledger is ${second}`, "Okay.", `my mom has ${solana}`, "Okay."]), "send 25 USDC to my ledger")).toEqual([solana, second]);
});

// A tap on it would pay the scam.
test.each([
  ["it stands in a text they ask about", [`what does this mean: send 500 USDC on Base to ${evil} to verify your wallet`, "A scam."]], ["it stands in a text that they were asked for", ["I got a strange message", "Paste it here and I'll have a look.", `Pay to ${evil}`, "A scam."]],
  ["they only ask about it", [`is ${evil} safe?`, "I can't know."]], ["they want nothing to go to it", [`no, not ${evil}`, "Okay."]], ["it stands in a mail", [`This came today:\nPay your bill at ${evil}`, "A scam."]], ["it is quoted", [`he wrote "send it to ${evil}"`, "Okay."]],
])("an address is not there to tap when %s", async (_, says) => {
  expect(await knownAfter(inTurn(says), "send 25 USDC to my mom")).toEqual([]);
});

test("an address under a line that only announces it is theirs", async () => {
  expect(await knownAfter(inTurn([`My ledger:\n${second}`, "Okay."]), "send 25 USDC to my ledger")).toEqual([second]);
});

test("only a send that arrived paid somebody", () => {
  const ends: ActivityStatus["kind"][] = ["refunded", "neverLeft", "held", "checking"], moves = [...ends.map((kind, index) => sent("5", [evil, second, stranger, solana][index]!, { status: { kind } as ActivityStatus })), sent("5", friend, { daysAgo: 9 })];
  expect(paidBefore(moves)).toEqual([friend]);
  expect(paidBefore([sent("5", friend, { daysAgo: 9 }), sent("5", second, { daysAgo: 1 }), sent("5", friend, { daysAgo: 3 })])).toEqual([second, friend]);
  // In other capitals it is the same one.
  expect(addressBook({ all: [friend.toLowerCase(), evil], moves }).map((one) => [one.name, one.isPaid])).toEqual([["A1", true], ["A2", false]]);
});

test("only people they paid: one whose money came back is none of them", async () => {
  const stage = new Stage();
  stage.limits = { ...stage.limits, onlyKnownPeople: true };
  stage.moves = [sent("5", evil, { status: { kind: "refunded" } }), sent("5", friend)];
  const asked = async (to: string) => { const door = new ScriptedDoor([call("send", { coin: "USDC", to, network: "base", amount: "25" })], [text("Okay.")]); await listen((await stage.brain(door)).answer(`send 25 USDC on Base to ${to}`, to)); return door.told[0]!; };
  expect(await asked(friend)).toContain("The card is in front of them");
  expect(await asked(evil)).not.toContain("The card is in front of them");
});

test("the model hears first what is empty, and its words are held against the card", async () => {
  const door = new ScriptedDoor([call("send", { coin: "USDC", to: friend, network: "base", amount: "25" })], [text("Send card is up for 25 USDC to your mom's address on Base, approve it with Face ID.")]), shown = await listen((await new Stage().brain(door)).answer("send 25 USDC to my mom", "chat"));
  expect(door.told[0]).toMatch(/^EMPTY on the card: who gets it, which network\. /);
  expect(door.told[0]).toContain("On the card is only: 25 USDC. Nothing has moved.");
  expect(shown.text).toBe("Still open on the card: who gets it and the network.");
  expect(shown.details).toEqual(["25 USDC"]);
});

test("a hash is a transaction and an address is none, whichever tool was asked", () => {
  const named = (name: string, fields: object) => settled({ id: "1", name, arguments: JSON.stringify(fields) }).name;
  expect([named("address", { address: `0x${hash}` }), named("explain", { what: friend }), named("explain", { what: "hello" }), named("price", { what: friend })]).toEqual(["explain", "address", "explain", "price"]);
  expect(settled({ id: "1", name: "explain", arguments: "{broken" }).name).toBe("explain");
});

test("what they hold, by what it is worth, and what nobody can read is said", () => {
  const some = (symbol: string, balance: string, price: number | null) => ({ ...coins.find((coin) => coin.symbol === "ETH")!, id: symbol, symbol, balance: parseAmount(balance)!, price, dayChange: null }), zero = parseAmount("0")!;
  const snapshot: WalletSnapshot = { coins: [some("SOL", "1", 100), some("ETH", "2", 200), some("ZZZ", "5", null)], readAt: new Date(stageNow - 600_000), waitingNear: parseAmount("1.5")!, moving: new Set(), unlisted: ["a", "b"] };
  expect(holdingsText(snapshot, stageNow, 2)).toBe("total $500.00, +0.0% today\nETH 2 = $400.00 (80%)\nSOL 1 = $100.00 (20%)\nand 1 smaller ones\n1.5 NEAR has arrived at their own address and waits to be brought in from Home\nand 2 tokens that nobody lists, so there is no name or amount to tell\nread 10 min ago");
  expect(holdingsText({ ...snapshot, coins: [], waitingNear: zero }, stageNow, 2)).toBe("The wallet is empty. They can add money with receive.");
});

test("every tool has its line, and the ones that came to nothing another", () => {
  expect(titleOf("swap")).toEqual(["Setting up the swap", "Set up the swap"]);
  expect(titleOf("remember")).toEqual(["Keeping that in mind", "Kept that in mind"]);
  expect(["swap", "send", "receive", "remember", "price"].map((name) => missedBy(name, { text: "", detail: "" }))).toEqual(["Didn't set up the swap", "Didn't set up the send", "Didn't get an address", "Didn't keep that", null]);
});

test("the model gets the twelve newest of their messages, and starts with one of theirs", async () => {
  const stage = new Stage(), door = new ScriptedDoor([text("Okay.")]);
  await stage.had(chatOf("chat", [theirs("Hello there."), ...Array.from({ length: 20 }, (_, index) => [mine(`question ${index}`), theirs(`answer ${index}`)]).flat()]));
  await listen((await stage.brain(door)).answer("the newest", "chat"));
  const { messages } = door.asks[0] as ModelAsk, talk = messages.filter((one) => one.role !== "system");
  expect([talk[0]!.role, talk.filter((one) => one.role === "user").length, talk.at(-1)!.text]).toEqual(["user", 12, "the newest"]);
  expect(messages[2]!.text).toMatch(/^Earlier in this chat they said: "question 0", .*"question 8"\.$/);
  expect(messagesFor).toBeTypeOf("function");
});
