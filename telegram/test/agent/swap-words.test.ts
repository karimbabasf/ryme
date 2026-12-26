import { expect, test } from "vitest";
import { book, call, fill, momentOf, partsOf, type Talk, toolbox } from "./talks";

/** The twin of SwapWordsTests.swift. Who pays in a swap. A right card is what the person plainly said, part by part, and an empty part is never wrong. "*" is any amount. */

interface Around { card?: string | null; holds?: Record<string, string> }
const cases: [says: string, call: string, right: string[], around?: Around][] = [
    ["get me some eth for my usdc", "100|USDC|ETH", ["* USDC ETH"], { card: null }], ["sol for my usdc please", "100|USDC|SOL", ["* USDC SOL"], { card: null }],
    ["i want usdc for my sol", "2|SOL|USDC", ["* SOL USDC"], { card: null }], ["i need some dollars for my eth", "1|ETH|USDC", ["* ETH USDC"], { card: null }],
    ["don't spend my usdc, use sol to buy eth", "2|SOL|ETH", ["* SOL ETH"], { card: null }], ["dont sell my eth, sell sol", "2|SOL|USDC", ["* SOL USDC"], { card: null }],
    ["with eth at 2000 i want to sell my sol", "2|SOL|USDC", ["* SOL USDC"], { card: null }],
    ["with btc this low, put my usdc into eth", "100|USDC|ETH", ["* USDC ETH"], { card: null, holds: { USDC: "1000", BTC: "0.1" } }],
    ["i swapped eth to usdc yesterday, swap it back", "100|USDC|ETH", ["* USDC ETH"], { card: null }],
    ["swap eth to usdc. no wait, the other way around", "100|USDC|ETH", ["* USDC ETH"], { card: null }],
    ["the other way around", "0.05|ETH|USDC", ["* ETH USDC"], { card: "100 USDC ETH" }],
    ["swap 100 usdc, i mean usdt, to eth", "100|USDT|ETH", ["* USDT ETH"], { card: null, holds: { USDC: "1000", USDT: "1000" } }],
  ];

// The payer the model heard right is replaced by one that the code guessed.
test.each(cases)("the payer is theirs: %s", async (says, asked, right, { card: before = "25 USDC base new", holds } = {}) => {
  const turns: Talk["turns"] = [...(before === null ? [] : [{ me: "a swap please" }, { agent: "Your card is up.", cards: [`swap ${before}`] }]), { me: says }], [amount, from, to] = asked.split("|").map((one) => book[one] ?? one);
  const result = await toolbox.run(call("swap", { amount, from, to }), momentOf({ name: says, turns, right, ...(holds ? { holds } : {}) })), card = result.card ? partsOf(result.card) : [];
  const isRight = card.every((one) => one === "-") || right.some((row) => row.split(" ").every((one, index) => card[index] === "-" || one === "*" || one === card[index]));
  expect(isRight, `${card.join(" ")}, and not ${right.join()}. The model heard: ${result.text.slice(0, 160)}`).toBe(true);
  expect(fill(says)).toBe(says);
});
