// Pictures of the main screens in other languages, and a check on each for words that do not fit.
// Run: node tools/i18n-shots.mjs [locale ...] [390x844 ...] [folder]. Default: ru de zh-Hans ja, at 390x844 and 375x667.
// Prints one line per problem: screen, size, language, where, the text. Starts its own dev server in sample mode and closes it.
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = new URL("..", import.meta.url).pathname;
const known = ["en", "ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"];

/** [name, query, steps]. Each screen opens on a page of its own, so one that breaks leaves the rest standing. */
export const screens = [
  ["home", "sample=full&open&fast", async () => {}],
  ["swap", "sample=full&open&fast", async (at, page) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("0.5");
    await page.waitForFunction(() => !document.querySelector("[data-testid=approve]")?.hasAttribute("disabled"));
  }],
  ["send-review", "sample=full&open&fast", async (at) => {
    await at("coin-USDC").click();
    await at("coin-send").click();
    await at("address").fill("0x52908400098527886E0F7030069857D2E4169EE7");
    await at("network-base").click();
    await at("amount").fill("250");
    await at("review").click();
    await at("review-page").waitFor();
  }],
  ["receive", "sample=full&open&fast", async (at) => {
    await at("receive").click();
    await at("pick-USDC").click();
    await at("network-base").click();
  }],
  ["points-task", "sample=full&open&fast", async (at) => {
    await at("tab-points").click();
    await at("task-send").click();
    await at("task-sheet").waitFor();
  }],
  ["settings", "sample=full&open&fast", async (at) => {
    await at("settings").click();
    await at("settings-language").waitFor();
  }],
  ["agent-yes", "sample=full&open&fast&ask-first", async (at) => {
    await at("tab-agent").click();
    await at("agent-consent").waitFor();
  }],
  ["paused", "sample=paused&open&fast", async (at, page) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("get-coin").click();
    await at("search").fill("TON");
    await page.waitForTimeout(400);
  }],
  ["paused-swap", "sample=paused&open&fast", async (at) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("get-coin").click();
    await at("search").fill("TON");
    await at("pick-GRAM").click();
    await at("get-note").waitFor();
    await at("amount").fill("0.5");
  }],
  ["paused-receive", "sample=paused&open&fast", async (at) => {
    await at("receive").click();
    await at("pick-USDT").click();
    await at("network-ton").click();
  }],
  ["silent", "sample=silent&open&fast", async (at) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("0.5");
    await at("get-note").waitFor();
  }],
  ["unclear", "sample=full&open&fast", async (at) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("0.001.234");
  }],
  ["approved", "sample=checking&open&fast", async (at, page) => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("0.5");
    await page.waitForFunction(() => !document.querySelector("[data-testid=approve]")?.hasAttribute("disabled"));
    await at("approve").click();
    await at("outcome").waitFor();
  }],
];

/** Runs in the page. Words cut off, things past the edge of the screen, and text boxes that sit on top of a sibling. */
export function overflow() {
  const found = [], seen = new Set();
  const visible = (e) => {
    const r = e.getBoundingClientRect(), style = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.opacity !== "0";
  };
  const skipped = (e) => e.closest("[aria-hidden=true],[inert],[data-pulls],[data-sideways],number-flow-react,.spoken");
  const ownText = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
  const where = (e) => {
    const id = e.closest("[data-testid]")?.getAttribute("data-testid");
    const cls = typeof e.className === "string" && e.className ? `.${e.className.trim().split(/\s+/).join(".")}` : "";
    return `${id ? `[${id}] ` : ""}${e.tagName.toLowerCase()}${cls}`;
  };
  const say = (what, e) => {
    const line = `${what} ${where(e)} "${(e.innerText || e.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 60)}"`;
    if (!seen.has(line)) seen.add(line), found.push(line);
  };
  /** Inside something that scrolls sideways on purpose. */
  const scrolls = (e) => {
    for (let up = e.parentElement; up; up = up.parentElement) if (/(auto|scroll)/.test(getComputedStyle(up).overflowX)) return true;
    return false;
  };
  const texts = [...document.body.querySelectorAll("*")].filter((e) => (ownText(e) || e.matches("input,textarea")) && visible(e) && !skipped(e));
  for (const e of texts) {
    const style = getComputedStyle(e);
    const hides = /(hidden|clip)/.test(style.overflowX) || style.textOverflow === "ellipsis";
    if ((hides || style.whiteSpace === "nowrap" || style.whiteSpace === "pre") && e.scrollWidth > e.clientWidth + 1 && style.display !== "inline") say("cut", e);
    else if (/(hidden|clip)/.test(style.overflowY) && e.scrollHeight > e.clientHeight + 1 && !e.matches("input,textarea")) say("cut below", e);
    const r = e.getBoundingClientRect();
    if ((r.right > innerWidth + 1 || r.left < -1) && !scrolls(e)) say("past the edge", e);
  }
  if (document.documentElement.scrollWidth > innerWidth) found.push(`the page scrolls sideways: ${document.documentElement.scrollWidth}px`);
  const boxes = texts.filter((e) => getComputedStyle(e).display !== "inline" && getComputedStyle(e).position !== "absolute");
  for (const e of boxes) {
    const a = e.getBoundingClientRect();
    for (const other of e.parentElement ? [...e.parentElement.children] : []) {
      if (other === e || !boxes.includes(other) || boxes.indexOf(other) < boxes.indexOf(e)) continue;
      const b = other.getBoundingClientRect();
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (x > 2 && y > 2) say(`overlaps ${where(other)} "${ownText(other).slice(0, 30)}":`, e);
    }
  }
  return found;
}

/** The dev server in sample mode. It watches no files: translators writing a file mid-run would reload every open page. */
export async function startApp(port = 5212) {
  process.env.VITE_SAMPLE = "1";
  const server = await createServer({ root, server: { port, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] };
}

/** A page in a language, the way a phone that picked it in Settings opens Ryme. */
export async function openIn(browser, url, locale, query, width = 390, height = 844) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: "reduce" });
  await page.addInitScript((picked) => localStorage.setItem("ryme-language", picked), locale);
  page.setDefaultTimeout(10_000);
  await page.goto(`${url}?${query}`);
  await page.getByTestId(query.includes("ask-first") ? "tab-agent" : "total").waitFor({ timeout: 30_000 });
  return page;
}

if (process.argv[1]?.endsWith("i18n-shots.mjs")) {
  const args = process.argv.slice(2);
  const asked = args.filter((one) => known.includes(one));
  const sizes = args.filter((one) => /^\d+x\d+$/.test(one)).map((one) => one.split("x").map(Number));
  const folder = args.find((one) => !known.includes(one) && !/^\d+x\d+$/.test(one)) ?? join(tmpdir(), "ryme-shots");
  const languages = asked.length ? asked : ["ru", "de", "zh-Hans", "ja"];
  mkdirSync(folder, { recursive: true });
  for (const locale of languages)
    if (locale !== "en" && !existsSync(join(root, "src/ui/i18n/locales", `${locale}.json`))) console.log(`${locale}: no src/ui/i18n/locales/${locale}.json yet, so its pictures are in English`);
  const { server, url } = await startApp();
  const browser = await chromium.launch();
  let problems = 0, pictures = 0;
  try {
    for (const locale of languages)
      for (const [width, height] of sizes.length ? sizes : [[390, 844], [375, 667]])
        for (const [name, query, steps] of screens) {
          const line = (what) => (problems++, console.log(`${name} ${width}x${height} ${locale} ${what}`));
          const page = await openIn(browser, url, locale, query, width, height).catch((error) => (line(`did not open: ${error.message.split("\n")[0]}`), null));
          if (!page) continue;
          page.on("pageerror", (error) => line(`page error: ${error.message.slice(0, 120)}`));
          try {
            await steps((id) => page.getByTestId(id).first(), page);
            await page.waitForTimeout(700);
            for (const flaw of await page.evaluate(overflow)) line(flaw);
          } catch (error) {
            line(`did not get there: ${error.message.split("\n")[0]}`);
          }
          await page.screenshot({ path: join(folder, `${locale}-${width}x${height}-${name}.png`) });
          pictures++;
          await page.close();
        }
  } finally {
    await browser.close();
    await server.close();
  }
  console.log(`${pictures} pictures in ${folder}, ${problems} problems`);
}
