import { afterEach, describe, expect, it, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { amount, exactText } from "../src/amount";
import { fieldShown, fieldText, readAmount, typeAmount, type Unread } from "../src/ui/format";
import { intl, locales, setLang } from "../src/ui/i18n/locale";

const cleanAmount = (raw: string, before: string, decimals: number, unit: string): string => typeAmount(raw, before, decimals, unit).text;
/** The whole field after somebody pasted into an empty one. */
const pasted = (text: string, unit = "ETH", decimals = 18) => cleanAmount(text, "", decimals, unit);
/** One key at a time, the way a person types. */
const typed = (keys: string, decimals = 18) => [...keys].reduce((before, key) => cleanAmount(before + key, before, decimals, "ETH"), "");

describe("an amount somebody typed", () => {
  test.each([["1.5", "1.5"], ["1,5", "1.5"], [".5", "0.5"], [",5", "0.5"], ["007", "7"], ["0.05", "0.05"], ["1,5,5", "1.55"], ["1.2.3", "1.23"], ["12a", "12"], ["1e5", "15"]])("%s is %s", (keys, text) => expect(typed(keys)).toBe(text));
  it("has no more decimals than the coin", () => expect(typed("1.23456789", 6)).toBe("1.234567"));
  it("can be taken away again", () => {
    expect(cleanAmount("1", "1.5", 18, "ETH")).toBe("1");
    expect(cleanAmount("", "1.5", 18, "ETH")).toBe("");
    expect(cleanAmount(",", "1234.5", 18, "ETH")).toBe("0.");
  });
});

/** Review finding Low 7: a pasted "1.5" became 15 on a phone that writes a comma. */
describe("an amount somebody pasted is never more than was meant", () => {
  test.each([
    ["1.5", "1.5"], ["1,5", "1.5"], ["0,123", "0.123"], ["12,50", "12.50"], ["1,2345", "1.2345"], [",5", "0.5"],
    ["1,234.56", "1234.56"], ["1.234,56", "1234.56"], ["1 234,56", "1234.56"], ["1\u202f234,56", "1234.56"], ["1'234.56", "1234.56"],
    ["1,234", "1234"], ["1.234", "1.234"], ["1,234,567", "1234567"], ["1.234.567", "1234567"], ["1.234.567,89", "1234567.89"],
    [" 250 ", "250"], ["1.5 ETH", "1.5"], ["eth 1.5", "1.5"],
  ])("%s is %s", (text, meant) => expect(pasted(text)).toBe(meant));

  test.each(["1e5", "0x15", "1.5k", "$250", "1.5 BTC", "1,234,56", "1.5 1.5", "-1.5", "1..5", "hello", "1.5 ETH to Bob", "."])("%s changes nothing", (text) => {
    expect(cleanAmount(text, "", 18, "ETH")).toBe(text === "." ? "0." : "");
    expect(cleanAmount(`${text}  `, "7", 18, "ETH")).toBe("7");
  });

  it("reads dollars only for a coin that is one", () => {
    expect(pasted("$1,204.50", "USDC", 6)).toBe("1204.50");
    expect(pasted("$1,204.50", "SOL", 9)).toBe("");
  });
});

interface Pasted { text: string; unit?: string; point: string; comma: string }
const shared: { pasted: Pasted[]; typed: { text: string; means: string }[] } = JSON.parse(readFileSync(new URL("../../RymeTests/Fixtures/amounts.json", import.meta.url), "utf8"));

/** The one list both apps read from, in every language the app has. */
describe.each(locales)("an amount in %s", (locale) => {
  afterEach(() => (setLang("en"), vi.unstubAllGlobals()));
  const start = () => {
    setLang(locale);
    // A phone in the same language: what a lone "1,234" is on another one has a test of its own.
    vi.stubGlobal("navigator", { language: intl() });
    return new Intl.NumberFormat(intl()).format(1.5).includes(",") ? "comma" : "point";
  };

  it("is read as it was meant when it is pasted, and says why when it can't be", () => {
    const mark = start();
    for (const one of shared.pasted) {
      const meant = one[mark], unit = one.unit ?? "ETH";
      for (const before of ["", "7", "98765432.1"]) {
        const { text, unread } = typeAmount(one.text, before, 18, unit), isRead = meant !== "either" && meant !== "none";
        expect([one.text, before, text]).toEqual([one.text, before, isRead ? meant : before]);
        // One letter beside what stood there is a slip of the finger and not a paste.
        if (one.text.trim().length > 2) expect([one.text, before, unread?.kind ?? "read"]).toEqual([one.text, before, isRead ? "read" : meant]);
      }
    }
  });

  it("is what was typed, key by key", () => {
    start();
    for (const { text, means } of shared.typed) expect([text, [...text].reduce((kept, key) => cleanAmount(fieldShown(kept) + key, kept, 18, "ETH"), "")]).toEqual([text, means]);
  });

  it("is worth exactly the digits on the screen, on the way in and with every digit taken back", () => {
    start();
    for (let i = 0; i < 300; i += 1) {
      const scale = i % 19, units = BigInt(Math.floor(Math.random() * 1e15)) * BigInt(1 + Math.floor(Math.random() * 1e4)), exact = exactText(amount(units, scale));
      let kept = "";
      for (const key of fieldShown(exact)) kept = cleanAmount(fieldShown(kept) + key, kept, 18, "ETH");
      expect(kept).toBe(exact);
      expect(readAmount(kept).units * 10n ** BigInt(scale)).toBe(units * 10n ** BigInt(readAmount(kept).scale));
      while (kept.length > 1) {
        const shorter = fieldShown(kept).slice(0, -1), next = cleanAmount(shorter, kept, 18, "ETH");
        expect(fieldShown(next)).toBe(shorter);
        kept = next;
      }
    }
  });

  it("goes through the field unchanged when a share of the balance fills it", () => {
    start();
    for (const [units, scale] of [[125n, 2], [1234n, 3], [12345n, 1], [1234n, 8], [999999n, 3], [1n, 8]] as const) {
      const filled = fieldText(amount(units, scale));
      expect(cleanAmount(fieldShown(filled), "", 18, "ETH")).toBe(filled);
    }
  });
});

describe("a lone mark before three digits", () => {
  afterEach(() => (setLang("en"), vi.unstubAllGlobals()));
  const either: Unread = { kind: "either", small: "1.234", big: "1234" };

  it("is asked about where English runs on a phone that writes 1,5", () => {
    vi.stubGlobal("navigator", { language: "de-DE" });
    expect(typeAmount("1,234", "", 18, "ETH")).toEqual({ text: "", unread: either });
    expect(typeAmount("1,234.5", "", 18, "ETH").text).toBe("1234.5");
    vi.stubGlobal("navigator", { language: "en-US" });
    expect(typeAmount("1,234", "", 18, "ETH")).toEqual({ text: "1234", unread: null });
  });

  it("is never read as the bigger number where it could be the smaller one", () => {
    for (const locale of locales) for (const language of ["en-US", "de-DE"]) for (const text of ["1,234", "1.234", "12,500", "12.500"]) {
      setLang(locale);
      vi.stubGlobal("navigator", { language });
      const isPoint = (tag: string) => !new Intl.NumberFormat(tag).format(1.5).includes(","), read = typeAmount(text, "", 18, "ETH").text;
      // Only a comma, and only where the app and the phone both write 1.5.
      const mayBeThousands = text.includes(",") && isPoint(intl()) && isPoint(language);
      expect([locale, language, text, /^\d+$/.test(read)]).toEqual([locale, language, text, mayBeThousands]);
    }
  });
});
