import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { placeOf } from "../../src/ui/guide/spot";
import { serveSample } from "./serve";

/** The guide through the app, and the language on the first page. */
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

const phone = { width: 390, height: 844 };
async function open(query: string, { size = phone, isDue = false, locale = "en" } = {}): Promise<void> {
  page = await browser.newPage({ viewport: size });
  page.on("pageerror", (error) => trouble.push(error.message));
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.setDefaultTimeout(15_000);
  // Only the first time: what the app writes has to survive a reload.
  await page.addInitScript(([isOwed, picked]) => {
    if (sessionStorage.getItem("seen")) return;
    sessionStorage.setItem("seen", "1");
    if (isOwed) localStorage.setItem("ryme-guide", "1");
    localStorage.setItem("ryme-language", picked);
  }, [isDue, locale] as const);
  await page.goto(`${url}?${query}`);
}
const at = (id: string) => page.getByTestId(id);
const stop = () => at("guide").getAttribute("data-stop");
const owed = () => page.evaluate(() => localStorage.getItem("ryme-guide"));
const isFree = () => page.evaluate(() => !document.getElementById("frame")!.inert);
/** Once nothing moves: whether all of the part is inside the ring, how far off it the ring stands, and whether the card keeps out of the way and shows all its words. */
async function look() {
  const read = () => page.evaluate(() => {
    const ring = document.querySelector<SVGPathElement>(".guide-ring")!.getBoundingClientRect(), card = document.querySelector(".guide-card")!.getBoundingClientRect(), words = document.querySelector(".guide-words")!;
    return { ring: [ring.left, ring.top, ring.right, ring.bottom].map(Math.round), card: [card.top, card.bottom].map(Math.round), hidden: words.scrollHeight - words.clientHeight };
  });
  let last = "", now = await read();
  while (JSON.stringify(now) !== last) {
    last = JSON.stringify(now);
    await page.waitForTimeout(150);
    now = await read();
  }
  return now;
}
async function ringIsAround(part: string): Promise<void> {
  const { ring, card, hidden } = await look(), box = (await page.locator(`[data-guide="${part}"]`).boundingBox())!;
  const middle = [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)], found = [(ring[0]! + ring[2]!) / 2, (ring[1]! + ring[3]!) / 2];
  expect(Math.abs(found[0]! - middle[0]!) + Math.abs(found[1]! - middle[1]!), `${part}: ${found} for ${middle}`).toBeLessThanOrEqual(3);
  expect(ring[1], part).toBeLessThan(box.y);
  expect(ring[3], part).toBeGreaterThan(box.y + box.height);
  expect(card[0]! >= ring[3]! || card[1]! <= ring[1]!, `${part}: the card ${card} lies over the ring ${ring}`).toBe(true);
  expect(hidden, `${part}: words out of sight`).toBeLessThanOrEqual(1);
}
async function makeWallet(): Promise<void> {
  await at("create").click();
  await at("next").click();
  await at("new-password").fill("gentle ripple canvas");
  await at("new-password-again").fill("gentle ripple canvas");
  await at("next").click();
  await at("agree").check({ force: true });
  await at("make").click();
}
const parts = [["receive", "receive"], ["send", "send"], ["swap", "swap"], ["swapping", "get"], ["pages", "pages"], ["phrase", "settings"]] as const;

describe("somebody who was quicker than the guide", () => {
  test.each(["tab-points", "coin-ETH"])("and went on by %s is left alone, and gets it the next time", async (way) => {
    const late = { isHeld: true };
    const context = await browser.newContext({ viewport: phone });
    await context.route("**/guide/Guide.tsx*", async (route) => {
      while (late.isHeld) await new Promise((done) => setTimeout(done, 50));
      await route.continue();
    });
    page = await context.newPage();
    page.on("pageerror", (error) => trouble.push(error.message));
    await page.addInitScript(() => localStorage.setItem("ryme-guide", "1"));
    await page.goto(`${url}?sample=full&open&fast`);
    await at("total").waitFor();
    await at(way).click();
    late.isHeld = false;
    await page.waitForTimeout(1_500);
    expect([await at("guide").count(), await isFree(), await owed()]).toEqual([0, true, "1"]);
    await page.reload();
    await at("guide").waitFor();
    expect(await stop()).toBe("receive");
    await context.close();
  });
});

describe("the guide", () => {
  test("comes with a new wallet, goes around the app and ends on the backup", async () => {
    await open("sample=new&fast");
    await makeWallet();
    await at("guide-card").waitFor();
    expect([await owed(), await isFree()]).toEqual(["1", false]);
    for (const [id, part] of parts) {
      await expect.poll(stop).toBe(id);
      await ringIsAround(part);
      // It opens what has to be open, and nothing else is.
      expect([await at("coin-swap").count(), await page.locator(".get").count()], id).toEqual([id === "swap" ? 1 : 0, id === "swapping" ? 1 : 0]);
      if (id !== "phrase") await at("guide-next").click();
    }
    expect(await at("guide-card").innerText()).toContain("Your seed phrase is 12 words that open this wallet on any phone.");
    await at("guide-back-up").click();
    await at("show-words").waitFor();
    expect([await at("guide").count(), await owed(), await isFree()]).toEqual([0, null, true]);
    await at("tg-back").click();
    await at("settings-backup").waitFor();
  });

  test("is over with Skip, at any stop, and Home is Home again", async () => {
    for (const nexts of [0, 2, 3]) {
      await open("sample=empty&open&fast", { isDue: true });
      for (let i = 0; i < nexts; i++) await at("guide-next").click();
      await at("guide-skip").click();
      await expect.poll(() => at("guide").count()).toBe(0);
      expect([await owed(), await isFree()]).toEqual([null, true]);
      await at("receive").click();
      await at("pick-BTC").waitFor();
      await page.reload();
      await at("total").waitFor();
      await page.waitForTimeout(600);
      expect(await at("guide").count()).toBe(0);
      await page.close();
    }
  });

  test("comes again when it was cut short, and never to a wallet that was here before it", async () => {
    await open("sample=empty&open&fast", { isDue: true });
    await at("guide-next").click();
    await page.reload();
    await expect.poll(stop).toBe("receive");
    await page.close();
    await open("sample=full&open&fast");
    await at("total").waitFor();
    await page.waitForTimeout(600);
    expect(await at("guide").count()).toBe(0);
  });

  test("starts again from Settings, from a Home that was scrolled down, with the biggest coin", async () => {
    await open("sample=full&open&fast", { size: { width: 375, height: 667 } });
    await at("total").waitFor();
    await page.locator(".stage > .scroller").evaluate((view) => view.scrollTo(0, 400));
    const biggest = await page.locator(".coin").first().getAttribute("data-coin");
    await at("settings").click();
    await at("settings-guide").click();
    for (const [id, part] of parts) {
      await expect.poll(stop).toBe(id);
      await ringIsAround(part);
      if (id === "swap") expect(await page.locator(".coin[data-open]").getAttribute("data-coin")).toBe(biggest);
      if (id !== "phrase") await at("guide-next").click();
    }
    // This one is on paper already.
    expect(await at("guide-back-up").count()).toBe(0);
    await at("guide-done").click();
    await expect.poll(isFree).toBe(true);
  });

  test("goes back a stop with Telegram's own button, also from a page it opened, and leaves from the first", async () => {
    await open("sample=empty&open&fast", { isDue: true });
    for (let i = 0; i < 3; i++) await at("guide-next").click();
    for (const id of ["swapping", "swap", "send", "receive"]) {
      await expect.poll(stop).toBe(id);
      await at("tg-back").click();
    }
    await expect.poll(() => at("guide").count()).toBe(0);
    expect(await at("tg-back").innerText()).toBe("Close");
  });

  test("goes on with a tap on the dark or the arrows, but the last stop waits for a button", async () => {
    await open("sample=empty&open&fast", { isDue: true });
    await at("guide-card").waitFor();
    await page.mouse.click(60, 100);
    await expect.poll(stop).toBe("send");
    for (const id of ["swap", "swapping", "pages", "phrase"]) {
      await page.keyboard.press(id === "pages" ? "Enter" : "ArrowRight");
      await expect.poll(stop).toBe(id);
    }
    await page.mouse.click(60, 100);
    await page.keyboard.press("ArrowRight");
    expect(await stop()).toBe("phrase");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(stop).toBe("pages");
  });

  test("on a Mac never offers to show the seed phrase, and says where it is", async () => {
    await open("sample=empty&open&fast&platform=macos", { size: { width: 400, height: 640 }, isDue: true });
    for (let i = 0; i < 5; i++) await at("guide-next").click();
    await expect.poll(stop).toBe("phrase");
    expect(await at("guide-card").innerText()).toContain("Ryme never shows it on a Mac.");
    expect([await at("guide-back-up").count(), await at("guide-skip").count()]).toEqual([0, 0]);
    await at("guide-done").click();
    await expect.poll(() => at("guide").count()).toBe(0);
  });

  test("keeps the ring in sight and every word on the card, in long languages on the smallest screens", async () => {
    for (const [size, more] of [[{ width: 375, height: 667 }, ""], [{ width: 400, height: 640 }, "&platform=macos"]] as const) {
      for (const locale of ["de", "ru"]) {
        await open(`sample=empty&open&fast${more}`, { size, isDue: true, locale });
        for (const [id, part] of parts) {
          await expect.poll(stop).toBe(id);
          await ringIsAround(part);
          if (id !== "phrase") await at("guide-next").click();
        }
        await page.close();
      }
    }
  }, 90_000);

  test("without room beside the ring the card takes the larger side", () => {
    const view = { top: 60, bottom: 560, end: 632 }, box = (top: number, bottom: number) => ({ left: 0, right: 100, top, bottom, radius: 20 });
    expect(placeOf(null, 200, view)).toEqual({ top: 360, bottom: 560 });
    expect(placeOf(box(100, 172), 200, view)).toEqual({ top: 360, bottom: 560 });
    expect(placeOf(box(300, 372), 240, view)).toEqual({ top: 392, bottom: 632 });
    expect(placeOf(box(450, 520), 240, view)).toEqual({ top: 198, bottom: 438 });
    expect(placeOf(box(570, 632), 240, view)).toEqual({ top: 318, bottom: 558 });
    expect(placeOf(box(300, 500), 400, view)).toEqual({ top: 60, bottom: 288 });
    expect(placeOf(box(100, 300), 400, view)).toEqual({ top: 312, bottom: 632 });
  });
});

describe("the language on the first page", () => {
  test("is a tap away before there is a wallet, and stays", async () => {
    await open("sample=new&fast");
    expect(await at("language").innerText()).toContain("English");
    await at("language").click();
    await at("language-pl").waitFor();
    expect(await page.locator("[data-testid^=language-]").count()).toBe(17);
    await at("language-en").click();
    await expect.poll(() => at("sheet").count()).toBe(0);
    await at("language").click();
    await at("language-de").click();
    await expect.poll(() => at("create").innerText()).toBe("Wallet erstellen");
    expect([await at("sheet").count(), await at("language").innerText()]).toEqual([0, expect.stringContaining("Deutsch")]);
    await page.reload();
    await expect.poll(() => at("create").innerText()).toBe("Wallet erstellen");
  });
});
