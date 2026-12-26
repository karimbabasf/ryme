import { describe, expect, it } from "vitest";
import { needsEdit, wayOn, wayTitle } from "../src/ui/kit/wayOn";
import type { WalletProblem } from "../src/wallet";

/** The button asks for what helps, and never for the same answer once more. */
describe("the way on", () => {
  const title = (problem: WalletProblem) => wayTitle(wayOn(problem));
  it("says what gets somebody past each kind of problem", () => {
    expect(title({ kind: "quoteExpired" })).toBe("Get a new price");
    expect(title({ kind: "tooCostly", share: 0.04 })).toBe("Try a bigger amount");
    expect(title({ kind: "needsFee", keep: { units: 5n, scale: 2 } })).toBe("Try a smaller amount");
    expect(title({ kind: "coinAddress" })).toBe("Check the address");
    expect(title({ kind: "lastMayHaveGone" })).toBe("See activity");
    expect(title({ kind: "offline" })).toBe("Try again");
    expect(title({ kind: "stillChecking", until: new Date(2026, 11, 20, 15, 7) })).toBe("Wait until 3:07 PM");
  });
  it("is off where something has to be typed first", () => {
    const edits = (["belowMinimum", "notEnough", "badAddress", "offline", "alreadySent"] as const).map((kind) => needsEdit(wayOn({ kind } as WalletProblem)));
    expect(edits).toEqual([true, true, true, false, false]);
  });
});
