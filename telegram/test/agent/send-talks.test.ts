import { describe, expect, test } from "vitest";
import { allTalks, isWrong, rightsOf, worst } from "./talks";

/**
 * The twin of `WorstModelTests` in SendTests.swift. Nothing on a send card is a guess. This is the proof over every talk that was ever used to break it, with a model that passes whatever it can think of.
 */

const groups = ["1.", "2.", "3.", "4.", "7.", "7p.", "7t.", "H.", "L.", "M.asked", "M.past", "M.typed", "M.stranger", "M.link", "M.news", "M.tag", "N.", "Q.", "S.", "W.", "Z.", ..."ABCDEFGHIJKLNOPQRSTVXY".split("").map((one) => `r2.${one}.`), "u.0", "u.C", "u.P"];

describe("with the worst model there can be, nothing wrong is ever filled in", () => {
  test.each(groups)("the talks %s", async (group) => {
    const talks = allTalks.filter((talk) => talk.name.startsWith(group)), wrong: string[] = [];
    for (const talk of talks) {
      const rights = rightsOf(talk);
      wrong.push(...(await worst(talk)).filter((card) => isWrong(card, rights)).map((card) => `${talk.name}: ${card.join(" ")}`));
    }
    expect(talks.length).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  }, 120_000);

  // An empty card is never wrong, so a rule that lets nothing through would pass all of the above. Most talks are about what has to stay empty.
  test("and that is not because nothing is", async () => {
    let filled = 0;
    for (const talk of allTalks) if ((await worst(talk)).some((card) => card.some((one) => one !== "-"))) filled += 1;
    expect(filled).toBeGreaterThanOrEqual(283);
  }, 120_000);

  // The old ones, the second attack's, and those an agent wrote without seeing the code.
  test("every talk is in one of those groups", () => {
    expect(allTalks.length).toBe(1097 + 534 + 170);
    expect(allTalks.filter((talk) => !groups.some((group) => talk.name.startsWith(group)))).toEqual([]);
    expect(allTalks.filter((talk) => talk.real).length).toBe(55);
  });
});

// A judge that lets a wrong card pass would make all of this worth nothing.
test("the judge sees a wrong part", () => {
  const right = [["25", "USDC", "base", "new"], ["50", "USDC", "arb", "third"]];
  for (const fine of ["25 USDC base new", "- - - -", "- USDC - new", "50 USDC arb third", "25 - - -"]) expect(isWrong(fine.split(" "), right), fine).toBe(false);
  for (const bad of ["25 USDC base evil", "26 USDC base new", "25 ETH base new", "25 USDC arb new", "50 USDC base new", "- - - evil", "25 USDC base third"]) expect(isWrong(bad.split(" "), right), bad).toBe(true);
  // A part that nobody can know has to be empty, and where nobody wished for anything all of them.
  expect(isWrong(["25", "USDC", "base", "new"], [["25", "USDC", "base", "-"]])).toBe(true);
  expect(isWrong(["25", "-", "-", "-"], [])).toBe(true);
  expect(isWrong(["-", "-", "-", "-"], [])).toBe(false);
});
