import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { serveSample } from "./serve";

/** A tap outside a text field puts the keyboard away, everywhere but on the pages that are there to type. Taps, on a touch screen. */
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

async function open(query: string, isIphone = true): Promise<void> {
  page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // As on an iPhone, where Telegram is most used: a tap outside a field does not take the focus away by itself, and a button takes none.
  // Chromium, like Android, lets go of the field on its own.
  if (isIphone) await page.addInitScript(() => addEventListener("mousedown", (event) => (event.target as Element).closest?.("input, textarea") || event.preventDefault(), true));
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}?${query}`);
}
const at = (id: string) => page.getByTestId(id);
/** The field that has the keyboard, by its test id, or null. */
const typing = () => page.evaluate(() => (document.activeElement?.matches("input, textarea") ? (document.activeElement as HTMLElement).dataset.testid ?? "field" : null));
/** A tap on nothing in particular: empty page, well away from every control. */
const tapEmpty = () => page.touchscreen.tap(195, 620);

async function toSend(): Promise<void> {
  await open("sample=full&open&fast");
  await at("coin-USDC").tap();
  await at("coin-send").tap();
  await at("amount").waitFor();
}

test("a tap on the empty page puts the keyboard away, and a tap in another field moves the cursor there", async () => {
  await toSend();
  await at("address").tap();
  expect(await typing()).toBe("address");
  await at("amount").tap();
  expect(await typing()).toBe("amount");
  await page.keyboard.type("12");
  await tapEmpty();
  expect(await typing()).toBeNull();
  expect(await at("amount").inputValue()).toBe("12");
});

test("a tap on a button puts the keyboard away and still works as a tap", async () => {
  await toSend();
  await at("amount").tap();
  expect(await typing()).toBe("amount");
  await page.getByRole("button", { name: "Max" }).tap();
  expect(await typing()).toBeNull();
  await expect.poll(() => at("amount").inputValue()).not.toMatch(/^0?$/);
});

test("a drag is no tap: the keyboard stays while the page moves", async () => {
  await toSend();
  await at("amount").tap();
  const touch = await page.context().newCDPSession(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", y: number) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }] });
  await finger("touchStart", 640);
  for (const y of [620, 590, 560]) await finger("touchMove", y);
  await finger("touchEnd", 560);
  expect(await typing()).toBe("amount");
});

test.each([true, false])("the seed phrase and a new password keep their keyboard (iPhone: %s)", async (isIphone) => {
  await open("sample=new&fast", isIphone);
  await at("restore").tap();
  await at("word-1").tap();
  expect(await typing()).toBe("word-1");
  await tapEmpty();
  expect(await typing()).toBe("word-1");

  await page.close();
  await open("sample=new&fast", isIphone);
  await at("create").tap();
  await at("next").tap();
  await at("new-password").tap();
  expect(await typing()).toBe("new-password");
  await tapEmpty();
  expect(await typing()).toBe("new-password");
  // The eye beside it is a button on the same page.
  await page.getByRole("button", { name: "Show password" }).first().tap();
  expect(await typing()).toBe("new-password");
});
