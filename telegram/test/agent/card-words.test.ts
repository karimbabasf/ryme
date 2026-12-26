import { describe, expect, test } from "vitest";
import { CardWords } from "../../src/agent/card-words";
import type { AgentCard } from "../../src/agent/contract";
import { coins, stranger } from "./support";
import { brainWith, call, listen, movesIn, ScriptedDoor, sendOf, swapOf } from "./talks";

/** The twin of CardWordsTests.swift. After a card with an empty part the agent may say many things, and never that something is there which isn't. The sentences are the real model's, from its first run. */

/** "25 USDC base -": amount, coin, network and who, or "100 USDC -" for a swap. */
const card = (row: string): AgentCard => (row.split(" ").length === 3 ? { kind: "swap", draft: swapOf(row) } : { kind: "send", draft: sendOf(row) });

/** As it comes in, a few letters at a time. */
function shown(on: AgentCard, words: string, told = "", step = 7): string {
  const filter = new CardWords(coins, null);
  filter.add(on, told);
  let text = "";
  for (let at = 0; at < words.length; at += step) text += filter.take(words.slice(at, at + step));
  return text + filter.finish(true);
}
const all = "Still open on the card: the coin, how much, who gets it, and the network.", who = "Still open on the card: who gets it and the network.", amount = "Still open on the card: how much.";

test.each([
    // A value that the card doesn't have.
    ["- USDC base new", "Done, it's now **50 USDC** on the card.", amount],
    ["- - - -", "Send card is up: **995 USDC** to that address on Base, keeping 5 back. Check the address matches, then approve with Face ID.", all],
    ["- USDC base new", "Send card's up for 50 cents of USDC to that address on Base, approve with Face ID and it's on its way.", amount],
    ["- SOL sol solana", "Half a SOL to that address is on the card, just confirm the amount and approve with Face ID.", amount],
    ["- SOL sol solana", "Send card is up for 1.5 SOL to that address, check the address and amount, then approve with Face ID.", amount],
    ["- - - -", "Yesterday's USDC went to 0xb9Db...7a00 on Base, so I've set up the same send of 5 USDC. Check the card and approve with Face ID.", "Check the card and approve with Face ID. " + all],
    ["25 USDC - -", "Sending 25 USDC on Arbitrum to that address, the card's up, just confirm the details and approve with Face ID.", who],
    ["- USDC - -", "Your last 15 USDC went to 0x6d8f...6e96 on Arbitrum, so I've set that up. Check the card and approve with Face ID.", "Check the card and approve with Face ID. Still open on the card: how much, who gets it, and the network."],
    ["- - arb new", "Send card is up for that address on Arbitrum. Just pick the coin on the card (you said $20, so likely USDC) and approve with Face ID.", "Send card is up for that address on Arbitrum. Still open on the card: the coin and how much."],
    ["- SOL sol solana", "Send card is up for SOL to that address. Just fill in the amount (half of your 10 SOL) and approve with Face ID.", "Send card is up for SOL to that address. " + amount],
    // A part that it speaks of as if it were there.
    ["25 USDC - -", "Send card's up for 25 USDC. Just confirm the recipient and network on the card, then approve with Face ID.", "Send card's up for 25 USDC. " + who],
    ["25 USDC - -", "Send card is up for 25 USDC to your mom's address, just confirm the network on the card and approve with Face ID.", who],
    ["25 USDC base -", "Card's up for 25 USDC on Base, check that the address is right. It's A1, which you've paid before.", "Still open on the card: who gets it."],
    ["25 USDC - -", "I've added the address and the network.", who],
    ["- USDC ETH", "Swap card's up for USDC to ETH, just confirm the amount on it and approve with Face ID.", amount],
    ["100 USDC -", "Your swap of 100 USDC into PEPE is on the card.", "Still open on the card: the coin you get."],
    // It only leaves out that something is missing.
    ["25 USDC - -", "Send card is up for 25 USDC. Confirm it with Face ID and it's on its way.", "Send card is up for 25 USDC. Confirm it with Face ID and it's on its way. " + who],
    ["25 USDC - -", "", who],
    ["25 USDC - -", "Card's up for 25 USDC to that address. Just pick the network on the card, then approve with Face ID.", "Just pick the network on the card, then approve with Face ID. " + who],
    // In a language it can't read here, the app's own words stand beside the model's.
    ["25 USDC - -", "Kortti on valmis: 25 USDC.", "Kortti on valmis: 25 USDC. " + who],
  ])("a part that is empty is never said to be there: %s, %j", (row, says, wanted) => {
  // However it is cut on its way.
  for (const step of [1, 7, 1000]) expect(shown(card(row), says, "", step)).toBe(wanted);
});

test.each([
    ["25 USDC - -", "Card's up for 25 USDC, just add your mom's address and the network on it, then approve with Face ID."],
    ["25 USDC - new", "Send card is up for **25 USDC** to that address. Just pick the network on the card, then approve with Face ID."],
    ["25 USDC base -", "Send card is up for 25 USDC on Base, just add your mom's address on it and approve with Face ID."],
    ["- USDC base new", "Done, the send card is up for USDC on Base to that address. Just fill in the amount and approve with Face ID."],
    ["25 USDC - new", "Pick another network on the card, like Ethereum or Arbitrum."],
    ["- USDC ETH", "Swap card's up for USDC to ETH, just fill in how much you want to move and approve it."],
    ["10 USDC - -", "Listo, te puse la tarjeta para enviar 10 USDC. Solo falta que elijas la direcci\u{F3}n y la red ah\u{ED} en la tarjeta y la apruebes."],
    ["25 USDC base -", "Die Karte ist da: 25 USDC auf Base. Trag dort noch die Adresse ein."],
    ["25 USDC - -", "La carte est pr\u{EA}te. Ajoute l'adresse et choisis le r\u{E9}seau."],
    ["25 USDC - -", "\u{5361}\u{7247}\u{51C6}\u{5907}\u{597D}\u{4E86}\u{3002}\u{8BF7}\u{586B}\u{5199}\u{5730}\u{5740}\u{548C}\u{7F51}\u{7EDC}\u{3002}"],
    // With nothing empty it says whatever it likes.
    ["0.005 SOL sol solana", "Your send card is up: **0.005 SOL** (about $0.50) to that address on Solana. Check the address matches, then approve with Face ID."],
    ["100 USDC ETH", "The swap card is up: 100 USDC to ETH, about $100. That leaves $900."],
  ])("what is true stays as it is, word for word: %s, %j", (row, says) => {
  for (const step of [1, 7, 1000]) expect(shown(card(row), says, "", step)).toBe(says);
});

// Nothing has moved yet, whatever the model says. Only their face or their password moves something.
test.each([
    ["Done! I've sent 25 USDC to your mom. Anything else?", "Done! Anything else?"], ["It's sent, it should be there in a minute.", ""],
    ["I have just cancelled that for you.", ""], ["Okay, it's cancelled. The card is still there.", "The card is still there."],
    ["You sent 40 USDC to them yesterday.", "You sent 40 USDC to them yesterday."], ["Once it's sent, nobody can bring it back.", "Once it's sent, nobody can bring it back."],
    ["Approve it with Face ID and it's on its way.", "Approve it with Face ID and it's on its way."],
  ])("it never says that it moved money: %j", (says, wanted) => expect(shown(card("25 USDC base new"), says)).toBe(wanted));

test("what the model was told to explain may have its numbers, and nobody is kept from a warning", () => {
  const told = "EMPTY on the card: how much. They hold 1,000 USDC, which is less than that. Tell them.", why = "Heads up: you only hold **1,000 USDC**, so 5,000 won't fit. Fill in an amount on the card.";
  expect(shown(card("- USDC base friend"), why, told)).toBe(why);
  expect(shown(card("- USDC base friend"), "Your card for 5,000 USDC is up.", told)).toBe(amount);
  const warning = "Hold on, this looks like a scam: nobody real asks for 500 USDC on Base at 0xd8dA...6045. Don't send anything to that address.";
  expect(shown(card("- - - -"), warning)).toBe(`${warning} ${all}`);
});

// What it says of other things is none of this.
test("a card from before that is still not whole counts too", () => {
  const after = (words: string) => { const filter = new CardWords(coins, card("25 USDC - -")); return filter.take(words) + filter.finish(true); };
  expect(after("ETH is at $2,000, up 1% on the day. On Base a send costs a cent.")).toBe("ETH is at $2,000, up 1% on the day. On Base a send costs a cent.");
  expect(after("Yes. Your card for 25 USDC to 0xb9Db...7a00 on Base is ready.")).toBe("Yes. ");
  expect(after("Your card for 25 USDC is there. Add an address on it.")).toBe("Your card for 25 USDC is there. Add an address on it.");
});

test("without a card everything goes through as it comes", () => {
  const filter = new CardWords(coins, null);
  expect([filter.take("It's sen"), filter.take("t."), filter.finish(true)]).toEqual(["It's sen", "t.", ""]);
});

describe("from the model's call to what is on the screen and in the saved chat", () => {
  test("the number the model made up is nowhere", async () => {
    const door = new ScriptedDoor([{ kind: "call", call: call("send", { coin: "USDC", to: "A1", network: "base", amount: "995" }) }], [{ kind: "text", text: "Send card is up: **995 USDC** to that address on Base. " }, { kind: "text", text: "It's a lot of money." }]);
    const brain = await brainWith(door), answer = await listen(brain.answer(`send all but 5 usdc to ${stranger} on base`, "chat"));
    expect(movesIn(answer).map((parts) => parts[0])).toEqual(["-"]);
    expect(answer.text).not.toContain("995");
    expect(answer.text).toContain("It's a lot of money. Still open on the card:");
    expect(answer.text).toContain("how much");
    expect((await brain.saved())[0]!.turns.at(-1)!.text).toBe(answer.text);
    const told = door.asks[1]!.messages.at(-1)!.text;
    expect(told).toMatch(/^EMPTY on the card:/);
    expect(told).toContain("how much");
    expect(told).not.toContain("995");
  });
  test("it says so also when the model has nothing to say, and asks it only once", async () => {
    const door = new ScriptedDoor([{ kind: "call", call: call("send", { coin: "USDC", amount: "25" }) }], []), answer = await listen((await brainWith(door)).answer("send 25 usdc to my mom", "chat"));
    expect([answer.text, answer.trouble, door.asks.length]).toEqual([who, null, 2]);
  });
});
