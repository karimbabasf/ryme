import { describe, expect, it } from "vitest";
import { fromIso } from "../../src/engine/clock";
import { at, parse, stableText, text } from "../../src/engine/json";
import { readQuote } from "../../src/engine/quote";
import { fixtureText, requestOf } from "../support";

/**
 * A real answer of 1Click's, with its real signature, bent as text: the way somebody on the line could. Either it is refused, or
 * it reads exactly as it did before. Our reader uses the same tree for the signature and for the money, so what is left to try is
 * making one text mean two things.
 */
describe("Sound: the signature on a quote", () => {
  const real = fixtureText("quote-live"), answer = parse(real), request = requestOf(at(answer, "quoteRequest")), now = fromIso(text(at(answer, "timestamp")))!;
  const read = (written: string | Uint8Array) => {
    const { receipt: _, ...quote } = readQuote(parse(written), request, now);
    return quote;
  };
  const before = read(real), address = before.address!, out = text(at(answer, "quote", "amountOut"))!;
  const bend = (name: string, by: (written: string) => string) => [name, by] as const;

  const tries = [
    bend("another address", (t) => t.replaceAll(address, "f".repeat(64))),
    bend("a second address after the first", (t) => t.replace(`"depositAddress":`, `"depositAddress":"${"f".repeat(64)}","depositAddress":`)),
    bend("a second address, its name spelled with an escape", (t) => t.replace(`"depositAddress":`, `"deposit\\u0041ddress":"${"f".repeat(64)}","depositAddress":`)),
    bend("a second quote", (t) => t.replace(`"quote":`, `"quote":{"depositAddress":"${"f".repeat(64)}"},"quote":`)),
    bend("a quote behind the name JavaScript gives a meaning", (t) => t.replace(`"quote":`, `"__proto__":{"quote":{"depositAddress":"${"f".repeat(64)}"}},"quote":`)),
    bend("the whole answer behind that name", (t) => `{"__proto__":${t}}`),
    bend("an address with a letter that only looks right", (t) => t.replaceAll(address, address.replace(/[ace]/, (one) => ({ a: "а", c: "с", e: "е" })[one]!))),
    bend("an invisible letter in the address", (t) => t.replaceAll(address, `${address}\\u200b`)),
    bend("a point at the end of the amount", (t) => t.replaceAll(`"${out}"`, `"${out}.0"`)),
    bend("an amount as a number", (t) => t.replace(`"amountOut":"${out}"`, `"amountOut":${out}`)),
    bend("a larger amount", (t) => t.replace(`"amountOut":"${out}"`, `"amountOut":"${out}0"`)),
    bend("zeros before the amount", (t) => t.replace(`"amountOut":"${out}"`, `"amountOut":"00${out}"`)),
    bend("a smaller minimum", (t) => t.replace(/"minAmountOut":"(\d)/, `"minAmountOut":"0$1`)),
    bend("slippage in other words", (t) => t.replace(/"slippageTolerance":(\d+)/, `"slippageTolerance":$1.0`)),
    bend("slippage with an exponent", (t) => t.replace(/"slippageTolerance":(\d+)/, `"slippageTolerance":$1e0`)),
    bend("a memo that was not there", (t) => t.replace(`"depositAddress":`, `"depositMemo":"1","depositAddress":`)),
    bend("dry, which takes the address out of what is signed", (t) => t.replace(`"dry":false`, `"dry":true`)),
    bend("no word about dry", (t) => t.replace(/"dry":false,?/, "")),
    bend("dry as an empty text", (t) => t.replace(`"dry":false`, `"dry":""`)),
    bend("an earlier time", (t) => t.replace(/"timestamp":"20(\d\d)/, `"timestamp":"19$1`)),
    bend("a time with another zone", (t) => t.replace(/("timestamp":"[^"]+)Z"/, `$1+00:00"`)),
    bend("a receiver that is another account", (t) => t.replace(/"recipient":"(.)/, (_, one: string) => `"recipient":"${one === "0" ? "1" : "0"}`)),
    bend("refunds to somebody else", (t) => t.replace(/"refundTo":"(.)/, (_, one: string) => `"refundTo":"${one === "0" ? "1" : "0"}`)),
    bend("something after the end", (t) => `${t} {}`),
    bend("a byte order mark", (t) => `\ufeff${t}`),
  ] as const;

  it.each(tries)("%s changes nothing or is refused", (_, by) => {
    const bent = by(real);
    expect(bent).not.toBe(real);
    const now_ = (() => {
      try {
        return read(bent);
      } catch {
        return null;
      }
    })();
    if (now_ !== null) expect(now_).toEqual(before);
  });

  it("holds against 4,000 single letters changed at random", () => {
    let refused = 0, same = 0;
    for (let round = 0; round < 4000; round += 1) {
      const at_ = Math.floor(Math.random() * real.length), letter = String.fromCharCode(32 + Math.floor(Math.random() * 95));
      if (real[at_] === letter) continue;
      const bent = real.slice(0, at_) + letter + real.slice(at_ + 1);
      try {
        expect(stableText({ q: JSON.stringify(read(bent), (_, v: unknown) => (typeof v === "bigint" ? String(v) : v)) })).toBe(stableText({ q: JSON.stringify(before, (_, v: unknown) => (typeof v === "bigint" ? String(v) : v)) }));
        same += 1;
      } catch (error) {
        if (error instanceof Error && error.name === "AssertionError") throw new Error(`Letter ${at_} became ${JSON.stringify(letter)} and the quote reads differently: ${bent.slice(at_ - 30, at_ + 30)}`);
        refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(1000);
    expect(same + refused).toBeGreaterThan(3500);
  });
});
