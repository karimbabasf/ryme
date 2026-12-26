import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import { tn } from "../src/ui/i18n";
import { chosen, closest, setLang } from "../src/ui/i18n/locale";
import { setTable, t, tp } from "../src/ui/i18n/t";
import { amountIn, digitsIn, fieldShown, typeAmount } from "../src/ui/format";
import { check, checkOne } from "../tools/i18n-check.mjs";
import { app, bot, read } from "../tools/i18n.mjs";

/** The words in 17 languages: the lists translators work from, the files they write, picking the language, and numbers kept exact. */
const root = new URL("..", import.meta.url).pathname;
const json = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8")) as unknown;

describe("the English lists", () => {
  test("are what the code says, and every call in the code can be read", () => {
    const [ui, server] = [app(), bot()];
    expect(ui.problems).toEqual([]);
    expect(server.problems).toEqual([]);
    // A failure here: run `npm run i18n` and commit the lists.
    expect(ui.words).toEqual(json("src/ui/i18n/en.json"));
    expect(server.words).toEqual(json("server/i18n/en.json"));
  });
});

describe("every language", () => {
  test("has every key, its placeholders and tags, and every plural form it needs", () => {
    const { errors } = check();
    const byLanguage = new Map<string, number>();
    for (const one of errors) {
      const locale = /^(?:bot )?([\w-]+)[ :]/.exec(one)?.[1] ?? "?";
      byLanguage.set(locale, (byLanguage.get(locale) ?? 0) + 1);
    }
    const summary = [
      `${errors.length} problems: ${[...byLanguage].map(([locale, count]) => `${locale} ${count}`).join(", ")}`,
      ...errors.slice(0, 25),
      ...(errors.length > 25 ? [`... and ${errors.length - 25} more: node tools/i18n-check.mjs <locale> lists them`] : []),
    ].join("\n");
    expect(errors, `\n${summary}\n`).toEqual([]);
  });
});

describe("what must not get through", () => {
  const english = { "Swap any coin": "Swap any coin" };
  test.each(["\u00C3\u0089changez toute crypto", "Comment \u00C3\u00A7a marche", "\u00D0\u009E\u00D0\u00B1\u00D0\u00BC\u00D0\u00B5\u00D0\u00BD", "Tausch\uFFFD", "Swap\u0007 now", "l\u00E2\u20AC\u2122\u00E9change"])("%j is broken", (text) =>
    expect(checkOne("fr", english, { "Swap any coin": text }).errors.join()).toContain("broken letters"));
  test.each(["\u00C9changez toute crypto", "N\u00C3O", "D\u00E9j\u00E0\u00A0!", "caf\u00E9\u00BB"])("%j is not", (text) => expect(checkOne("fr", english, { "Swap any coin": text }).errors).toEqual([]));

  test("plural forms written over many lines are read, and a call that is not is named", () => {
    const folder = mkdtempSync(join(tmpdir(), "ryme-i18n-")), file = join(folder, "one.ts");
    const list = (code: string) => (writeFileSync(file, code), read([relative(root, file)]));
    expect(list('tp(count, {\n  one: "{count} payment",\n  other: "{count} payments",\n})')).toMatchObject({ words: { "{count} payments": { one: "{count} payment", other: "{count} payments" } }, problems: [] });
    expect(list('tp(count, { one: "{count} payment", other: name })').problems).toHaveLength(1);
    rmSync(folder, { recursive: true });
  });
});

describe("the language a phone gets", () => {
  test.each([
    ["pt-br", "pt-BR"], ["pt", "pt-BR"], ["zh-hant", "zh-Hant"], ["zh-TW", "zh-Hant"], ["zh-HK", "zh-Hant"], ["zh_Hant_TW", "zh-Hant"],
    ["zh", "zh-Hans"], ["zh-hans", "zh-Hans"], ["zh-CN", "zh-Hans"], ["de-AT", "de"], ["in", "id"], ["en-GB", "en"], ["xx", null], ["", null], [null, null],
  ])("%s is %s", (asked, locale) => expect(closest(asked)).toBe(locale));

  test("Telegram's language wins over the phone's, the phone's over English", () => {
    expect(chosen("de", ["ja-JP", "en-US"])).toBe("de");
    expect(chosen(undefined, ["xx", "ja-JP", "fr"])).toBe("ja");
    expect(chosen("xx", ["ko-KR"])).toBe("ko");
    expect(chosen("xx", ["yy"])).toBe("en");
    expect(chosen(undefined, [])).toBe("en");
  });
});

describe("numbers stay exact", () => {
  const long = "123456789012345678.123456789012345678";
  const [whole, part] = long.split(".") as [string, string];

  test.each(["en-US", "de", "fr", "ru", "hi", "pl", "ja"])("every digit in %s, with its grouping and decimal mark", (tag) => {
    const point = new Intl.NumberFormat(tag).formatToParts(1.5).find((one) => one.type === "decimal")!.value;
    expect(digitsIn(tag, long)).toBe(`${new Intl.NumberFormat(tag).format(BigInt(whole))}${point}${part}`);
    expect(digitsIn(tag, long).replace(/\D/g, "")).toBe(long.replace(".", ""));
  });

  test("the way each language writes it", () => {
    expect(digitsIn("de", long)).toBe("123.456.789.012.345.678,123456789012345678");
    expect(digitsIn("en-US", long)).toBe("123,456,789,012,345,678.123456789012345678");
    expect(digitsIn("hi", "12345678.5")).toBe("1,23,45,678.5");
    expect(digitsIn("pl", "1000")).toBe("1000");
    expect(digitsIn("es", "1000")).toBe("1000");
    expect(digitsIn("pl", "10000")).toBe(new Intl.NumberFormat("pl").format(10000));
    expect(digitsIn("de", "1000")).toBe("1.000");
  });

  test("negatives, small and whole numbers", () => {
    expect(digitsIn("en-US", "-1234.5")).toBe("-1,234.5");
    expect(digitsIn("de", "-1234.5")).toBe("-1.234,5");
    expect(digitsIn("en-US", "0.5")).toBe("0.5");
    expect(digitsIn("fr", "0.5")).toBe("0,5");
    expect(digitsIn("en-US", "1000")).toBe("1,000");
    expect(digitsIn("ru", "1000")).toBe(new Intl.NumberFormat("ru").format(1000));
    expect(digitsIn("en-US", "0.000000000000000001")).toBe("0.000000000000000001");
  });

  test("a dollar coin has two decimals, other coins only the ones they have", () => {
    expect(amountIn("en-US", { symbol: "USDC" }, { units: 5n, scale: 0 })).toBe("5.00 USDC");
    expect(amountIn("de", { symbol: "USDT" }, { units: 12345n, scale: 1 })).toBe("1.234,50 USDT");
    expect(amountIn("en-US", { symbol: "ETH" }, { units: 5n, scale: 1 })).toBe("0.5 ETH");
  });
});

describe("an amount field in a language with a decimal comma", () => {
  afterEach(() => setLang("en"));
  /** One edit of the field as the person sees it, then what the model keeps. */
  const edit = (kept: string, raw: string) => typeAmount(raw, kept, 18, "ETH").text;

  test("shows the comma and keeps the dot", () => {
    setLang("de");
    expect(fieldShown("1234.5")).toBe("1234,5");
    expect(edit("0.5", "0,55")).toBe("0.55");
    expect(edit("", ",")).toBe("0.");
  });

  test("taking a digit out never turns the mark into grouping", () => {
    setLang("de");
    // "1,2345" less its last digit is 1.234, never a thousand two hundred.
    expect(edit("1.2345", "1,234")).toBe("1.234");
    expect(edit("1.25", "1,5")).toBe("1.5");
  });

  test("a paste is read as the number it is", () => {
    setLang("de");
    expect(edit("", "1.234,56")).toBe("1234.56");
    expect(edit("", "1,234.56")).toBe("1234.56");
  });

  // What the app itself writes for a little more than one was read back as a thousand and more, and a swap has no page that asks again.
  test.each([["1,234", "1.234"], [" 1,234 ", "1.234"], ["12,345", "12.345"], ["1,234 ETH", "1.234"], ["0,500", "0.500"], ["1.234.567", "1234567"], ["1 234,5", "1234.5"]])("a pasted %s is %s", (raw, meant) => {
    setLang("de");
    expect(edit("", raw)).toBe(meant);
    expect(edit("987654321", raw)).toBe(meant);
  });

  test.each(["1.234", "1.234 ETH", "12.345"])("a pasted %s could be either, so it changes nothing", (raw) => {
    setLang("de");
    expect(edit("", raw)).toBe("");
    expect(edit("7", raw)).toBe("7");
  });

  test("a number typed key by key goes through every length", () => {
    setLang("de");
    expect([..."1234,5678"].reduce((kept, key) => edit(kept, fieldShown(kept) + key), "")).toBe("1234.5678");
    expect([..."1.2345"].reduce((kept, key) => edit(kept, fieldShown(kept) + key), "")).toBe("1.2345");
  });

  test("English is as before", () => {
    expect([edit("", "1,234"), edit("", "1.234")]).toEqual(["1234", "1.234"]);
    expect(fieldShown("0.5")).toBe("0.5");
    expect(edit("0.5", "0.55")).toBe("0.55");
  });
});

describe("t, tp and tn", () => {
  afterEach(() => {
    setTable({});
    setLang("en");
  });

  test("placeholders are filled, and a placeholder without a value stays", () => {
    expect(t("Sent {amount} to {place}", { amount: "5 TON", place: "Bob" })).toBe("Sent 5 TON to Bob");
    expect(t("Sent {amount} to {place}", { amount: "5 TON" })).toBe("Sent 5 TON to {place}");
  });

  test("a sentence the language lacks is English", () => {
    setTable({ Send: "Отправить" });
    setLang("ru");
    expect([t("Send"), t("Receive")]).toEqual(["Отправить", "Receive"]);
  });

  test("the context before a bar is never shown", () => {
    expect(t("button|Done")).toBe("Done");
    setTable({ "button|Done": "Готово" });
    setLang("ru");
    expect([t("button|Done"), t("tab|Done")]).toEqual(["Готово", "Done"]);
    expect(tp(2, { one: "unit|{count} day", other: "unit|{count} days" })).toBe("2 days");
  });

  test("tp picks the language's form: one, few, many and other in Russian", () => {
    const forms = { one: "{count} day", other: "{count} days" };
    setTable({ "{count} days": { one: "{count} день", few: "{count} дня", many: "{count} дней", other: "{count} дня (дробь)" } });
    setLang("ru");
    expect([1, 3, 5, 21, 1.5].map((n) => tp(n, forms))).toEqual(["1 день", "3 дня", "5 дней", "21 день", "1,5 дня (дробь)"]);
    setTable({});
    setLang("en");
    expect([1, 5].map((n) => tp(n, forms))).toEqual(["1 day", "5 days"]);
  });

  test("tn puts elements into the sentence, in the language's order", () => {
    const amount = createElement("b", null, "5 TON");
    expect(renderToStaticMarkup(tn("Send {amount} now", { amount }))).toBe("Send <b>5 TON</b> now");
    setTable({ "Send {amount} now": "{amount} を今すぐ送る" });
    setLang("ja");
    expect(renderToStaticMarkup(tn("Send {amount} now", { amount }))).toBe("<b>5 TON</b> を今すぐ送る");
    expect(renderToStaticMarkup(tn("Send {amount} now", {}))).toBe("{amount} を今すぐ送る");
  });

  test("numbers in placeholders are written the local way", () => {
    setLang("de");
    expect(t("{n} left", { n: 1234.5 })).toBe("1.234,5 left");
    expect(tp(1234, { one: "{count} day", other: "{count} days" })).toBe("1.234 days");
    setLang("hi");
    expect(t("{n} left", { n: 1234567 })).toBe("12,34,567 left");
  });
});
