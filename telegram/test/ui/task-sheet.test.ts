import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/** A way to earn opens a sheet with what counts for it. The row itself never leads to a swap, a send or a page. */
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

async function toPoints(width = 390, height = 844): Promise<void> {
  page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
  page.on("pageerror", (error) => trouble.push(error.message));
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}?sample=full&open&fast`);
  await at("tab-points").tap();
  await at("check-send").waitFor();
}
const at = (id: string) => page.getByTestId(id);
const calls = async (start: string) => (await page.evaluate(() => (window as unknown as { ryme: { calls: string[] } }).ryme.calls)).filter((call) => call.startsWith(start));
const sheet = () => at("task-sheet");
const isUp = async () => (await page.locator(".task-sheet").count()) > 0;
const lines = () => page.locator(".task-rules li").allInnerTexts();
const buttons = () => page.locator(".task-sheet .sheet-foot button").evaluateAll((all) => all.map((one) => `${one.textContent} ${one.className}`));
const swipe = async (from: number, to: number) => {
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: from }] });
  for (let step = 1; step <= 6; step += 1) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 195, y: from + ((to - from) * step) / 6 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
};

describe("a way to earn", () => {
  test("opens its sheet: icon, name, points, the count and its bar, what counts, Check, then the way to do it", async () => {
    await toPoints();
    await at("task-send").tap();
    await sheet().waitFor();
    expect(await page.locator(".sheet-title").innerText()).toBe("Send $10 to another network\n+0.5 points");
    expect(await at("task-sheet-progress").innerText()).toBe("Any coin but GRAM");
    expect(await page.locator(".task-bar").count()).toBe(1);
    expect(await lines()).toEqual(["$10 or more in all, to addresses on other networks.", "Done once is done for good."]);
    expect(await buttons()).toEqual(["Check button yellow", "Send button plain"]);
    // Nothing else happened: no send page, no swap.
    expect([await at("points").isVisible(), await at("address").count()]).toEqual([true, 0]);
  });

  test("checks in the sheet, with the answer there, and the row's own Check still works without a sheet", async () => {
    await toPoints();
    await at("task-coins").tap();
    await at("task-sheet-check").tap();
    await expect.poll(() => calls("points:check")).toHaveLength(1);
    await expect.poll(() => at("task-sheet-progress").innerText()).toBe("2 of 3");
    expect(await lines()).toEqual(["Each swap $5 or more, into a coin you haven't swapped into before.", "A swap counts when it paid Ryme's fee.", "Done once is done for good."]);
    await page.touchscreen.tap(195, 160);
    await expect.poll(isUp).toBe(false);

    await at("check-send").tap();
    await expect.poll(() => at("task-send").innerText()).toContain("Done");
    expect([await isUp(), await calls("points:check")]).toEqual([false, ["points:check", "points:check"]]);
    // Done, the sheet says so, full, with nothing to tap.
    await at("task-send").tap();
    await expect.poll(() => at("task-sheet-progress").innerText()).toBe("Done");
    expect([await buttons(), await page.locator(".task-mark[data-done]").count()]).toEqual([[], 1]);
  });

  test("leads to the swap only from the sheet's button, after the sheet went", async () => {
    await toPoints();
    await at("task-coins").tap();
    await at("task-sheet-go").tap();
    await expect.poll(isUp).toBe(false);
    await at("amount").waitFor();
  });

  test("behind the fold opens the same sheet, and every dollar has one with Swap in yellow and no Check", async () => {
    await toPoints();
    await at("more-tasks").tap();
    await at("task-hold").tap();
    expect(await lines()).toEqual(["At least $25 in your wallet, every day for 30 days.", "Done once is done for good."]);
    expect(await buttons()).toEqual(["Check button yellow", "Receive button plain"]);
    await page.touchscreen.tap(195, 160);
    await expect.poll(isUp).toBe(false);
    await at("every-dollar").tap();
    expect([await at("task-sheet-progress").innerText(), await lines(), await buttons(), await page.locator(".task-bar").count()]).toEqual([
      "$227.68 so far", ["0.1 point for every dollar you swap, every time.", "A swap counts when it paid Ryme's fee."], ["Swap button yellow"], 0,
    ]);
  });

  test("goes when it is pulled down far enough, and springs back when not", async () => {
    await toPoints();
    await at("task-claims").tap();
    await sheet().waitFor();
    await page.waitForTimeout(800);
    const top = (await page.locator(".sheet").boundingBox())!.y;
    await swipe(top + 60, top + 100);
    await page.waitForTimeout(800);
    expect([await isUp(), Math.round((await page.locator(".sheet").boundingBox())!.y)]).toEqual([true, Math.round(top)]);
    expect(await buttons()).toEqual(["Check button yellow", "Claim button plain"]);
    await swipe(top + 60, top + 320);
    await expect.poll(isUp).toBe(false);
  });

  test("fits a small phone, with its buttons on the screen", async () => {
    await toPoints(375, 667);
    await at("task-send").tap();
    await page.waitForTimeout(800);
    const box = (await page.locator(".sheet").boundingBox())!, go = (await at("task-sheet-go").boundingBox())!;
    expect([box.y > 0, box.y + box.height <= 667, go.y + go.height <= 667]).toEqual([true, true, true]);
  });
});
