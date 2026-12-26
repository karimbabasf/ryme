import { expect, test } from "vitest";
import { call, chatOf, inTurn, listen, ScriptedDoor, Stage, text } from "./stage";

/**
 * A one-time address takes money from one network, and what comes in over another is lost. So whatever the model thinks, the card has the network the person named, or lets them pick.
 *
 * What was said, theirs first and then in turn. What the model asks for. And the network on the card: "pick" for none, "no card" for an answer in words.
 */
test.each<[string[], string, string | null, string]>([
  [["I want to receive USDC"], "USDC", "base", "pick"], [["show my USDC address"], "USDC", "ethereum", "pick"], [["how do I get ETH in here?"], "ETH", "ethereum", "pick"], [["show me my ETH address"], "ETH", "eth", "pick"],
  [["my friend wants to pay me in USDC"], "USDC", null, "pick"], [["receive USDC on Base or Arbitrum, I don't care"], "USDC", "base", "pick"], [["my USDC address, but not on Ethereum"], "USDC", "ethereum", "pick"],
  [["show my USDC address, he wrote \"I pay you on Ethereum\""], "USDC", "ethereum", "pick"],
  // Arbitrum is a coin too, and "my Arbitrum address" can mean that one.
  [["what's my Arbitrum address for USDC?"], "USDC", "arbitrum", "pick"],
  // Their word, also where the model heard another one or none.
  [["I want to receive USDC on Base"], "USDC", "base", "base"], [["I want to receive USDC on Base"], "USDC", "ethereum", "base"], [["what's my Base address for USDC?"], "USDC", null, "base"], [["receive ETH on Ethereum"], "ETH", "ethereum", "eth"],
  [["give me an ERC-20 address for USDT"], "USDT", "ethereum", "eth"],
  // The answer to a question about it, and only to that one.
  [["receive USDC", "On which network?", "solana"], "USDC", "solana", "sol"], [["receive ETH", "Ethereum, Base, Arbitrum or Optimism?", "eth"], "ETH", "ethereum", "eth"], [["receive USDC", "Shall I take Base?", "yes"], "USDC", "base", "pick"],
  [["what does a send on Base cost?", "About a cent.", "ok show my USDC address"], "USDC", "base", "pick"],
  // Where there is only one, nobody has to say it.
  [["show my bitcoin address"], "BTC", null, "btc"], [["show my bitcoin address"], "BTC", "bitcoin", "btc"],
  [["receive BTC on Base"], "BTC", "base", "no card"], [["I want to receive USDC on zkSync"], "USDC", "zksync", "no card"], [["I want to receive USDC"], "USDC", "zksync", "pick"],
])("the network is the one they named: %j, %s on %s", async (says, coin, network, wanted) => {
  const stage = new Stage(), turns = inTurn(says.slice(0, -1));
  if (turns.length > 0) await stage.had(chatOf("chat", turns));
  const door = new ScriptedDoor([call("receive", { coin, ...(network === null ? {} : { network }) })], [text("Here you go.")]), shown = await listen((await stage.brain(door)).answer(says.at(-1)!, "chat")), told = door.told.at(-1) ?? "";
  const card = shown.cards[0]?.card;
  expect(card === undefined ? "no card" : card.kind === "receive" && card.coin === coin ? (card.network?.id ?? "pick") : "another card", told).toBe(wanted);
  // The model hears what is on the card, so it doesn't talk about another network.
  expect(told).toContain(wanted === "pick" ? "lets them pick" : wanted === "no card" ? "can't come in on that network. It can on: " : "on ");
  if (wanted === "no card") expect(shown.missed).toEqual(["Didn't get an address"]);
});
