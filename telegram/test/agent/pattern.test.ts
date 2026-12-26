import { describe, expect, test } from "vitest";
import { CardWords } from "../../src/agent/card-words";
import { holdsSecret, OwnWords } from "../../src/agent/own-words";
import { all, back, count, front, has, re, swap } from "../../src/agent/pattern";
import { PlainWords } from "../../src/agent/plain-words";
import { coins, networks } from "./support";
import { sendOf } from "./talks";

/** Not in Swift, where the compiler reads the patterns. What is expected here was printed by a Swift program on 2026-12-20, for `\b\w+\b` and for `\b`. */

test.each([
  ["don't go", ["go"], [0, 5, 6, 8]], ["la moiti\u{E9} no", ["la", "moiti\u{E9}", "no"], [0, 2, 3, 9, 10, 12]], ["1,000;5 a:b", [], [0, 7, 8, 11]], ["e-mail 3.5x no_more", ["e", "mail", "no_more"], [0, 1, 2, 6, 7, 11, 12, 19]],
  ["\u{6211}\u{8981}\u{4E00}\u{534A}", ["\u{6211}\u{8981}\u{4E00}\u{534A}"], [0, 1, 2, 3, 4]], ["25usdc\u{5230}base", ["25usdc\u{5230}base"], [0, 6, 7, 11]], ["\u{AC00}\u{B098} no", ["\u{AC00}\u{B098}", "no"], [0, 1, 2, 3, 5]], ["a.b c. d", ["c", "d"], [0, 3, 4, 5, 6, 7, 8]],
  ["half1 1half", ["half1", "1half"], [0, 5, 6, 11]], ["x\u{B2} no", ["x\u{B2}", "no"], [0, 1, 2, 3, 5]], ["\u{FF12}\u{FF15} usdc", ["\u{FF12}\u{FF15}", "usdc"], [0, 2, 3, 7]], ["\u{BD}of", ["\u{BD}of"], [0, 1, 3]], ["rock'n'roll 'tis", ["tis"], [0, 11, 12, 13, 16]],
  ["\u{43D}\u{435}\u{442},\u{441}", ["\u{43D}\u{435}\u{442}", "\u{441}"], [0, 3, 4, 5]], ["50/50 a/b", ["50", "50", "a", "b"], [0, 2, 3, 5, 6, 7, 8, 9]], ["_a_ -b-", ["_a_", "b"], [0, 3, 4, 5, 6, 7]], ["1:30 1.5.2026", ["1", "30"], [0, 1, 2, 4, 5, 13]],
  ["i\u{2019}ve 5\u{2019}000", [], [0, 4, 5, 10]], ["ab12cd", ["ab12cd"], [0, 6]], ["a\u{30A2}b", ["a\u{30A2}b"], [0, 1, 2, 3]],
] as [string, string[], number[]][])("words end where Swift ends them: %j", (text, words, edges) => {
  expect(all(text, re`\b\w+\b`).map((found) => found[0])).toEqual(words);
  expect(all(text, re`\b`).map((found) => found.index)).toEqual(edges);
});

test("a class can hold a blank and everything else, and never a class that can't be written in it", () => {
  expect(swap("a ```x\ny ]``` b", re`${"```"}[\s\S]*?${"```"}`, "-")).toBe("a - b");
  expect(() => re`[\D]`).toThrow(SyntaxError);
  expect(() => re`[\w\W]`).toThrow(SyntaxError);
});

test("the same pattern gives the same answer each time", () => {
  const no = re`\bno\b`;
  expect([1, 2, 3].map(() => has("no", no))).toEqual([true, true, true]);
});

test("signs are counted as people see them, and half of one is never kept", () => {
  const family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
  expect([count(family), count(`a${family}b`), count("plain")]).toEqual([1, 3, 5]);
  expect([front(`${family}${family}`, 1), back(`a${family}`, 1), back("abc", 0)]).toEqual([family, family, ""]);
});

describe("a number with something joined on it", () => {
  // A keycap looks like its digit, so "5 0" in two of them is fifty to whoever sees it, and the pattern sees a five. Swift finds it unclear too.
  const keys = "5\u{FE0F}\u{20E3}0\u{FE0F}\u{20E3}";
  test.each([`swap ${keys} usdc to eth`, "swap 5\u{200D}0 usdc to eth", "swap 5\u{200B}0 usdc to eth", "swap 5\u{301} usdc to eth"])("is not clear: %j", (says) => expect(OwnWords.in(says).isUnclear).toBe(true));
  test("and never an amount of a send", () => {
    expect(new PlainWords(`send ${keys} usdc to my mom`, coins, networks).amount).toBeNull();
    expect(OwnWords.in("swap 50 usdc to eth").isUnclear).toBe(false);
  });
});

// The agent's own words can be long, and what somebody pastes as well.
test.each([" ", "'", "`", "\"", "1,", "1.", "ok, ", "hmm", "5 ", "with 5 ", "\n", "> \n", "5 % ", "i just ", "it's now ", "1 thousand ", "\u{301}", "\u{4E00}", "yes ", "up by about ", "!*\"", "a\u{200D}", "0xb9"])("a long row of %j is read in no time", (piece) => {
  const text = `${piece.repeat(Math.ceil(6000 / piece.length))}\u{1}z`, start = performance.now(), filter = new CardWords(coins, { kind: "send", draft: sendOf("25 USDC - -") });
  for (const words of [OwnWords.in(text), OwnWords.suggested(text)]) void [words.isYes, words.isClearYes, words.isAboutMoving, words.isUnclear, words.clearAmounts(coins), words.payer(words.named(coins))];
  void [new PlainWords(text, coins, networks), holdsSecret(text), filter.take(`card ${text}`), filter.finish(true)];
  expect(performance.now() - start).toBeLessThan(3000);
});
