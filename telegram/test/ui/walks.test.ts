import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/** The main walks, and the rules that keep a tap from moving other money than the screen says. */
let server: ViteDevServer;
let browser: Browser;
let page: Page;
let url: string;
const trouble: string[] = [];

beforeAll(async () => {
  server = await serveSample();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch();
  // The dev server compiles on the first visit. That wait belongs to no test.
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

async function open(query: string): Promise<void> {
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", (error) => trouble.push(error.message));
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}?${query}`);
}

const at = (id: string) => page.getByTestId(id);
const calls = () => page.evaluate(() => (window as unknown as { ryme: { calls: string[] } }).ryme.calls);
const haptics = () => page.evaluate(() => (window as unknown as { ryme: { haptics: string[] } }).ryme.haptics);
const guards = () => page.evaluate(() => (window as unknown as { ryme: { guards: string[] } }).ryme.guards);
const count = async (start: string) => (await calls()).filter((call) => call.startsWith(start)).length;
const back = () => at("tg-back").click();
const eth = "0x52908400098527886E0F7030069857D2E4169EE7";

async function toSwap(amount = "0.5"): Promise<void> {
  await at("coin-ETH").click();
  await at("coin-swap").click();
  await at("amount").fill(amount);
}
async function toReview(): Promise<void> {
  await at("coin-USDC").click();
  await at("coin-send").click();
  await at("address").fill(eth);
  await at("network-base").click();
  await at("amount").fill("250");
  await at("review").click();
  await at("review-page").waitFor();
}
const isReady = () => expect.poll(() => at("approve").isEnabled()).toBe(true);

/** From the first page of the backup to the 12 words. */
async function toWords(): Promise<void> {
  await at("show-words").click();
  await at("password").fill("plain sample");
  await at("password-approve").click();
  await at("words").waitFor();
}
const readWords = () => at("words").locator("li").evaluateAll((all) => all.map((one) => one.lastChild!.textContent!));
/** Taps the word the page asks for, or one it does not. */
async function answer(words: string[], isRight = true): Promise<void> {
  const asked = (await at("question").last().textContent())!, right = words[Number(/\d+/.exec(asked)![0]) - 1]!;
  const choices = await at("choice").allTextContents();
  await page.getByRole("button", { name: isRight ? right : choices.find((one) => one !== right)!, exact: true }).click();
  await expect.poll(() => at("question").count().then(async (count) => (count === 0 ? "" : await at("question").last().textContent()))).not.toBe(asked);
}

describe("the main walks", () => {
  test("home to coin to activity to swap to done", async () => {
    await open("sample=full&open&fast");
    expect(await at("total").textContent()).toContain("$12,935.28");
    await at("coin-ETH").click();
    await at("chart").waitFor();
    await at("turn").click();
    expect(await at("activity").textContent()).toContain("USDC to ETH");
    await at("turn").click();
    await at("coin-swap").click();
    await at("amount").fill("0.5");
    await isReady();
    await at("approve").click();
    await expect.poll(() => at("outcome").getAttribute("data-status")).toBe("done");
    await expect.poll(() => page.locator(".outcome-title").last().textContent()).toBe("Swapped 0.5 ETH to BTC");
    await expect.poll(() => at("outcome-text").last().textContent()).toMatch(/^[\d.]+ BTC is in your balance\.$/);
    expect(await count("swap:")).toBe(1);
    expect(await haptics()).toEqual(expect.arrayContaining(["light", "success"]));
    await at("swap-done").click();
    await at("total").waitFor();
  });

  /** After WalletFlowTests.testTheCoinsTradePlaces. */
  test("the button between the swap's cards trades the coins' places", async () => {
    await open("sample=full&open&fast");
    await toSwap("0.5");
    await isReady();
    const names = () => Promise.all([page.locator(".card.pay .pill-name").textContent(), page.locator(".card.get .pill-name").textContent()]);
    const [paid, got] = await names();
    await at("swap-flip").click();
    await expect.poll(names).toEqual([got, paid]);
    expect([await at("amount").inputValue(), await at("swap-flip").getAttribute("style")]).toEqual([expect.stringMatching(/^[\d,]+(\.\d{1,8})?$/), "--turns: 1;"]);
    await isReady();
    await at("swap-flip").click();
    await expect.poll(names).toEqual([paid, got]);
    expect(await at("swap-flip").isEnabled()).toBe(true);
    expect((await haptics()).filter((one) => one === "selection")).toHaveLength(2);
    // The swap was never signed.
    expect(await count("swap:")).toBe(0);
  });

  test("the four tabs, and one move found again", async () => {
    await open("sample=full&open&fast");
    await at("coin-ETH").click();
    await at("chart").waitFor();
    await at("tab-activity").click();
    expect([await at("tab-activity").getAttribute("aria-current"), await at("chart").isVisible()]).toEqual(["page", false]);
    const rows = at("activity-row"), all = 8;
    await expect.poll(() => rows.count()).toBe(all);
    expect(await rows.first().textContent()).toContain("Came back to your balance");
    await page.locator(".filters").getByText("Swaps").click();
    await expect.poll(() => rows.allTextContents().then((texts) => texts.map((text) => / to /.test(text)))).toEqual([true, true]);
    await page.locator(".filters").getByText("All").click();
    await at("activity-look").click();
    expect(await at("activity-search").evaluate((field) => field === document.activeElement)).toBe(true);
    await page.keyboard.type("7xKX");
    await expect.poll(() => rows.count()).toBe(1);
    expect(await at("tab-bar").getAttribute("inert")).not.toBeNull();
    await page.keyboard.type("zzz");
    await at("show-all").click();
    await expect.poll(() => rows.count()).toBe(all);
    await rows.nth(1).click();
    await at("outcome").waitFor();
    expect(await at("tab-bar").getAttribute("inert")).not.toBeNull();
    await back();
    await expect.poll(() => at("outcome").count()).toBe(0);
    // Back goes to the wallet, which is as it was left, and then does there what it always did.
    await back();
    expect([await at("tab-wallet").getAttribute("aria-current"), await at("chart").isVisible()]).toEqual(["page", true]);
    // A second tap on the wallet closes the coin.
    await at("tab-wallet").click();
    await at("total").waitFor();
    for (const tab of ["agent", "points"]) {
      await at(`tab-${tab}`).click();
      await page.getByRole("heading", { level: 1 }).first().waitFor();
    }
    expect(await haptics()).toContain("selection");
  });

  test("the bar makes room for a swap, and locking goes back to the wallet", async () => {
    await open("sample=full&open&fast");
    await toSwap();
    expect(await at("tab-bar").getAttribute("inert")).not.toBeNull();
    await back();
    await expect.poll(() => at("tab-bar").getAttribute("inert")).toBeNull();
    await back();
    await at("settings").click();
    await at("settings-lock").click();
    await at("tab-bar").waitFor({ state: "detached" });
  });

  test("a tab that can't be fetched says so, and comes with the next try", async () => {
    await open("sample=full&open&fast");
    await page.route(/PointsPage/, (route) => route.abort());
    await page.reload();
    await at("tab-points").click();
    await at("part-failed").waitFor();
    trouble.splice(0);
    await page.unroute(/PointsPage/);
    await at("part-again").click();
    await page.locator("[data-tab=points] h1").waitFor();
  });

  test("a new wallet in three pages", async () => {
    await open("sample=new&fast");
    await at("create").click();
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet word");
    expect(await at("next").isDisabled()).toBe(true);
    await at("new-password-again").fill("three quiet words");
    await at("next").click();
    expect(await at("make").isDisabled()).toBe(true);
    await page.getByLabel("I understand").check();
    await at("make").click();
    await at("first-run").waitFor();
  });

  test("12 pasted words bring a wallet back", async () => {
    await open("sample=key-gone&fast");
    await at("restore").click();
    await at("word-1").fill("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor");
    expect(await at("word-12").inputValue()).toBe("anchor");
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet words");
    await at("next").click();
    await at("total").waitFor();
  });

  test("send asks for the network and shows the whole address", async () => {
    await open("sample=full&open&fast");
    await at("coin-USDC").click();
    await at("coin-send").click();
    await at("address").fill(eth);
    expect(await at("review").textContent()).toBe("Pick a network");
    await at("network-base").click();
    await at("amount").fill("250");
    await at("review").click();
    await at("review-address").waitFor();
    const shown = await at("review-address").locator("span").allTextContents();
    expect(shown.join("")).toBe(eth);
    expect(shown.slice(0, 2)).toEqual(["0x5290", "8400"]);
    expect(await at("review-amount").textContent()).toBe("250 USDC");
    await isReady();
    await at("approve").click();
    await expect.poll(() => at("outcome").getAttribute("data-status")).toBe("done");
  });

  test("a scanned code fills the address and its network", async () => {
    await open("sample=full&open&fast");
    await at("coin-USDC").click();
    await at("coin-send").click();
    await at("scan").click();
    await page.evaluate((address) => (window as unknown as { ryme: { scanned: (text: string) => void } }).ryme.scanned(`ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?address=${address}`), eth);
    expect(await at("to-address").getAttribute("data-address")).toBe(eth);
    expect(await at("network-found").textContent()).toContain("Base network found");
  });

  test("receive: the memo comes before its address, and a one-time address says until when", async () => {
    await open("sample=full&open&fast");
    await at("receive").click();
    await at("pick-XLM").click();
    await at("memo").waitFor();
    const order = await page.evaluate(() => {
      const [memo, address] = ["memo", "deposit-address"].map((id) => document.querySelector(`[data-testid="${id}"]`)!);
      return Boolean(memo!.compareDocumentPosition(address!) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order).toBe(true);
    expect(await at("deposit-life").textContent()).toMatch(/^Use this address once, before \w+day \d.* Get a new one next time\.$/);
  });

  test("backup: one button, the password, the words, and three of them found again", async () => {
    await open("sample=not-backed-up&open&fast");
    await at("settings").click();
    expect(await at("settings-backup").textContent()).toContain("Not backed up yet");
    await at("settings-backup").click();
    // One thing to do. What can wait is folded.
    // Settings may still be fading out behind it.
    await expect.poll(() => page.locator(".page .foot button").count()).toBe(1);
    expect(await page.getByText("Nobody from Ryme will ever ask for it").count()).toBe(0);
    await at("good-to-know").click();
    await page.getByText("Nobody from Ryme will ever ask for it").waitFor();
    await toWords();
    // Said beside the words, where somebody has the phone in one hand and reaches for a screenshot.
    await page.locator(":has(> section [data-testid=words])").getByText("Paper, not a photo").waitFor({ timeout: 5000 });
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await at("words-cover").waitFor();
    expect(await page.content()).not.toContain("gentle");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const words = await readWords();
    expect(words).toHaveLength(12);
    await at("wrote").click();
    // Nothing of the page with the words is left under the question, not even fading.
    await expect.poll(() => page.locator("ol.words").count()).toBe(0);
    await answer(words, false);
    expect(await at("backup-wrong").textContent()).toMatch(/^That's not word \d+/);
    await at("words-again").click();
    await at("words").waitFor();
    await at("wrote").click();
    await answer(words);
    expect(await page.getByText("2 of 3").count()).toBe(1);
    // The choices are words too.
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await at("words-cover").waitFor();
    expect(await at("choice").count()).toBe(0);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await answer(words);
    await answer(words);
    await at("backup-done").waitFor();
    await at("backup-leave").click();
    expect(await at("settings-backup").textContent()).toContain("Your seed phrase is on paper");
    // Once saved they can be looked at, and nobody is asked again.
    await at("settings-backup").click();
    // Settings says the same under "Backup" and may still be fading.
    await page.getByRole("heading", { name: "Your seed phrase is on paper" }).waitFor();
    await toWords();
    await at("words-seen").click();
    await at("settings-backup").waitFor();
  });

  test("the words are gone once the app was put away, and Back leads from a question to them", async () => {
    await open("sample=not-backed-up&open&fast");
    await at("settings").click();
    await at("settings-backup").click();
    await toWords();
    const words = await readWords();
    await at("wrote").click();
    await at("question").waitFor();
    await back();
    await at("words").waitFor();
    await at("wrote").click();
    await answer(words);
    await look(true);
    // The question before this one fades for a moment. Then no word of the twelve is in the page.
    const left = async () => words.filter((word) => new RegExp(`\\b${word}\\b`).test(shown)).length;
    let shown = "";
    await expect.poll(async () => ((shown = await page.evaluate(() => document.body.textContent!)), left())).toBe(0);
    await look(false);
    await at("show-words").waitFor();
    await back();
    expect(await at("settings-backup").textContent()).toContain("Not backed up yet");
  });
});

/** Puts the page out of sight and back, as the phone does. */
const look = (isHidden: boolean) =>
  page.evaluate((isHidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => isHidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, isHidden);

/** The page after a move goes with a pull down or a swipe from the left edge, on the app's spring, and springs back when let go early. */
describe("a page that is done is swiped away", () => {
  type Spot = readonly [x: number, y: number];
  async function openTouching(query: string): Promise<void> {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    page = await context.newPage();
    page.on("pageerror", (error) => trouble.push(error.message));
    page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
    page.setDefaultTimeout(15_000);
    await page.goto(`${url}?${query}`);
  }
  async function drag(from: Spot, to: Spot, steps = 10, rest = 16): Promise<void> {
    const touch = await page.context().newCDPSession(page), send = (type: string, spots: readonly Spot[]) => touch.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: spots.map(([x, y]) => ({ x, y })) });
    await send("touchStart", [from]);
    for (let step = 1; step <= steps; step += 1) {
      await send("touchMove", [[from[0] + ((to[0] - from[0]) * step) / steps, from[1] + ((to[1] - from[1]) * step) / steps]]);
      await page.waitForTimeout(rest);
    }
    await send("touchEnd", []);
  }
  const outcome = () => page.locator('[data-testid="outcome"]');
  const done = () => expect.poll(() => outcome().last().getAttribute("data-status")).toBe("done");
  /** Where what moves is, and whether it is still on its way back: the page over the wallet, or the swap's outcome itself. */
  const shift = () => outcome().last().evaluate((outcome) => {
    const moving = outcome.closest<HTMLElement>(".page") ?? (outcome as HTMLElement);
    return [moving.style.transform, moving.getAnimations().filter(({ playState }) => playState === "running").length];
  });

  test("a swap: a short slow pull springs back, a long one goes to the wallet", async () => {
    await openTouching("sample=full&open&fast");
    await toSwap();
    await isReady();
    await at("approve").click();
    await done();
    await drag([195, 300], [195, 350], 10, 60);
    expect(await shift()).toEqual(["", 1]);
    await page.waitForTimeout(700);
    expect([await outcome().count(), await shift()]).toEqual([1, ["", 0]]);
    await drag([195, 300], [195, 620]);
    await expect.poll(() => outcome().count()).toBe(0);
    await at("total").waitFor();
    expect(await count("swap:")).toBe(1);
  });

  test("a send: from the left edge, and with Reduce Motion it springs back at once", async () => {
    await openTouching("sample=full&open&fast");
    await toReview();
    await isReady();
    await at("approve").click();
    await done();
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Not from the middle: aside is the edge's.
    await drag([195, 400], [380, 400]);
    await drag([4, 400], [44, 400], 10, 60);
    expect([await outcome().count(), await shift()]).toEqual([1, ["", 0]]);
    await drag([4, 400], [330, 400]);
    await expect.poll(() => outcome().count()).toBe(0);
    // Back where the send was started: the open coin.
    await at("coin-send").waitFor();
  });

  test("what came in, while it still comes and once it is there", async () => {
    await openTouching("sample=arrived&open");
    await at("receive").click();
    await at("pick-BTC").click();
    await done();
    await drag([195, 300], [195, 640]);
    await expect.poll(() => outcome().count()).toBe(0);
    await at("total").waitFor();
  });
});

describe("money on its way stays in sight", () => {
  test("a swap you leave shows on Home until you have seen it land", async () => {
    await open("sample=full&open");
    await toSwap();
    await isReady();
    await at("approve").click();
    await at("outcome").waitFor();
    await at("swap-done").click();
    expect(await at("move").textContent()).toMatch(/^Swapping 0.5 ETH to BTC/);
    expect(await at("move").locator(".move-steps span").evaluateAll((all) => all.map((one) => one.getAttribute("data-state")))).toEqual(["done", "now", "next"]);
    // Left alone it goes on by itself, and stays after it has landed.
    await at("move").click();
    await expect.poll(() => at("outcome").getAttribute("data-status"), { timeout: 8_000 }).toBe("done");
    await at("move-done").click();
    await at("total").waitFor();
    await expect.poll(() => at("move").count()).toBe(0);
  });

  test("what ended while the app was closed waits to be seen", async () => {
    await open("sample=landed&open&fast");
    expect(await at("move").textContent()).toBe("Swapped 250.00 USDC to ETHIn your balance now");
    expect(await count("saw:")).toBe(0);
    await at("move").click();
    await expect.poll(() => count("saw:done")).toBe(1);
    await back();
    await expect.poll(() => at("move").count()).toBe(0);
  });

  test("a move that ends while nobody looks has not been seen", async () => {
    await open("sample=full&open&fast");
    await toSwap();
    await isReady();
    await look(true);
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-testid="approve"]')!.click());
    await expect.poll(() => at("outcome").getAttribute("data-status")).toBe("done");
    expect(await count("saw:")).toBe(0);
    await look(false);
    await expect.poll(() => count("saw:done")).toBe(1);
  });

  test("a card goes with a swipe, and comes back from a small pull", async () => {
    await open("sample=moves&open&fast");
    const pull = async (by: number) => {
      const box = (await at("move").first().boundingBox())!;
      await page.mouse.move(box.x + 170, box.y + 30);
      await page.mouse.down();
      for (let step = 1; step <= 8; step++) {
        await page.mouse.move(box.x + 170 + (by * step) / 8, box.y + 30);
        await page.waitForTimeout(40);
      }
      await page.mouse.up();
    };
    await at("move").nth(2).waitFor();
    await page.waitForTimeout(700);
    await pull(40);
    await page.waitForTimeout(400);
    expect(await at("move").count()).toBe(3);
    expect(await at("outcome").count()).toBe(0);
    await pull(-140);
    await expect.poll(() => at("move").count()).toBe(2);
    await at("move").first().focus();
    await page.keyboard.press("Delete");
    await expect.poll(() => at("move").count()).toBe(1);
  });

  test("receive: the least to send, then watching, found, confirmed and done", async () => {
    await open("sample=arrived&open");
    await at("receive").click();
    await at("pick-BTC").click();
    expect(await at("deposit-minimum").textContent()).toMatch(/^0\.0000\d+ BTC \(\$2\.0\d\)$/);
    expect(await at("watching").textContent()).toContain("Watching for your BTC");
    const titles: string[] = [];
    await expect.poll(async () => {
      const title = await page.locator(".outcome-title").last().textContent({ timeout: 100 }).catch(() => null);
      if (title && titles.at(-1) !== title) titles.push(title);
      return titles.at(-1);
    }, { timeout: 12_000, interval: 100 }).toMatch(/^Received [\d.]+ BTC$/);
    // Found and confirmed are the line and the steps under it. The title says what comes in.
    expect(titles.slice(0, -1).every((one) => one.startsWith("Receiving "))).toBe(true);
    expect(titles.length).toBeGreaterThan(1);
    await expect.poll(() => at("outcome-text").last().textContent()).toMatch(/BTC is in your balance\.$/);
  });
});

describe("the key and who holds it", () => {
  test("a phone that can't say what it holds asks for a passcode and never offers a new wallet", async () => {
    await open("sample=unreadable&fast");
    expect(await at("shut").textContent()).toContain("set one in the Settings app");
    expect(await at("create").count()).toBe(0);
    expect(await at("shut-action").textContent()).toBe("Try again");
  });

  test("a new password takes the old one and the face", async () => {
    await open("sample=full&open&fast");
    await at("settings").click();
    await at("settings-change").click();
    await at("new-password").fill("12345678910");
    await expect.poll(() => at("password-note").textContent()).toContain("Too easy to guess");
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet words");
    await at("change-password").click();
    await at("password").fill("not it at all");
    await at("password-approve").click();
    await expect.poll(() => at("password-problem").textContent()).toBe("That password is not right.");
    await at("password").fill("plain sample");
    await at("password-approve").click();
    await at("settings-backup").waitFor();
    expect(new Set((await calls()).filter((call) => call.startsWith("approval:")))).toEqual(new Set(["approval:password", "approval:face"]));
  });

  test("a line of the activity opens its details, and Back is at the coin again", async () => {
    await open("sample=full&open&fast");
    await at("coin-ETH").click();
    await at("turn").click();
    await at("activity-row").nth(1).click();
    await at("details").click();
    await at("proof").first().waitFor();
    const text = await at("trail").textContent();
    for (const part of ["Paid903.22 USDC", "Got0.25 ETH", "Transaction on NEAR", "Reference for support"]) expect(text).toContain(part);
    // Telegram lets no Mini App link to an explorer.
    expect(await page.locator("a[href]").count()).toBe(0);
    await back();
    await at("activity").waitFor();
  });

  test("or the 12 words, from the same page", async () => {
    await open("sample=full&open&fast");
    await at("settings").click();
    await at("settings-change").click();
    await at("by-words").click();
    await at("word-1").waitFor();
    await back();
    await at("change-password").waitFor();
    await at("by-words").click();
    await at("word-1").fill("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor");
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet words");
    await at("next").click();
    await at("total").waitFor();
    expect((await calls()).filter((call) => call.startsWith("approval:"))).toEqual([]);
  });

  test("a forgotten password: the lock screen leads to the 12 words, and nothing is deleted on the way", async () => {
    await open("sample=refused&fast");
    await at("password").waitFor();
    await back();
    await at("locked-out").click();
    await at("word-1").fill("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor");
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet words");
    await at("next").click();
    await at("total").waitFor();
    expect(await count("logOut")).toBe(0);
  });

  test("who forgot the password comes back in with the 12 words", async () => {
    await open("sample=refused&fast");
    await at("password").fill("not it at all");
    await at("password-approve").click();
    await at("forgot").click();
    expect(await page.getByText("keyboard that came with your phone").count()).toBe(1);
    await at("word-1").fill("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor");
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await at("new-password-again").fill("three quiet words");
    await at("next").click();
    await at("total").waitFor();
  });

  test("locks after five minutes out of sight, and not a second before", async () => {
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.clock.install();
    await page.goto(`${url}?sample=face-slow&open&fast`);
    await at("total").waitFor();
    await look(true);
    await page.clock.fastForward(5 * 60_000 - 2_000);
    await look(false);
    await page.waitForTimeout(200);
    expect(await at("total").count()).toBe(1);
    await look(true);
    await page.clock.fastForward(5 * 60_000);
    await look(false);
    await page.getByText("Locked. Nobody sees your money but you.").waitFor();
    expect(await at("total").count()).toBe(0);
  });

  test("a password in the open and the typed words are covered the moment you look away, and gone once the app is put away", async () => {
    await open("sample=key-gone&fast");
    await at("restore").click();
    const words = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor";
    await at("word-1").fill(words);
    const ink = () => at("word-2").evaluate((cell) => getComputedStyle(cell).color);
    expect(await ink()).toBe("rgb(11, 11, 12)");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await ink()).toBe("rgba(0, 0, 0, 0)");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect([await ink(), await at("word-2").inputValue()]).toEqual(["rgb(11, 11, 12)", "ripple"]);
    await look(true);
    expect([await ink(), await at("word-2").inputValue()]).toEqual(["rgba(0, 0, 0, 0)", ""]);
    await look(false);
    await at("word-1").fill(words);
    await at("next").click();
    await at("new-password").fill("three quiet words");
    await page.getByRole("button", { name: "Show password" }).first().click();
    expect(await at("new-password").getAttribute("type")).toBe("text");
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await at("new-password").getAttribute("type")).toBe("password");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect(await at("new-password").getAttribute("type")).toBe("password");
  });
});

/** Counts every state of the page in which that is so, also one that lasts a single frame. */
async function everSeen(isSo: string): Promise<() => Promise<number>> {
  await page.evaluate((isSo) => {
    const state = Object.assign(window, { times: 0 }), look = new Function(`return (${isSo})`) as () => boolean;
    new MutationObserver(() => void (look() && (state.times += 1))).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  }, isSo);
  return () => page.evaluate(() => (window as unknown as { times: number }).times);
}

describe("what is on screen belongs to what was asked last", () => {
  test("a chart that could not be loaded says nothing about the next one", async () => {
    await open("sample=no-day-chart&open&fast");
    await at("coin-ETH").click();
    await page.locator(".chart-failed").waitFor();
    const times = await everSeen(`document.querySelector('input[aria-label="Past week"]')?.checked && document.querySelector("#frame .chart-failed")`);
    await page.getByText("1W", { exact: true }).click();
    await at("chart").waitFor();
    expect(await times()).toBe(0);
  });

  test("the change of a day is never called that of a week", async () => {
    await open("sample=offline&open&fast");
    await at("coin-ETH").click();
    await page.locator(".chart-failed").waitFor();
    expect(await at("price-change").textContent()).toContain("today");
    await page.getByText("1W", { exact: true }).click();
    await page.locator(".chart-failed").waitFor();
    await page.waitForTimeout(300);
    expect(await at("price-change").textContent()).not.toMatch(/week|today|%/);
  });

  test("NEAR that came after the first of it was brought in is not called brought in", async () => {
    await open("sample=arrived&open&fast");
    await page.clock.install();
    await at("waiting-near").click();
    await at("bring-in").waitFor();
    expect(await at("bring-in").textContent()).toContain("4.2 NEAR arrived");
    await at("approve").click();
    await page.clock.runFor(2_000);
    await expect.poll(() => at("bring-in").textContent()).toBe("4.2 NEAR is in your balance");
    await page.clock.runFor(9_000);
    await expect.poll(() => at("bring-in").textContent()).toContain("1.5 NEAR arrived");
    expect(await at("approve").count()).toBe(1);
  });

  test("a price read from one chart is not shown over another, nor when the coin is opened again", async () => {
    await open("sample=slow&open");
    await at("coin-ETH").click();
    await page.locator('[data-testid="chart"][data-ready]').waitFor();
    await page.waitForTimeout(900);
    const now = await at("price").textContent(), read = async () => {
      const box = (await at("chart").boundingBox())!;
      await page.mouse.move(box.x + 40, box.y + 50);
      await page.mouse.down();
      await page.mouse.move(box.x + 80, box.y + 50, { steps: 4 });
    };
    // The week is on its way while a finger reads the day.
    await page.getByText("1W", { exact: true }).click();
    await read();
    expect(await at("chart").getAttribute("data-reading")).toBe("true");
    await expect.poll(() => at("chart").getAttribute("aria-label")).toContain("past week");
    expect([Number(await at("chart").getAttribute("aria-valuenow")), await at("chart").getAttribute("data-reading")]).toEqual([119, null]);
    expect(await at("price-change").textContent()).toContain("past week");
    await page.mouse.up();
    // And somebody who leaves with a finger on the chart finds today's price when they come back.
    await read();
    expect(await at("price-change").textContent()).not.toContain("past week");
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('[data-testid="tg-back"]')!.click());
    await page.mouse.up();
    await page.waitForTimeout(700);
    await at("coin-ETH").click();
    await page.waitForTimeout(100);
    const digits = (text: string | null) => Number(text!.replace(/[^\d.]/g, ""));
    expect(Math.abs(digits(await at("price").textContent()) / digits(now) - 1)).toBeLessThan(0.002);
    expect(await at("price-change").textContent()).toContain("today");
  });
});

describe("what you see is what you approve", () => {
  test("confirm sleeps from the first edit until the price for it is here", async () => {
    await open("sample=full&open");
    await toSwap();
    await isReady();
    await at("amount").fill("0.6");
    expect(await at("approve").isDisabled()).toBe(true);
    await isReady();
    await at("details").click();
    await page.getByText("2%", { exact: true }).click();
    expect(await at("approve").isDisabled()).toBe(true);
  });

  for (const [name, leave] of [
    ["back", () => back()],
    ["an edit", () => at("amount").fill("0.7")],
    ["another coin", () => at("get-coin").click().then(() => at("pick-SOL").click())],
  ] as const) {
    test(`${name} calls off an approval that is waiting`, async () => {
      await open("sample=face-slow&open");
      await toSwap();
      await isReady();
      await at("approve").click();
      await expect.poll(async () => (await calls()).includes("approval:face")).toBe(true);
      await leave();
      await expect.poll(async () => (await calls()).includes("approval:aborted")).toBe(true);
      expect(await count("swap:")).toBe(0);
    });
  }

  test("back from the review calls off a send", async () => {
    await open("sample=face-slow&open");
    await toReview();
    await isReady();
    await at("approve").click();
    await expect.poll(async () => (await guards()).at(-1)).toBe("on");
    await back();
    await expect.poll(async () => (await calls()).includes("approval:aborted")).toBe(true);
    await expect.poll(async () => (await guards()).at(-1)).toBe("off");
    expect(await count("send:")).toBe(0);
  });

  test("ten quick taps are one approval", async () => {
    await open("sample=full&open");
    await toSwap();
    await isReady();
    await page.evaluate(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid="approve"]')!;
      for (let i = 0; i < 10; i++) button.click();
    });
    await at("outcome").waitFor();
    expect(await count("approval:")).toBe(1);
    expect(await count("swap:")).toBe(1);
  });

  test("a refused face takes the password, and forgets a wrong one", async () => {
    await open("sample=refused&open&fast");
    await toSwap();
    await isReady();
    await at("approve").click();
    await at("password").fill("not it at all");
    await at("password-approve").click();
    await expect.poll(() => at("password-problem").textContent()).toBe("That password is not right.");
    expect(await at("password").inputValue()).toBe("");
    expect(await count("swap:")).toBe(0);
    await at("password").fill("plain sample");
    await at("password-approve").click();
    await at("outcome").waitFor();
    expect(await count("swap:")).toBe(1);
  });

  test("a price that moved has to be said yes to again", async () => {
    await open("sample=moved&open&fast");
    await toSwap();
    await isReady();
    await at("approve").click();
    await page.getByText("The price moved").waitFor();
    expect(await count("swap:")).toBe(0);
    await page.getByRole("button", { name: "Swap at the new price" }).click();
    await at("outcome").waitFor();
    expect(await count("swap:")).toBe(1);
  });

  test("a pasted 1,234.56 never becomes 1.23, and a typed comma is the point", async () => {
    await open("sample=full&open&fast");
    await toSwap("1,234.56");
    expect(await at("amount").inputValue()).toBe("1234.56");
    await at("amount").fill("");
    await at("amount").pressSequentially("1,5");
    expect(await at("amount").inputValue()).toBe("1.5");
  });

  test("max is everything that can leave, to the last unit", async () => {
    await open("sample=big&open&fast");
    await at("coin-SHIB").click();
    await at("coin-swap").click();
    await at("max").click();
    expect(await at("amount").inputValue()).toBe("125000000.12345678");
    await back();
    await at("coin-send").click();
    await at("address").fill(eth);
    await at("max").click();
    await at("review").click();
    await at("review-page").waitFor();
    expect(await at("review-amount").textContent()).toBe("125,000,000.123456789012345678 SHIB");
  });
});

describe("every coin can be sent, received and swapped, held or not", () => {
  const doors = () => page.locator("#frame .door").evaluateAll((all) => all.map((one) => `${one.textContent}${one.hasAttribute("data-main") ? " yellow" : ""}${(one as HTMLButtonElement).disabled ? " off" : ""}`));
  const looks = (id: string) => at(id).evaluate((one) => [...one.classList].at(-1));
  const isOff = async (...ids: string[]) => Promise.all(ids.map((id) => at(id).isDisabled()));
  const picks = () => page.locator("#frame .pick-row").evaluateAll((all) => all.map((one) => one.getAttribute("data-testid")!.slice(5)));
  const paying = () => page.locator("#frame .pay .pill-name").textContent(), getting = () => page.locator("#frame .get .pill-name").textContent();
  const solana = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

  test("an empty wallet has the same home: Send and Receive, and Receive is the yellow one", async () => {
    await open("sample=empty&open&fast");
    expect(await at("first-run").textContent()).toBe("Tap Receive to add your first coins");
    expect(await page.locator("#frame .balance").textContent()).toContain("$0.00");
    expect(await page.locator(".first").count()).toBe(0);
    expect(await page.locator("#frame .actions button").allTextContents()).toEqual([" Send", " Receive"]);
    expect([await looks("send"), await looks("receive")]).toEqual(["grey", "yellow"]);
    await page.close();
    await open("sample=full&open&fast");
    await at("total").waitFor();
    expect([await looks("send"), await looks("receive"), await at("first-run").count()]).toEqual(["yellow", "grey", 0]);
  });

  test("an open coin has all three, and the yellow one is Receive while there is none of it", async () => {
    await open("sample=empty&open&fast");
    await at("coin-BTC").click();
    expect(await doors()).toEqual(["Send", "Receive yellow", "Swap"]);
    await page.close();
    await open("sample=coming&open&fast");
    await at("coin-USDT").click();
    expect(await doors()).toEqual(["Send", "Receive yellow", "Swap"]);
    await at("coin-USDT").click();
    await at("coin-ETH").click();
    expect(await doors()).toEqual(["Send", "Receive", "Swap yellow"]);
    await page.close();
    // Somebody's own token, dropped in. The app can only swap it away.
    await open("sample=stranger&open&fast");
    await at("coin-JUNK").click();
    expect(await doors()).toEqual(["Swap yellow"]);
  });

  test("Swap on a coin with none of it pays with the biggest one held to get it, and goes back to it", async () => {
    await open("sample=coming&open&fast");
    await at("coin-USDT").click();
    await at("coin-swap").click();
    expect([await paying(), await getting()]).toEqual(["BTC", "USDT"]);
    expect(await at("pay-note").textContent()).toBe("You have 0.06388 BTC");
    await back();
    await expect.poll(() => at("coin-USDT").getAttribute("aria-expanded")).toBe("true");
    await at("coin-swap").click();
    await at("max").click();
    await isReady();
    await at("approve").click();
    await expect.poll(() => at("outcome").getAttribute("data-status")).toBe("done");
    expect(await at("outcome-text").textContent()).toMatch(/USDT is in your balance/);
  });

  test("the card that was open becomes 'You get', and 'You pay' does not flash over the list", async () => {
    await open("sample=coming&open");
    await at("coin-USDT").click();
    await page.waitForTimeout(800);
    const starts = await page.evaluate(() => {
      const at = (what: string) => { const { left, top, width } = document.querySelector(what)!.getBoundingClientRect(); return [left, top, width].map(Math.round); };
      const card = at('.coin[data-open] > .ground');
      document.querySelector<HTMLButtonElement>('#frame [data-testid="coin-swap"]')!.click();
      for (const one of document.getAnimations()) Object.assign(one, { currentTime: 0 }).pause();
      return { card, get: at(".get > .ground"), pay: getComputedStyle(document.querySelector(".pay > .ground")!).opacity };
    });
    expect([starts.get, starts.pay]).toEqual([starts.card, "0"]);
  });

  test("in an empty wallet Swap opens with that coin, nothing to take a share of, and leads to Receive", async () => {
    await open("sample=empty&open&fast");
    for (const coin of ["BTC", "ETH", "SOL", "USDC", "USDT", "NEAR"]) {
      await at(`coin-${coin}`).click();
      await at("coin-swap").click();
      expect([await paying(), await at("pay-note").textContent(), await at("receive-first").textContent()]).toEqual([coin, `You have 0 ${coin}`, ` Receive ${coin}`]);
      expect(await isOff("slider", "share-25", "share-50", "max")).toEqual([true, true, true, true]);
      await at("amount").fill("5");
      await page.waitForTimeout(350);
      expect(await at("approve").count()).toBe(0);
      await at("receive-first").click();
      expect(await at("receive-coin").getAttribute("aria-label")).toContain(`Coin: ${coin}.`);
      await back();
      await at("receive-first").waitFor();
      await back();
      await at("coin-swap").waitFor();
      await at(`coin-${coin}`).click();
    }
    expect(await count("quote:")).toBe(0);
  });

  test("Send with none of a coin opens, says so, and leads to Receive", async () => {
    await open("sample=empty&open&fast");
    await at("send").click();
    expect(await at("amount-note").textContent()).toBe("You have no BTC yet");
    expect(await isOff("max")).toEqual([true]);
    await at("address").fill(solana);
    await at("send-coin").click();
    await at("pick-SOL").click();
    expect(await at("network-found").textContent()).toContain("Solana network found");
    await at("amount").fill("2");
    expect([await at("amount-note").textContent(), await at("review").count()]).toEqual(["You have no SOL yet", 0]);
    expect(await at("receive-first").textContent()).toBe(" Receive SOL");
    await at("receive-first").click();
    await at("deposit-life").waitFor();
    expect(await at("receive-coin").getAttribute("aria-label")).toContain("Coin: SOL.");
    await back();
    await at("coin-ETH").click();
    await at("coin-send").click();
    expect(await at("amount-note").textContent()).toBe("You have no ETH yet");
    await back();
    await at("coin-send").waitFor();
  });

  test("Send lists what is held, and what fits the address when nothing held does", async () => {
    await open("sample=coming&open&fast");
    await at("send").click();
    await at("send-coin").click();
    expect(await picks()).toEqual(["BTC", "ETH", "USDC", "SOL", "NEAR", "DOGE", "LINK"]);
    await back();
    await at("address").fill(solana);
    await at("send-coin").click();
    expect(await picks()).toEqual(["USDC", "SOL"]);
    await back();
    await page.getByRole("button", { name: /^Address / }).click();
    await at("address").fill("t1Rv4exT7bqhZqi2j7xz8bUHDMxwosrjADU");
    await at("send-coin").click();
    expect(await picks()).toEqual(["ZEC"]);
    await back();
    // An address nothing here can go to is no reason for an empty page.
    await page.getByRole("button", { name: /^Address / }).click();
    await at("address").fill("rEb8TK3gBgk5auZkwc6sHnwrGVJH8DuaLh");
    await at("send-coin").click();
    expect(await picks()).toEqual(["BTC", "ETH", "USDC", "SOL", "NEAR", "DOGE", "LINK"]);
  });

  test("Send is off until the first read is in", async () => {
    await open("sample=loading&open&fast");
    await at("balance-loading").waitFor();
    expect(await isOff("send", "receive")).toEqual([true, false]);
    expect(await at("first-run").count()).toBe(0);
    await at("receive").click();
    await page.locator('.page [data-testid="loading"]').waitFor();
  });

  test("what was nothing before the network went is not called nothing now", async () => {
    await open("sample=offline-empty&open&fast");
    await at("stale").waitFor();
    expect([await at("first-run").count(), await looks("receive")]).toEqual([0, "yellow"]);
    const says = async (note: string) => {
      await at("amount").fill("1");
      expect(await at(note).textContent()).toMatch(/^Offline · from /);
      expect(await page.locator("#frame").textContent()).not.toMatch(/\b0 BTC|no BTC/);
      expect([...(await isOff("max")), await at("receive-first").count(), await at("read-again").textContent()]).toEqual([true, 0, "Try again"]);
    };
    await at("coin-BTC").click();
    await at("coin-send").click();
    await says("amount-note");
    await back();
    await at("coin-swap").click();
    await says("pay-note");
  });

  /** The app has to be up before another one takes its place on the page, or it starts in there. */
  const bare = async () => {
    await open("sample=new&fast");
    await at("create").waitFor();
  };

  test("whichever coin and whatever is known of it, a page is drawn", async () => {
    await bare();
    await page.emulateMedia({ reducedMotion: "reduce" });
    const drawn = await page.evaluate<{ seen: number; bare: string[] }>(`import("/test/ui/every-page.tsx").then((all) => all.everyPage())`);
    expect(drawn.bare).toEqual([]);
    expect(drawn.seen).toBeGreaterThan(400);
  }, 120_000);

  test("a button that is sending the last of a coin does not turn into Receive", async () => {
    await bare();
    expect(await page.evaluate<string[]>(`import("/test/ui/every-page.tsx").then((all) => all.whileItGoes())`)).toEqual(["Swapping", "Sending"]);
  });
});

describe("a network that NEAR Intents has paused", () => {
  test("is named before anybody types, the coin is found by its old name, and the price comes by itself when it is back", async () => {
    await open("sample=paused-ends&open&fast");
    await at("coin-USDC").click();
    await at("coin-swap").click();
    await at("get-coin").click();
    for (const name of ["ton", "Toncoin", "GRAM"]) {
      await at("search").fill(name);
      expect(await at("pick-GRAM").innerText()).toMatch(/Formerly TON[\s\S]*Paused/);
    }
    await at("pick-GRAM").click();
    expect(await at("get-note").innerText()).toBe("TON is paused on NEAR Intents right now, so GRAM can't be swapped. Your money is safe, and the price comes back by itself.");
    expect([await at("approve").innerText(), await at("approve").isDisabled()]).toEqual(["Waiting for TON", true]);
    await at("amount").fill("20");
    await expect.poll(() => at("approve").innerText(), { timeout: 40_000 }).toBe("Swap");
    expect(await at("get-note").count()).toBe(0);
    expect(await at("minimum").or(at("details")).count()).toBe(1);
  });

  test("stops no other swap, and a way in or out is marked where it is picked", async () => {
    await open("sample=paused&open&fast");
    await toSwap();
    await isReady();
    expect(await at("get-note").count()).toBe(0);
    await open("sample=paused&open&fast");
    await at("receive").click();
    await at("pick-USDT").click();
    expect(await at("network-ton").innerText()).toContain("Paused");
    expect(await at("network-eth").innerText()).not.toContain("Paused");
    await at("network-ton").click();
    await at("deposit-paused").waitFor();
    // The strongest button never asks for what the words above it warn of.
    expect(await at("copy").getAttribute("class")).toContain("grey");
  });
});

describe("a swap service that does not answer", () => {
  test("is named, and its words stand still while somebody types on", async () => {
    await open("sample=silent&open&fast");
    await toSwap("1");
    await expect.poll(() => at("get-note").count()).toBe(1);
    expect(await at("get-note").innerText()).toBe("NEAR Intents is not answering right now. Try again in a moment.");
    const place = (await at("get-note").boundingBox())!;
    for (const amount of ["1.0", "1.02", "1.024"]) {
      await at("amount").fill(amount);
      expect(await at("get-note").boundingBox()).toEqual(place);
    }
    await at("amount").fill("");
    await expect.poll(() => at("get-note").count()).toBe(0);
  });
});

describe("an amount", () => {
  test("that was pasted and can't be read is said, and the next good one takes the words away", async () => {
    await open("sample=full&open&fast");
    await toSwap("1.5");
    await at("amount").fill("1.5 BTC");
    expect([await at("amount").inputValue(), await at("pay-note").innerText()]).toEqual(["1.5", "That is not an amount"]);
    await at("amount").fill("0.25");
    expect([await at("amount").inputValue(), await at("pay-note").innerText()]).toEqual(["0.25", expect.stringMatching(/^You have/)]);
  });
});

describe("what the app never says or does", () => {
  test("the first seconds after a yes are calm, and no answer after that is Checking, never failed", async () => {
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (error) => trouble.push(error.message));
    page.setDefaultTimeout(15_000);
    await page.clock.install();
    await page.goto(`${url}?sample=checking&open&fast`);
    await toSwap();
    await isReady();
    await at("approve").click();
    await at("outcome").waitFor();
    expect(await at("outcome").textContent()).toMatch(/Approved.*NEAR Intents is taking it.*Handing it over/s);
    await page.clock.fastForward(21_000);
    await expect.poll(() => at("outcome").textContent()).toContain("Checking whether it went");
    const text = (await at("outcome").textContent())!;
    expect(text).toContain("We're checking if your 0.5 ETH went");
    expect(text.toLowerCase()).not.toContain("fail");
  });

  test("a move without an end names support after an hour, with its reference, and not before", async () => {
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on("pageerror", (error) => trouble.push(error.message));
    page.setDefaultTimeout(15_000);
    await page.clock.install();
    await page.goto(`${url}?sample=checking&open&fast`);
    await toSwap();
    await isReady();
    await at("approve").click();
    await at("outcome").waitFor();
    await page.clock.fastForward("50:00");
    await at("slow").waitFor();
    expect(await at("help").count()).toBe(0);
    await page.clock.fastForward("11:00");
    await at("help").waitFor();
    expect(await at("help").textContent()).toContain("help@rymewallet.com");
    await at("help-reference").waitFor();
    expect((await at("outcome").textContent())!.toLowerCase()).not.toContain("fail");
  });

  test("a coin row has the price of one coin on the right, and under the ticker what you hold and its worth", async () => {
    await open("sample=full&open&fast");
    await at("total").waitFor();
    const row = (symbol: string) => Promise.all([".coin-under", ".coin-value", ".coin-change"].map((part) => at(`coin-${symbol}`).locator(part).textContent()));
    expect(await row("SOL")).toEqual(["3.418 SOL \u00b7 $637.18", "$186.42", "+4.36%"]);
    expect(await row("USDC")).toEqual(["1,204.50 USDC \u00b7 $1,204.50", "$1.00", "0.00%"]);
    expect(await row("USDT")).toEqual(["Tether", "$1.00", "0.00%"]);
    expect(await row("GRAM")).toEqual(["Gram", "$2.94", "+0.31%"]);
  });

  test("pull to refresh is one motion: it rests on the cubes, and the new numbers come in as it goes back up", async () => {
    page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    page.on("pageerror", (error) => trouble.push(error.message));
    await page.goto(`${url}?sample=full&open`);
    await at("total").waitFor();
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      const seen: { at: number; isWorking: boolean; total: string }[] = [];
      (window as unknown as { seen: typeof seen }).seen = seen;
      const look = () => {
        const home = document.querySelector<HTMLElement>(".home")!, moved = /translate3d\(0px?, ([\d.]+)px/.exec(home.style.transform);
        seen.push({ at: moved ? Number(moved[1]) : 0, isWorking: !!document.querySelector(".pull [data-working]"), total: document.querySelector("[data-testid=total] .spoken")!.textContent! });
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const cdp = await page.context().newCDPSession(page), touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number | null) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y === null ? [] : [{ x: 195, y }] });
    await touch("touchStart", 300);
    for (let y = 310; y <= 540; y += 10) await touch("touchMove", y);
    await page.waitForTimeout(100);
    await touch("touchEnd", null);
    await expect.poll(() => page.evaluate(() => (window as unknown as { seen: { at: number; isWorking: boolean }[] }).seen.at(-1)), { timeout: 5_000 }).toEqual(expect.objectContaining({ at: 0, isWorking: false }));
    await page.waitForTimeout(200);
    const seen = await page.evaluate(() => (window as unknown as { seen: { at: number; isWorking: boolean; total: string }[] }).seen);
    const top = seen.reduce((best, one, i) => (one.at > seen[best]!.at ? i : best), 0), after = seen.slice(top);
    expect(seen[top]!.at).toBeGreaterThan(72);
    // Never down again once let go: no gap grows under it.
    expect(after.every((one, i) => i === 0 || one.at <= after[i - 1]!.at + 0.01)).toBe(true);
    // It rests on the cubes while it reads, they turn, and they stop as it starts back up.
    const rest = after.filter((one) => one.isWorking);
    expect(rest.length).toBeGreaterThan(5);
    expect(Math.min(...rest.map((one) => one.at))).toBeGreaterThan(58);
    const back = after.findIndex((one, i) => i > 0 && after[i - 1]!.isWorking && !one.isWorking);
    expect(after[back]!.at).toBeGreaterThan(55);
    // The new total is there by the first frame on the way up.
    expect(after[back]!.total).not.toBe(seen[0]!.total);
    expect(await haptics()).toEqual(expect.arrayContaining(["medium", "soft"]));
  });

  test("a missing price is never $0", async () => {
    await open("sample=unpriced&open&fast");
    await at("total").waitFor();
    expect(await at("coin-SOL").textContent()).toContain("No price");
    expect(await page.getByText("Without SOL, which has no price").count()).toBe(1);
  });

  test("offline keeps the last numbers with their age", async () => {
    await open("sample=offline&open&fast");
    expect(await at("stale").textContent()).toContain("Offline");
    expect(await at("total").textContent()).toContain("$12,935.28");
  });

  test("a swap of a coin with no price shows no dollars and no guess", async () => {
    await open("sample=unpriced&open&fast");
    await at("coin-SOL").click();
    await at("coin-swap").click();
    await page.evaluate(() => (document.querySelector<HTMLInputElement>('[data-testid="amount"]')!.focus()));
    await at("amount").pressSequentially("1,5");
    expect(await at("amount").inputValue()).toBe("1.5");
    expect(await page.locator(".pay").textContent()).toContain("No price");
    expect(await page.locator(".get").textContent()).not.toContain("$0");
  });

  test("what nobody lists is said and not counted", async () => {
    await open("sample=unlisted&open&fast");
    expect(await at("unlisted").textContent()).toBe("Also here: 2 things Ryme does not know. They have no price and are not counted. Anybody can send such a thing.");
  });

  test("a pasted amount is never more than was meant", async () => {
    await open("sample=full&open&fast");
    await toSwap("");
    await at("amount").fill("1,5");
    expect(await at("amount").inputValue()).toBe("1.5");
    await at("amount").fill("15 apples");
    expect(await at("amount").inputValue()).toBe("1.5");
  });

  test("a tap anywhere on the address card is for its field", async () => {
    await open("sample=full&open&fast");
    await at("coin-ETH").click();
    await at("coin-send").click();
    await at("address").waitFor();
    // The card has come to rest.
    await page.waitForTimeout(900);
    const card = (await page.locator(".card.to").boundingBox())!, isTyping = () => page.evaluate(() => document.activeElement?.getAttribute("data-testid"));
    for (const [x, y] of [[24, 24], [card.width / 2, card.height - 8]] as const) {
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.mouse.click(card.x + x, card.y + y);
      expect(await isTyping()).toBe("address");
    }
  });

  test("no link leads out of the app", async () => {
    await open("sample=full&open&fast");
    await at("settings").click();
    await page.getByText("rymewallet.com", { exact: true }).waitFor();
    // One to write to, and Telegram's terms have nothing against mail. A site is only named.
    expect(await page.locator("a").evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).href))).toEqual(["mailto:help@rymewallet.com"]);
    await at("copy-help").click();
    await expect.poll(() => at("copy-help").getAttribute("aria-label")).toBe("Copied");
  });

  test("home does not nag about the backup, receive says it once", async () => {
    await open("sample=not-backed-up&open&fast");
    await at("total").waitFor();
    expect(await page.getByText(/back(ed)? ?up/i).count()).toBe(0);
    await at("receive").click();
    await at("pick-BTC").click();
    expect(await at("backup-line").count()).toBe(1);
  });
});
