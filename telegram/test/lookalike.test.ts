import { describe, expect, it } from "vitest";
import { isSameAddress, looksLike } from "../src/ui/kit/lookalike";

const paid = "0x52908400098527886E0F7030069857D2E4169EE7";

describe("an address that only looks like one that was paid", () => {
  it("is told by its start and its end, whatever the case", () => {
    expect(looksLike("0x529aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa9EE7", paid)).toBe(true);
    expect(looksLike("0x5290840009852788aaaaaaaaaaaaaaaaaaaaaaaa", paid)).toBe(false);
    expect(looksLike("UQDrjaLahLkMB-hMCmkzOyBuHJ139ZUYmPHu6RRBKnbdLIYI", "UQDrjxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxLIYI")).toBe(true);
  });
  it("is not the address itself, nor one that only shares what all of them start with", () => {
    expect(looksLike(paid.toLowerCase(), paid)).toBe(false);
    expect(isSameAddress(paid.toLowerCase(), paid)).toBe(true);
    expect(looksLike("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", "bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx5mdq")).toBe(false);
    expect(isSameAddress("7xKXtg2C", "7xkxtg2c")).toBe(false);
  });
});
