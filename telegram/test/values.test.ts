import { describe, expect, it, test } from "vitest";
import { exactText, floorTo, parseAmount } from "../src/amount";
import { fromIso, iso, since } from "../src/engine/clock";
import { at, list, Malformed, maxUnits, parse, stableText, text, units } from "../src/engine/json";
import { part, total } from "../src/engine/units";

describe("JSON", () => {
  it("keeps the text of numbers and sorts keys", () => {
    const json = parse(`{"b":1.50,"a":[1e3,-0.0,12345678901234567890123],"_":true,"Z":null}`);
    expect(stableText(json)).toBe(`{"Z":null,"_":true,"a":[1e3,-0.0,12345678901234567890123],"b":1.50}`);
    expect(units(list(at(json, "a"))![2])).toBe(12_345_678_901_234_567_890_123n);
  });

  it("escapes strings the way JavaScript does, which is what 1Click signs", () => {
    const json = parse(String.raw`"\u0001\u001f\b\t\n\f\r\"\\\/é\ud83d\ude00\u2028"`);
    expect(text(json)).toBe('\u0001\u001f\b\t\n\f\r"\\/é😀\u2028');
    expect(stableText(json)).toBe('"\\u0001\\u001f\\b\\t\\n\\f\\r\\"\\\\/é😀\u2028"');
  });

  test.each([
    "", "{", "[1,]", '{"a":1,}', "01", "1.", "+1", "nul", '"\t"', '{"a":1 "b":2}', "1 2", String.raw`"\x"`, String.raw`"\ud800"`, String.raw`"\ud83dx"`,
    String.raw`"\udc00\ud800"`, "NaN", '{"a":1,"a":2}', String.raw`{"a":{"b":1,"\u0062":2}}`, '"open', "[1", "tru", "--1", "1e", ".5",
  ])("refuses broken or two-faced text: %s", (broken) => expect(() => parse(broken)).toThrow(Malformed));

  it("refuses bytes that are not UTF-8, and nesting that would crash it", () => {
    expect(() => parse(Uint8Array.of(0x22, 0xff, 0x22))).toThrow(Malformed);
    expect(() => parse("[".repeat(100_000))).toThrow(Malformed);
  });

  it("has no back door through the names JavaScript gives a meaning", () => {
    const json = parse(`{"__proto__":{"dry":true},"constructor":1}`);
    expect(at(json, "dry")).toBeUndefined();
    expect(at(json, "toString")).toBeUndefined();
    expect(stableText(json)).toBe(`{"__proto__":{"dry":true},"constructor":1}`);
  });

  it("reads units as whole numbers or nothing", () => {
    for (const bad of ["-1", "1.0", "1e3", '"0x10"', '" 1"', '""', "null", '"１"', '"340282366920938463463374607431768211456"']) expect(units(parse(bad)), bad).toBeNull();
    expect(units(parse('"340282366920938463463374607431768211455"'))).toBe(maxUnits);
  });

  it("agrees with JSON.parse on 2000 random documents", () => {
    const make = (depth: number): unknown => {
      const kind = Math.floor(Math.random() * (depth > 3 ? 4 : 6));
      const word = () => String.fromCodePoint(...Array.from({ length: Math.floor(Math.random() * 8) }, () => [34, 92, 10, 97, 233, 0x2028, 0x1f600, 31][Math.floor(Math.random() * 8)]!));
      if (kind === 0) return null;
      if (kind === 1) return Math.random() < 0.5;
      if (kind === 2) return (Math.random() - 0.5) * 10 ** Math.floor(Math.random() * 30);
      if (kind === 3) return word();
      const length = Math.floor(Math.random() * 4);
      return kind === 4 ? Array.from({ length }, () => make(depth + 1)) : Object.fromEntries(Array.from({ length }, (_, i) => [word() + i, make(depth + 1)]));
    };
    for (let i = 0; i < 2000; i += 1) {
      const document = make(0);
      expect(JSON.parse(stableText(parse(JSON.stringify(document, null, i % 3))))).toEqual(document);
    }
  });
});

describe("amounts", () => {
  test.each([
    ["1.25", 6, 1_250_000n], ["0", 6, 0n], [".5", 6, 500_000n], ["5.", 6, 5_000_000n], ["007", 2, 700n],
    ["0.0000019", 6, 1n], ["1.999999999", 6, 1_999_999n], ["3", 0, 3n], ["3.9", 0, 3n],
  ])("%s at %i decimals is cut and never rounded up", (typed, scale, expected) => expect(floorTo(parseAmount(typed)!, scale).units).toBe(expected));

  test.each(["", ".", "-1", "+1", "1,5", "1.2.3", "1e6", " 1", "1 ", "0x1", "NaN", "١", "9".repeat(42)])("%j is not an amount", (typed) => expect(parseAmount(typed)).toBeNull());

  it("brings a whole NEAR balance through the round trip", () => {
    const held = { units: 894_697_028_778_374_732_410_224n, scale: 24 };
    expect(exactText(held)).toBe("0.894697028778374732410224");
    expect(floorTo(parseAmount(exactText(held))!, 24)).toEqual(held);
  });

  it("has no sum where intents.near could not count that far", () => {
    expect(total([{ units: maxUnits, scale: 6 }, { units: 1n, scale: 6 }], 6)).toBeNull();
    expect(total([{ units: maxUnits, scale: 6 }], 18)).toBeNull();
    expect(total([], 6)).toEqual({ units: 0n, scale: 6 });
    expect(part(100n, 9950n, 10_000n)).toBe(99n);
  });
});

describe("clocks", () => {
  it("writes and reads a date the way 1Click does", () => {
    expect(iso(1_797_665_415_017)).toBe("2026-12-19T07:30:15.017Z");
    for (let i = 0; i < 2000; i += 1) {
      const time = 1_700_000_000_000 + Math.floor(Math.random() * 2e11);
      expect(fromIso(iso(time))).toBe(time);
    }
    for (const bad of ["", "2026-12-19", "2026-12-19T07:30:15", "2026-12-19T07:30:15+01:00", "soon", null]) expect(fromIso(bad)).toBeNull();
  });

  it("knows that a page slept, and is not fooled by a clock set back", () => {
    const then = { wall: 1000, steady: 500 };
    const clock = (now: number, steady: number) => ({ now: () => now, steady: () => steady, pause: async () => {} });
    expect(since(then, clock(3_601_000, 700))).toBe(3_600_000);
    expect(since(then, clock(-9_000_000, 90_500))).toBe(90_000);
  });
});
