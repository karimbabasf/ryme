import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/** The sample wallet walked in Russian and in Chinese: every screen speaks the language's file, and no English sentence is left on it. */
const root = new URL("../..", import.meta.url).pathname;
type Table = Record<string, string | Record<string, string>>;
const file = (locale: string) => join(root, "src/ui/i18n/locales", `${locale}.json`);
const tableOf = (locale: string): Table | null => (existsSync(file(locale)) ? (JSON.parse(readFileSync(file(locale), "utf8")) as Table) : null);
const english = JSON.parse(readFileSync(join(root, "src/ui/i18n/en.json"), "utf8")) as Table;

let server: ViteDevServer;
let browser: Browser;
let page: Page;
let url: string;
const trouble: string[] = [];

beforeAll(async () => {
  server = await serveSample();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch();
  const first = await browser.newPage();
  await first.goto(`${url}?sample=full&open&fast`);
  await first.getByTestId("total").waitFor({ timeout: 30_000 });
  await first.close();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

afterEach(async () => {
  await page?.close();
  expect(trouble.splice(0)).toEqual([]);
});

const at = (id: string) => page.getByTestId(id).first();

/** Opens the sample as a phone that picked `locale` in Settings. */
async function open(locale: string, query = "sample=full&open&fast"): Promise<void> {
  await page?.close();
  page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  page.on("pageerror", (error) => trouble.push(error.message));
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.setDefaultTimeout(15_000);
  await page.addInitScript((picked) => localStorage.setItem("ryme-language", picked), locale);
  await page.goto(`${url}?${query}`);
  await at(query.includes("ask-first") ? "tab-agent" : "total").waitFor();
}

/** The words a person can see now: on the screen, not under a page that covers them, not hidden from them. */
const seen = () =>
  page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), found: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const e = node.parentElement, text = node.textContent?.trim();
      if (!text || !e || e.closest("[inert],[aria-hidden=true],script,style")) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden" || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      found.push(text);
    }
    return found.join("\n");
  });

/** Pieces of English of three words or more, between the {names}, that the language translated into something else. */
function leftovers(table: Table): string[] {
  const pieces = new Set<string>();
  for (const [key, value] of Object.entries(english)) {
    const theirs = JSON.stringify(table[key] ?? "");
    for (const text of typeof value === "string" ? [value] : Object.values(value))
      for (const piece of text.split(/\{\w+\}/).map((one) => one.trim()))
        if (piece.split(/\s+/).length >= 3 && !theirs.includes(piece)) pieces.add(piece);
  }
  return [...pieces];
}

/**
 * Checks one screen: each key's translation is on it, and no English sentence is. Problems are gathered, so one run lists them all.
 */
async function screen(name: string, table: Table, keys: string[], problems: string[]): Promise<void> {
  // A screen draws its words as its data comes: give them a few seconds to arrive.
  let text = await seen();
  for (let left = 20; left > 0 && !keys.every((key) => text.includes(String(table[key]))); left -= 1) {
    await page.waitForTimeout(250);
    text = await seen();
  }
  for (const key of keys) {
    const value = table[key];
    if (typeof value !== "string") problems.push(`${name}: the file has no sentence for ${JSON.stringify(key)}`);
    else if (!text.includes(value)) problems.push(`${name}: ${JSON.stringify(value)} (${key}) is not on the screen`);
  }
  for (const piece of leftovers(table)) if (text.includes(piece)) problems.push(`${name}: English left: ${JSON.stringify(piece)}`);
}

/** The walk. On the language page it picks `other`, if there is one, and the screen changes language where it stands. */
async function walk(locale: string, table: Table, other: { locale: string; table: Table | null } | null): Promise<string[]> {
  const problems: string[] = [];
  await open(locale);
  await screen("home", table, ["Your balance", "Your coins", "button|Receive", "tab|Wallet"], problems);

  await at("coin-ETH").click();
  await at("coin-swap").click();
  await at("amount").fill("0.5");
  await expect.poll(() => at("approve").isEnabled()).toBe(true);
  await screen("swap", table, ["You pay", "You get", "button|Swap"], problems);

  await open(locale);
  await at("coin-USDC").click();
  await at("coin-send").click();
  await at("address").fill("0x52908400098527886E0F7030069857D2E4169EE7");
  await at("network-base").click();
  await at("amount").fill("250");
  await at("review").click();
  await at("review-page").waitFor();
  await screen("send review", table, ["Review", "They get at least", "Arrives"], problems);

  await open(locale);
  await at("receive").click();
  await at("pick-USDC").click();
  await at("network-base").click();
  await screen("receive", table, ["Receive", "Coin", "Copy"], problems);

  await open(locale);
  await at("tab-points").click();
  await at("check-send").waitFor();
  await screen("points", table, ["From swaps and tasks", "Earn more"], problems);
  await at("task-send").click();
  await at("task-sheet").waitFor();
  await screen("points task sheet", table, ["Send $10 to another network", "button|Check"], problems);

  await open(locale);
  await at("settings").click();
  await at("settings-language").waitFor();
  await screen("settings", table, ["Settings", "Language", "Backup"], problems);
  await at("settings-language").click();
  await at(`language-${locale}`).waitFor();
  await screen("language page", table, ["Language"], problems);
  expect(await at(`language-${locale}`).getAttribute("aria-pressed")).toBe("true");
  if (other) {
    const title = (table: Table | null) => (table ? (table["Language"] as string) : "Language");
    await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));
    await at(`language-${other.locale}`).click();
    await expect.poll(() => seen().then((text) => text.includes(title(other.table)) && !text.includes(title(table)))).toBe(true);
    expect(await page.evaluate(() => [document.documentElement.lang, (window as unknown as { stayed?: boolean }).stayed])).toEqual([other.locale, true]);
    expect(await at(`language-${other.locale}`).getAttribute("aria-pressed")).toBe("true");
    if (other.table) await screen(`language page in ${other.locale}`, other.table, ["Language"], problems);
  }

  await open(locale, "sample=full&open&fast&ask-first");
  await at("tab-agent").click();
  await at("agent-consent").waitFor();
  await screen("agent's yes", table, ["Before you start", "Who answers", "Agree and start"], problems);
  return problems;
}

describe("the app in other languages", () => {
  const ru = tableOf("ru"), zh = tableOf("zh-Hans");

  // English is its own table: this keeps the walk, its test ids and its keys right while the translations are still being written.
  test("the walk itself, in English", async () => {
    const problems = await walk("en", english, null);
    expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
  }, 120_000);

  test.skipIf(!ru)("a walk in Russian, then the language page switches to Chinese (English while it has no file) without a reload", async () => {
    const problems = await walk("ru", ru!, zh ? { locale: "zh-Hans", table: zh } : { locale: "en", table: null });
    expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
  }, 120_000);

  test.skipIf(!zh)("a walk in Chinese, then the language page switches to English without a reload", async () => {
    const problems = await walk("zh-Hans", zh!, { locale: "en", table: null });
    expect(problems, `\n${problems.join("\n")}\n`).toEqual([]);
  }, 120_000);
});
