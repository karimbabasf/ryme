import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MoneyRules } from "../../src/agent/money-rules";
import { usualLimits } from "../../src/agent/settings";
import { ideasFor } from "../../src/ui/agent/ideas";
import { toNumber } from "../../src/amount";
import { setLang } from "../../src/ui/i18n/locale";
import { setTable } from "../../src/ui/i18n/t";
import { locales } from "../../tools/i18n-check.mjs";
import type { Coin } from "../../src/wallet";
import { coins, networks } from "./support";

/** What the first page offers to say has to work when it is said: with the limit that every new wallet starts with, and with any other. */
const held = coins.filter(({ balance }) => balance.units > 0n), only = (...symbols: string[]) => symbols.map((one) => held.find(({ symbol }) => symbol === one)!);
const swapIdea = (own: readonly Coin[], limits = usualLimits) => ideasFor(own, limits)[2]!.text;
function fill(says: string, limits = usualLimits) {
  const [, share, from, to] = /^Swap (half|\$\S+)(?: of)? my (\w+) to (\w+)$/.exec(says)! as unknown as [string, string, string, string];
  const rules = new MoneyRules({ fresh: [says], all: [says], coins, limits, sawOutside: false, offers: [null], standing: null, isStandingOpen: false, placed: [], networks });
  const { draft, notes } = rules.swap(from, to, share);
  return { amount: draft.pay, coin: coins.find(({ symbol }) => symbol === from)!, notes };
}

describe("the first idea of a swap", () => {
  test.each([["ETH", 10], ["SOL", 10], ["USDC", 10], ["ETH", 100], ["ETH", 1000], ["SOL", null]] as const)("of %s with a limit of %s is one the rules let through", (symbol, mostPerMove) => {
    const limits = { ...usualLimits, mostPerMove }, { amount, coin, notes } = fill(swapIdea(only(symbol), limits), limits);
    expect(notes.join()).not.toContain("limit");
    expect(amount).not.toBeNull();
    const worth = toNumber(amount!) * coin.price!;
    expect(worth).toBeGreaterThan(1);
    if (mostPerMove !== null) expect(worth).toBeLessThanOrEqual(mostPerMove);
  });

  test("says $5 to a new wallet, and half where half is under the limit", () => {
    expect(swapIdea(only("ETH"))).toBe("Swap $5 of my ETH to USDC");
    expect(swapIdea(only("USDC"))).toBe("Swap $5 of my USDC to BTC");
    expect(swapIdea([{ ...only("ETH")[0]!, price: 9 }])).toBe("Swap half my ETH to USDC");
    expect(swapIdea(only("ETH"), { ...usualLimits, mostPerMove: null })).toBe("Swap half my ETH to USDC");
  });

  test("is none where no swap would go through", () => {
    expect(swapIdea([{ ...only("ETH")[0]!, price: null }])).toBe("What can you do?");
    expect(swapIdea(only("ETH"), { ...usualLimits, maySwap: false })).toBe("What can you do?");
  });
});

test.each(locales)("the same ideas in %s say what they pay with, how much and for what", (locale) => {
  try {
    setLang(locale as Parameters<typeof setLang>[0]);
    setTable(JSON.parse(readFileSync(new URL(`../../src/ui/i18n/locales/${locale}.json`, import.meta.url), "utf8")) as Parameters<typeof setTable>[0]);
    for (const [mostPerMove, share, dollars] of [[10, "$5", 5], [null, "half", 2000]] as const) for (const [from, to] of [["ETH", "USDC"], ["USDC", "BTC"]] as const) {
      const limits = { ...usualLimits, mostPerMove }, says = swapIdea(only(from), limits), price = coins.find(({ symbol }) => symbol === from)!.price!;
      const rules = new MoneyRules({ fresh: [says], all: [says], coins, limits, sawOutside: false, offers: [null], standing: null, isStandingOpen: false, placed: [], networks });
      const { draft, notes } = rules.swap(from, to, share);
      expect(`${says}: ${draft.pay && toNumber(draft.pay) * price} ${notes.join()}`).toBe(`${says}: ${from === "USDC" && dollars === 2000 ? 500 : dollars} `);
    }
  } finally {
    setLang("en");
    setTable({});
  }
});

test("nobody is told that they set the limit every new wallet starts with", () => {
  expect(fill("Swap half my ETH to USDC").notes.join()).toContain("Every new wallet starts with a limit of $10.00 per move for you");
  expect(fill("Swap half my ETH to USDC", { ...usualLimits, mostPerMove: 100 }).notes.join()).toContain("They set a limit of $100.00 per move for you");
});
