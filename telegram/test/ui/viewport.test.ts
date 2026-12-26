import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/**
 * The page and every scrim fill the screen, whatever the phone says about a keyboard. On an iPhone the keyboard only shrinks what is seen
 * of the page (`visualViewport`), and the phone's own Face ID and passcode screens can tell the web view of a keyboard that it never takes
 * back. Here the phone is played by a stand-in `visualViewport` that can shrink with or without telling.
 */
let server: ViteDevServer;
let browser: Browser;
let page: Page;
let url: string;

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

afterEach(() => page?.close());

const keyboard = 336;

async function open(query: string, size = { width: 390, height: 844 }): Promise<void> {
  page = await browser.newPage({ viewport: size, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(15_000);
  await page.addInitScript(() => {
    // As on an iPhone: a tap outside a field does not take the focus away by itself.
    addEventListener("mousedown", (event) => (event.target as Element).closest?.("input, textarea") || event.preventDefault(), true);
    const seen = new EventTarget() as EventTarget & Record<string, number>;
    let height = innerHeight;
    const sizes: Record<string, () => number> = { width: () => innerWidth, height: () => height, offsetTop: () => 0, offsetLeft: () => 0, pageTop: () => 0, pageLeft: () => 0, scale: () => 1 };
    for (const [name, get] of Object.entries(sizes)) Object.defineProperty(seen, name, { get });
    Object.defineProperty(window, "visualViewport", { value: seen, configurable: true });
    const phone = window as unknown as { shrink: (by: number, tells: boolean) => void };
    phone.shrink = (by, tells) => {
      height = innerHeight - by;
      if (tells) seen.dispatchEvent(new Event("resize"));
    };
  });
  await page.goto(`${url}?${query}`);
}
/** The lock, while it waits for the face: Face ID fails 0.9 seconds after it opens. */
async function unlock(size: { width: number; height: number }): Promise<void> {
  await open("sample=refused", size);
  await page.locator(".front").waitFor();
}
const shrink = (by: number, tells = true) => page.evaluate(([by, tells]) => (window as unknown as { shrink: (by: number, tells: boolean) => void }).shrink(by, tells), [by, tells] as const);
const settle = () => page.waitForTimeout(400);
/** A finger on the password field. Playwright's own tap reads the stand-in visualViewport, so the tap goes to the field's middle by hand. */
async function tapField(): Promise<void> {
  const box = (await page.getByTestId("password").boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

/** Where the scrim, the sheet and the page are, and the screen's height. */
const where = () =>
  page.evaluate(() => {
    const box = (selector: string) => {
      const found = document.querySelector(selector)?.getBoundingClientRect();
      return found ? { top: Math.round(found.top), bottom: Math.round(found.bottom) } : null;
    };
    return { screen: innerHeight, scrim: box(".scrim"), sheet: box(".sheet"), frame: box("#frame") };
  });

async function expectFilled(): Promise<Awaited<ReturnType<typeof where>>> {
  const at = await where();
  expect(at.scrim, "scrim").not.toBeNull();
  expect(at.scrim!.top).toBeLessThanOrEqual(0);
  expect(at.scrim!.bottom).toBeGreaterThanOrEqual(at.screen);
  return at;
}

describe.each([
  { width: 390, height: 844 },
  { width: 440, height: 956 },
])("at %o", (size) => {
  test("Face ID fails after the phone's own screen spoke of a keyboard: the scrim fills the screen and the sheet sits at its end", async () => {
    await unlock(size);
    // The phone's Face ID and passcode screen comes and goes over the page, and says its keyboard came but never that it went.
    await shrink(keyboard);
    await page.getByTestId("password").waitFor();
    await settle();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))).toBe("password");
    const at = await expectFilled();
    expect(at.frame!.bottom).toBe(at.screen);
    expect(at.sheet!.bottom).toBeGreaterThan(at.screen - 40);
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-keyboard"))).toBe(false);
  });

  test("a keyboard the field asked for lifts the sheet, and when it goes without a word the sheet comes back down", async () => {
    await unlock(size);
    await page.getByTestId("password").waitFor();
    await settle();
    await tapField();
    await shrink(keyboard);
    await settle();
    let at = await expectFilled();
    expect(at.sheet!.bottom).toBeLessThanOrEqual(at.screen - keyboard);
    expect(at.sheet!.bottom).toBeGreaterThan(at.screen - keyboard - 40);

    // The keyboard goes, the field lets go, and the phone says nothing more.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await settle();
    at = await expectFilled();
    expect(at.frame!.bottom).toBe(at.screen);
    expect(at.sheet!.bottom).toBeGreaterThan(at.screen - 40);
  });

  test("a keyboard that went without a word while the field keeps its cursor still leaves no white under the scrim", async () => {
    await unlock(size);
    await page.getByTestId("password").waitFor();
    await settle();
    await tapField();
    await shrink(keyboard);
    await settle();
    await expectFilled();
  });

  test("a keyboard that comes after a tap is believed even when the phone had said so already", async () => {
    await unlock(size);
    await shrink(keyboard);
    await page.getByTestId("password").waitFor();
    await settle();
    await tapField();
    await settle();
    const at = await expectFilled();
    expect(at.sheet!.bottom).toBeLessThanOrEqual(at.screen - keyboard);
  });
});

/** The other sheets, opened over a stale keyboard. Every one of them shares the scrim and the sheet. */
const swap = async () => {
  await page.getByTestId("coin-ETH").click();
  await page.getByTestId("coin-swap").click();
  await page.getByTestId("amount").fill("0.5");
  await page.waitForTimeout(800);
  await page.getByTestId("approve").click();
};
const backup = async () => {
  await page.getByTestId("settings").click();
  await page.getByTestId("settings-backup").click();
  await page.getByTestId("show-words").click();
};
const logOut = async () => {
  await page.getByTestId("settings").click();
  await page.getByTestId("settings-log").click();
};
test.each([
  ["the swap's password", "sample=refused&open&fast", swap],
  ["the backup's password", "sample=not-backed-up&open&fast", backup],
  ["log out", "sample=full&open&fast", logOut],
])("%s: over a keyboard the phone never took back, the scrim fills the screen and the sheet sits at its end", async (_, query, to) => {
  await open(query, { width: 440, height: 956 });
  await page.getByTestId("total").waitFor();
  await shrink(keyboard);
  await to();
  await page.getByTestId("sheet").waitFor();
  await settle();
  const at = await expectFilled();
  expect(at.sheet!.bottom).toBeGreaterThan(at.screen - 40);
});
