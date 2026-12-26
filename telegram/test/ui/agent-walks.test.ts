import { type Browser, type BrowserContext, type CDPSession, chromium, type Locator, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/** The chat under a finger: reading and typing while it writes, cards that are worked with, the chart and the yes. After AgentTests, SendCardTests and AgentSettingsTests.swift. */
let server: ViteDevServer, browser: Browser, context: BrowserContext | undefined, page: Page, url: string;
const trouble: string[] = [];

beforeAll(async () => {
  server = await serveSample();
  url = server.resolvedUrls!.local[0]!;
  browser = await chromium.launch();
  // The dev server compiles on the first visit. That wait belongs to no test.
  await open("price", "&fast");
  await at("price-card").waitFor({ timeout: 40_000 });
  await context!.close();
}, 80_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});
afterEach(async () => {
  await context?.close();
  expect(trouble.splice(0)).toEqual([]);
});

async function visit(query: string, size = { width: 390, height: 844 }): Promise<void> {
  context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
  page = await context.newPage();
  page.on("pageerror", (error) => trouble.push(error.message));
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}?${query}`);
}
const open = (words: string, more = "", state = "full") => visit(`sample=${state}&open&say=${encodeURIComponent(words)}${more}`);
/** In a hurry, with two sends that arrived: one of them to the address of every sample. */
const say = (words: string, more = "", state = "full") => open(words, `&fast&paid${more}`, state);

const at = (id: string) => page.getByTestId(id);
const says = (id: string, text: string | RegExp) => expect.poll(() => at(id).last().textContent()).toMatch(text);
const isOn = async (id: string) => (await at(id).count()) > 0 && (await at(id).last().isEnabled({ timeout: 1_000 }).catch(() => false));
const isReady = (id = "card-approve") => expect.poll(() => isOn(id)).toBe(true);
const isGone = (id: string) => expect.poll(() => at(id).count()).toBe(0);
const boxOf = async (some: Locator) => (await some.boundingBox())!;
const calls = (start: string) => page.evaluate((start) => (window as unknown as { ryme: { calls: string[] } }).ryme.calls.filter((call) => call.startsWith(start)), start);
const brain = () => page.evaluate(() => (window as unknown as { brain: string[] }).brain);
const tab = async () => void (await at("tab-agent").click());
const back = () => at("tg-back").click();
const pause = (milliseconds: number) => page.waitForTimeout(milliseconds);
/** Not to be approved, and the button says what is next. */
async function waits(title: string): Promise<void> {
  await expect.poll(() => page.locator("[data-testid=card-next], [data-testid=card-approve]").last().textContent()).toContain(title);
  expect(await isOn("card-approve")).toBe(false);
}
async function approve(): Promise<void> {
  await isReady();
  await at("card-approve").click();
}
const home = "0x52908400098527886E0F7030069857D2E4169EE7", other = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", unknown = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

type Spot = readonly [x: number, y: number];
let touch: CDPSession;
const send = (type: string, spots: readonly Spot[]) => touch.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: spots.map(([x, y], id) => ({ x, y, id })) });
/** One finger or two, from here to there, the way a hand does it. */
async function drag(from: readonly Spot[], to: readonly Spot[], { hold = 0, rest = 80, steps = 12 } = {}): Promise<void> {
  touch = await context!.newCDPSession(page);
  await send("touchStart", from);
  if (hold) await pause(hold);
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", from.map(([x, y], i) => [x + ((to[i]![0] - x) * step) / steps, y + ((to[i]![1] - y) * step) / steps]));
    await pause(12);
  }
  await pause(rest);
  await send("touchEnd", []);
}

describe("words", () => {
  test("what was asked goes to the top, the answer fills in below it, and nobody is pulled along", async () => {
    await open("long");
    const question = at("my-message");
    await at("answer").waitFor();
    await pause(900);
    const top = (await boxOf(question)).y;
    expect(top).toBeLessThan(170);
    await expect.poll(() => at("to-latest").isVisible()).toBe(true);
    expect((await boxOf(question)).y).toBeCloseTo(top, 0);
    await drag([[195, 500]], [[195, 380]]);
    const read = (await boxOf(question)).y;
    expect(read).toBeLessThan(top - 40);
    await pause(700);
    expect((await boxOf(question)).y).toBeCloseTo(read, 0);
    // To the end, and it stays there until a finger lands.
    await at("to-latest").click();
    await expect.poll(() => at("to-latest").isVisible()).toBe(false);
    await pause(1_200);
    expect([await at("to-latest").isVisible(), await at("chat-send").getAttribute("aria-label")]).toEqual([false, "Stop"]);
    await drag([[195, 300]], [[195, 460]]);
    await expect.poll(() => at("to-latest").isVisible()).toBe(true);
    await at("chat-send").click();
    await page.getByText("You stopped this.").waitFor();
  });

  test("coming back from another tab finds the same place, and the answer went on meanwhile", async () => {
    await visit("sample=full&open&fast&messages=20&say=markdown");
    await at("retry").waitFor();
    await pause(700);
    const question = at("my-message").last(), { y } = await boxOf(question);
    expect(y).toBeLessThan(170);
    await at("tab-wallet").click();
    await tab();
    expect((await boxOf(question)).y).toBeCloseTo(y, 0);
  });

  test("stop leaves what is typed, retry asks again, and an edit takes the question back", async () => {
    await open("long");
    await at("answer").waitFor();
    await at("composer").fill("Hello you");
    await at("chat-send").click();
    await page.getByText("You stopped this.").waitFor();
    expect(await at("composer").inputValue()).toBe("Hello you");
    await at("chat-send").click();
    await at("my-message").nth(1).waitFor();
    expect(await at("composer").evaluate((field) => field === document.activeElement)).toBe(false);
    await at("retry").click();
    await at("retry").waitFor();
    const bubble = await boxOf(at("my-message").last());
    await drag([[bubble.x + 20, bubble.y + 15]], [[bubble.x + 20, bubble.y + 15]], { hold: 500, steps: 1 });
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect.poll(() => at("my-message").count()).toBe(1);
    expect([await at("composer").inputValue(), await at("composer").evaluate((field) => field === document.activeElement)]).toEqual(["Hello you", true]);
    expect((await brain()).filter((line) => line.startsWith("rewind"))).toEqual(["rewind 1", "rewind 1"]);
  });

  test("code moves by itself, and a pull on the page brings the chats", async () => {
    await say("code");
    await at("retry").waitFor();
    const code = await boxOf(at("code")), y = code.y + code.height / 2;
    await drag([[300, y]], [[60, y]]);
    expect(await at("code").evaluate((element) => element.scrollLeft)).toBeGreaterThan(50);
    await drag([[60, y]], [[340, y]]);
    expect(await at("chats-away").count()).toBe(0);
    await drag([[90, 600]], [[340, 600]]);
    await at("chats-away").waitFor();
    await back();
    await isGone("chats-away");
  });

  test("strangers' words stay words, and break nothing", async () => {
    await say("hostile");
    await at("news-card").waitFor({ timeout: 40_000 });
    const found = await page.evaluate(() => ({
      title: document.title, links: document.querySelectorAll(".agent a, .agent img:not(.coin-icon), .agent script, .agent iframe").length, wide: document.documentElement.scrollWidth - innerWidth,
      cards: [...document.querySelectorAll(".talk-card")].every((card) => card.scrollWidth <= card.clientWidth + 1 && card.getBoundingClientRect().height < 1_600),
    }));
    expect(found).toEqual({ title: expect.not.stringContaining("broken"), links: 0, wide: 0, cards: true });
    await at("chat-send").waitFor();
  });

  test("a secret is nowhere on the page a moment after it was sent", async () => {
    await say("gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor");
    await says("my-message", /taken out/);
    expect(await page.locator("#root").innerHTML()).not.toMatch(/velvet|anchor/);
    expect(await at("chat-title").textContent()).toBe("(a seed phrase, taken out)");
  });
});

describe("a swap card", () => {
  test("is typed into, turned around, read and approved, and stays in the chat", async () => {
    await say("swap");
    await isReady();
    const before = await at("card-get").getAttribute("data-said");
    await at("amount").focus();
    await at("amount-25").click();
    expect(await at("amount").evaluate((field) => field === document.activeElement)).toBe(true);
    expect(await at("composer").count()).toBe(0);
    await at("amount-done").click();
    await at("composer").waitFor();
    await isReady();
    expect(await at("card-get").getAttribute("data-said")).not.toBe(before);
    await at("card-flip").click();
    await expect.poll(() => at("card-get").getAttribute("data-said")).toMatch(/SOL$/);
    await isReady();
    await at("card-more").click();
    await page.getByText("You'll get at least").waitFor();
    await approve();
    await says("move-progress", /In your balance now/);
    expect([await at("retry").count(), (await calls("swap:")).length, await brain()]).toEqual([0, 1, expect.arrayContaining(["noted approved", "changed swap"])]);
    await page.locator(".talk-progress-line").click();
    await at("outcome").waitFor();
  });

  test("is turned down, and nothing beside it works while the face is asked for", async () => {
    await say("swap");
    await isReady();
    await at("card-no").click();
    await at("card-declined").waitFor();
    await at("retry").waitFor();
    await context!.close();
    await open("swap", "", "face-slow");
    await expect.poll(() => isOn("card-approve"), { timeout: 40_000 }).toBe(true);
    await at("card-approve").click();
    await expect.poll(() => at("card-no").isDisabled()).toBe(true);
    expect([await at("retry").count(), await at("card-flip").isDisabled()]).toEqual([0, true]);
    // Another amount calls it off.
    await at("amount").fill("1");
    await expect.poll(() => calls("approval:aborted").then(({ length }) => length)).toBe(1);
    expect(await calls("swap:")).toEqual([]);
  });

  test("is closed by a newer one, and only one of them can be approved", async () => {
    await say("swap");
    await isReady();
    await at("composer").fill("make it 2");
    await at("chat-send").click();
    await at("card-replaced").waitFor();
    await at("retry").waitFor();
    await pause(700);
    expect((await boxOf(at("my-message").nth(1))).y).toBeLessThan(170);
    expect([await at("swap-card").count(), await at("card-approve").count()]).toEqual([1, 1]);
    await at("composer").fill("also some bitcoin");
    await at("chat-send").click();
    await at("swap-card").nth(1).waitFor();
    await at("retry").waitFor();
    expect(await at("card-replaced").count()).toBe(1);
  });

  test("takes the password when the face says no", async () => {
    await say("swap", "", "refused");
    await approve();
    await at("password").fill("plain sample");
    await at("password-approve").click();
    await at("move-progress").waitFor();
  });

  test.each([
    ["refunded", "move-story", "is back in your balance", "move-again"], ["never-left", "move-story", "never left your balance", "move-again"], ["held", "move-story", "could not finish this swap", ""], ["checking", "move-progress", "Approved. Handing it over", ""],
    ["still-checking", "card-trouble", "This one was not sent", ""], ["moved", "card-trouble", "The price got worse: it was", "card-approve"], ["costly", "card-trouble", "A bigger amount loses less", ""], ["last-may-have-gone", "card-trouble", "may have gone through after all", "card-renew"],
  ])("ends %s, and says about the money first", async (state, id, text, next) => {
    await say("swap", "", state);
    if (state !== "costly") await approve();
    await says(id, new RegExp(text));
    if (!next) return;
    await isReady(next);
    await at(next).click();
    if (state === "last-may-have-gone") {
      // Sent to look at it first. After that the button tries again.
      expect(await at("tab-activity").getAttribute("aria-current")).toBe("page");
      await tab();
      await says("card-renew", /Try again/);
      return;
    }
    if (state === "moved") return says("move-progress", /In your balance/);
    await isReady();
  });

  test("asks for what is open: the coin to get, or the amount", async () => {
    await say("swap without coin");
    await waits("Pick a coin");
    await at("card-coin-eth").click();
    await isReady();
    await at("card-coin").click();
    await at("card-coin-sol").click();
    await expect.poll(() => at("card-get").getAttribute("data-said")).toMatch(/SOL$/);
    await approve();
    await says("move-progress", /In your balance/);
    await context!.close();
    await say("swap without amount");
    await waits("Enter an amount");
    await at("card-next").click();
    expect(await at("amount").evaluate((field) => field === document.activeElement)).toBe(true);
    await at("amount").fill("50");
    await at("amount-done").click();
    await isReady();
  });
});

describe("a send card", () => {
  test("shows the whole address, and whether this phone has ever sent there", async () => {
    await say("send");
    await isReady();
    expect(await at("card-address").getAttribute("data-address")).toBe("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    expect((await at("card-address").locator("span").allTextContents()).join("")).toBe("7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
    await says("card-final", /First time sending here\. A send can't be undone/);
    await approve();
    await says("move-progress", /Arrived at 7xKXtg/);
  });

  test("the coin is picked, and another coin is another amount", async () => {
    await say("send without coin");
    await waits("Pick a coin");
    expect(await at("card-address").getAttribute("data-address")).toBe(home);
    await at("card-coin-usdc").click();
    await isReady();
    expect([await at("amount").inputValue(), await at("card-final").count()]).toEqual(["25", 0]);
    await says("card-known", /can't be undone/);
    await at("card-coin").click();
    await waits("Pick a coin");
    await at("card-coin-eth").click();
    await waits("Enter an amount");
    await at("amount").fill("0.1");
    await at("amount-done").click();
    await approve();
    await says("move-progress", /Arrived at/);
  });

  test("the amount is typed, and too much is said", async () => {
    await say("send without amount");
    await at("card-next").click();
    await at("amount").fill("5000");
    await waits("Not enough USDC");
    await at("amount").fill("30");
    await at("amount-done").click();
    await approve();
    await says("move-progress", /Arrived at/);
  });

  test("who gets it is tapped or typed, and somebody new is said", async () => {
    await say("send without address");
    await waits("Add an address");
    await at("card-offer-0x5290").click();
    expect(await at("card-address").getAttribute("data-address")).toBe(home);
    await says("card-network", /Base/);
    await isReady();
    await at("card-clear").click();
    await waits("Add an address");
    await at("card-next").click();
    await page.keyboard.type("0x5aAe");
    await says("card-address-note", /does not know that kind of address/);
    await waits("Check the address");
    expect(await at("composer").count()).toBe(0);
    await page.keyboard.type(unknown.slice(6));
    await page.keyboard.press("Enter");
    await expect.poll(() => at("card-address").getAttribute("data-address")).toBe(unknown);
    await says("card-final", /First time sending here/);
    await approve();
    await says("move-progress", /Arrived at/);
  });

  test("the network is picked, and the one from before is only marked", async () => {
    await say("send without network");
    await waits("Pick a network");
    expect([await at("card-network-base").textContent(), await at("card-network-arb").textContent()]).toEqual(["BaseUsed before", "Arbitrum"]);
    await at("card-network-arb").click();
    await says("card-network", /Arbitrum/);
    await isReady();
    await at("card-network").click();
    await waits("Pick a network");
    await at("card-network-base").click();
    await says("card-network", /Base/);
    await approve();
    await says("move-progress", /Arrived at/);
  });

  test("with nothing on it asks from the top, one thing at a time", async () => {
    await say("send without anything");
    await waits("Pick a coin");
    await at("card-more-coins").click();
    await at("card-coin-near").click();
    await waits("Enter an amount");
    await at("card-coin").click();
    await at("card-coin-usdc").click();
    await at("amount").fill("25");
    await at("amount-done").click();
    await waits("Add an address");
    await at("card-offer-0xfB69").click();
    await waits("Pick a network");
    await at("card-network-arb").click();
    await approve();
    await says("move-progress", new RegExp(`Arrived at ${other.slice(0, 6)}`));
    expect(await calls("send:")).toHaveLength(1);
  });

  test("that can't go there is no dead end, and one that imitates somebody goes nowhere", async () => {
    await say("misfit");
    await says("card-address-note", /Bitcoin can't go to this address\. It is on the Solana network/);
    await waits("Check the address");
    await at("card-coin").click();
    expect(await at("card-coin-btc").count()).toBe(0);
    await at("card-coin-sol").click();
    await waits("Enter an amount");
    await at("amount").fill("1");
    await at("amount-done").click();
    await approve();
    await says("move-progress", /Arrived at/);
    await context!.close();
    await say("lookalike");
    await says("card-address-note", /known scam/);
    await waits("Check the address");
    expect(await calls("quote:")).toEqual([]);
  });

  test("says when there is nothing to send, when it goes as two, and when its price ran out", async () => {
    await say("send without coin", "", "empty");
    await says("card-no-coins", /You have no coins to send yet/);
    await at("card-receive").click();
    await at("pick-BTC").waitFor();
    await context!.close();
    await say("send", "", "two-payments");
    await isReady();
    await at("card-more").click();
    await page.getByText("It goes as 2 payments").waitFor();
    await context!.close();
    await say("send", "&short-prices");
    await at("card-renew").waitFor();
    await at("card-renew").click();
    await isReady();
  });

  test("goes only to people they paid, where their settings say so", async () => {
    await say("send");
    await isReady();
    await at("tab-wallet").click();
    await at("settings").click();
    await at("settings-agent").click();
    await at("agent-limits").click();
    await at("agent-paid-before").check();
    await back();
    await back();
    await tab();
    await says("card-address-note", /only people you've paid before/);
    expect(await at("card-approve").isEnabled()).toBe(false);
  });
});

describe("the other cards", () => {
  test("receive: the network is asked, the address copies, and what comes is said", async () => {
    await say("receive", "", "arrived");
    await at("card-network-base").click();
    await says("move-progress", /In your balance/);
    await at("card-renew").waitFor();
    await context!.close();
    await say("receive");
    await at("card-network-base").click();
    await at("card-copy").click();
    await says("card-copy", /Copied/);
    await at("card-network").click();
    await at("card-network-near").click();
    await says("card-network", /NEAR/);
    await at("card-copy").waitFor();
  });

  test("receive: a network that is paused is said over the address, and the button doesn't ask for more", async () => {
    await say("receive usdt", "", "paused");
    await at("card-network-ton").click();
    await says("card-paused", /TON is paused on NEAR Intents right now\. Send nothing to this address until it is back\./);
    expect(await at("card-copy").getAttribute("class")).toContain("white");
    await at("card-network").click();
    await at("card-network-eth").click();
    await says("card-network", /Ethereum/);
    await at("card-copy").waitFor();
    expect([await at("card-paused").count(), await at("card-copy").getAttribute("class")]).toEqual([0, expect.stringContaining("yellow")]);
  });

  test("cards from before the app was closed say what became of them, and offer no approval by themselves", async () => {
    await visit("sample=full&open&fast&saved");
    await tab();
    await at("chats").click();
    await page.getByRole("button", { name: "Buy ETH for $900", exact: true }).click();
    await at("card-renew").waitFor();
    expect(await at("card-renew").evaluate((button) => button.getBoundingClientRect().bottom < innerHeight)).toBe(true);
    expect([await at("card-approve").count(), await at("past-move").count(), await calls("quote:")]).toEqual([0, 3, []]);
    expect(await at("past-move").allTextContents()).toEqual([expect.stringContaining("In your balance now"), "Okay, left as it is.", "This one didn't go through. Activity shows where your money is."]);
    await at("card-renew").click();
    await isReady();
  });

  test("balance: a coin opens on the wallet's own page", async () => {
    await say("balance");
    await at("card-coin-btc").click();
    expect(await at("tab-wallet").getAttribute("aria-current")).toBe("page");
    await at("coin-swap").waitFor();
  });

  test("stories and news: everything copies, and nothing leads away", async () => {
    await say("story");
    await says("story-sentence", /Swapped 1,200 USDC/);
    await at("card-fold").click();
    await page.getByRole("button", { name: /^Transaction, 0x88df/ }).click();
    expect(await page.locator(".agent a").count()).toBe(0);
    await context!.close();
    await say("news");
    await at("news-item").first().click();
    await page.getByText("Eleven funds bought more").waitFor();
    expect(await page.locator(".agent a").count()).toBe(0);
  });
});

describe("the chart", () => {
  const place = async () => ((await at("candles").last().getAttribute("aria-valuetext")) ?? "").split(". ")[0]!;

  test("pans, zooms, holds a candle, and goes back with two taps, while the page stays", async () => {
    await say("draw");
    await at("retry").waitFor();
    await pause(800);
    const start = await place(), { x, y, height } = await boxOf(at("candles")), middle = y + height / 2, asked = (await boxOf(at("my-message"))).y;
    expect(start).toMatch(/^From /);
    await drag([[x + 60, middle]], [[x + 220, middle]]);
    await expect.poll(place).not.toBe(start);
    await pause(900);
    const panned = await place();
    expect(await at("chats-away").count()).toBe(0);
    await drag([[x + 120, middle], [x + 160, middle]], [[x + 60, middle], [x + 230, middle]]);
    await expect.poll(place).not.toBe(panned);
    await pause(500);
    const zoomed = await place();
    expect((await boxOf(at("my-message"))).y).toBeCloseTo(asked, 0);

    touch = await context!.newCDPSession(page);
    await send("touchStart", [[x + 100, middle]]);
    await at("held-candle").waitFor();
    const held = await at("held-candle").textContent();
    // Also up and down, and the page does not go along.
    for (const step of [1, 2, 3, 4, 5, 6]) await send("touchMove", [[x + 100 + step * 12, middle - step * 8]]);
    await expect.poll(() => at("held-candle").textContent()).not.toBe(held);
    await send("touchEnd", []);
    await isGone("held-candle");
    expect([await place(), (await boxOf(at("my-message"))).y]).toEqual([zoomed, expect.closeTo(asked, 0)]);

    await page.touchscreen.tap(x + 100, middle);
    await page.touchscreen.tap(x + 100, middle);
    await expect.poll(place).toBe(start);
  });

  test("goes full screen with the same part in sight, and its marks have their reasons", async () => {
    await say("draw");
    await at("retry").waitFor();
    await page.getByLabel("1 day", { exact: true }).check({ force: true });
    await expect.poll(() => at("candles").getAttribute("aria-label")).toBe("Bitcoin candles, 1D");
    await at("card-expand").click();
    await at("chart-full").waitFor();
    await pause(700);
    expect((await boxOf(at("candles"))).height).toBeGreaterThan(400);
    await at("chart-why").click();
    await page.getByText("Buyers stepped in").last().waitFor();
    await back();
    await isGone("chart-full");
    await at("chart-card").waitFor();
  });

  test("lets the chat scroll from on top of it, and brings older candles", async () => {
    await say("draw");
    await at("retry").waitFor();
    const { x, y, height } = await boxOf(at("candles")), middle = y + height / 2;
    for (let i = 0; i < 9; i += 1) await drag([[x + 20, middle]], [[x + 300, middle]], { rest: 0, steps: 5 });
    await pause(600);
    const early = await place();
    for (let i = 0; i < 9; i += 1) await drag([[x + 20, middle]], [[x + 300, middle]], { rest: 0, steps: 5 });
    await expect.poll(place).not.toBe(early);
    await at("composer").fill("explain");
    await at("chat-send").click();
    await at("to-latest").waitFor();
    await at("talk").evaluate((talk) => (talk.scrollTop = 0));
    const before = await boxOf(at("candles"));
    await drag([[x + 100, before.y + 150]], [[x + 105, before.y - 20]]);
    expect((await boxOf(at("candles"))).y).toBeLessThan(before.y - 60);
  });

  test("says so when there are no candles", async () => {
    await say("chart", "&candles=none");
    await at("candles-retry").waitFor();
  });
});

describe("the yes, and what the agent may do", () => {
  test("comes before the first word, and nothing was said until then", async () => {
    await say("price", "&ask-first");
    await at("agent-consent").waitFor();
    await pause(500);
    expect([await at("my-message").count(), await at("composer").count(), await at("idea-0").count(), await brain()]).toEqual([0, 0, 0, []]);
    expect(await at("agent-consent").textContent()).toContain("Most lookups go through Ryme's server, which only counts them. NEAR, TON, Hyperliquid and charts go straight from this");
    await at("chats").click();
    await page.getByRole("button", { name: "What is Zcash?", exact: true }).click();
    await at("my-message").waitFor();
    expect([await at("composer").count(), await at("retry").count()]).toEqual([0, 0]);
    await at("agent-turn-on").click();
    await at("agent-agree").click();
    await at("composer").waitFor();
    await at("idea-0").click();
    await at("retry").waitFor();
    await at("new-chat").click();
    await at("composer").waitFor();
    expect(await at("agent-consent").count()).toBe(0);
  });

  test("the field's room is there before the yes, so the page moves once and not twice", async () => {
    await say("price", "&ask-first");
    await at("agent-consent").waitFor();
    const room = await boxOf(page.locator(".agent-new-room")), held = await boxOf(at("field-room"));
    await at("agent-agree").click();
    await at("composer").waitFor();
    await isGone("field-room");
    const field = await boxOf(page.locator(".agent-composer"));
    expect([field.y, field.height]).toEqual([held.y, held.height]);
    expect((await boxOf(page.locator(".agent-new-room"))).height).toBe(room.height);
  });

  test("the settings button beside New chat opens Settings at the agent's part, and Back goes to the rest of Settings", async () => {
    await visit("sample=full&open&fast");
    await tab();
    await at("composer").waitFor();
    const [chats, fresh, gear, title] = await Promise.all([boxOf(at("chats")), boxOf(at("new-chat")), boxOf(at("agent-settings")), boxOf(at("chat-title"))]);
    // Top right, beside New chat, as far from the edge as Chats on the left, and the title still in the middle.
    expect([gear.x > fresh.x, Math.abs(gear.y - fresh.y) < 1, 390 - gear.x - gear.width]).toEqual([true, true, chats.x]);
    expect(Math.abs(title.x + title.width / 2 - 195)).toBeLessThan(1);
    await at("agent-settings").click();
    await at("agent-limits").waitFor();
    expect(await at("agent-on").isChecked()).toBe(true);
    await back();
    await at("settings-agent").waitFor();
    await back();
    await isGone("settings-agent");
    await at("composer").waitFor();
  });

  test("is taken back in Settings, and limits stay as they were set", async () => {
    await visit("sample=full&open&fast");
    await at("settings").click();
    await at("settings-agent").click();
    await at("agent-swaps").uncheck({ force: true });
    await at("agent-limits").click();
    // As on iPhone: $10 a move to start with, and these four to pick from.
    expect(await page.locator(".agent-most .segment").allInnerTexts()).toEqual(["No limit", "$10", "$100", "$1,000"]);
    expect(await page.getByLabel("$10 at most").isChecked()).toBe(true);
    await page.locator(".agent-most").getByText("$100", { exact: true }).click();
    await back();
    await at("settings-agent").click();
    expect([await at("agent-swaps").isChecked(), await at("agent-sends").isChecked()]).toEqual([false, true]);
    await at("agent-limits").click();
    // The page from before is still on its way out.
    await expect.poll(() => page.getByLabel("$100 at most").count()).toBe(1);
    expect(await page.getByLabel("$100 at most").isChecked()).toBe(true);
    await at("agent-on").uncheck({ force: true });
    await isGone("agent-swaps");
    await isGone("agent-limits");
    await back();
    await back();
    await tab();
    await at("agent-consent").waitFor();
    expect(await at("composer").count()).toBe(0);
  });

  test("what it remembers goes line by line, and all chats at once, in sight", async () => {
    await visit("sample=full&open&fast", { width: 375, height: 667 });
    await at("settings").click();
    await at("settings-agent").click();
    await at("agent-facts").click();
    expect(await at("agent-fact").count()).toBe(2);
    for (const left of [1, 0]) {
      await at("agent-forget").first().click();
      await expect.poll(() => at("agent-fact").count()).toBe(left);
    }
    await at("agent-no-facts").waitFor();
    await at("agent-delete").click();
    await pause(800);
    expect((await boxOf(at("agent-delete-sure"))).y).toBeLessThan(667 - 60);
    await at("agent-delete-sure").click();
    await says("agent-delete-note", /no chats/);
    await back();
    await back();
    await tab();
    await at("chats").click();
    await page.getByText("Your chats will be here.").waitFor();
  });

  test("chats are named, pinned, found and deleted, with a way back", async () => {
    await visit("sample=full&open&fast");
    await tab();
    await at("chats").click();
    await pause(700);
    const hold = async (name: string) => {
      const { x, y } = await boxOf(page.getByRole("button", { name, exact: true }));
      await drag([[x + 40, y + 20]], [[x + 40, y + 20]], { hold: 450, steps: 1 });
    }, rows = () => at("chat-row").allTextContents();
    await hold("What is Zcash?");
    await page.getByRole("menuitem", { name: "Pin" }).click();
    await expect.poll(rows).toEqual(["Monthly ETH plan", "What is Zcash?", "Why did ETH drop?", "Moving USDC to Base", "Safest way to keep my seed phrase"]);
    await hold("What is Zcash?");
    await page.getByRole("menuitem", { name: "Rename" }).click();
    await at("chat-name").fill("Zcash");
    await page.keyboard.press("Enter");
    await expect.poll(rows).toContain("Zcash");
    await hold("Zcash");
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await expect.poll(rows).not.toContain("Zcash");
    await at("undo-delete").click();
    await expect.poll(rows).toContain("Zcash");
    await at("chat-search").fill("páper");
    await expect.poll(rows).toEqual(["Safest way to keep my seed phrase"]);
    expect(await brain()).toEqual(expect.arrayContaining(["keep - true", "keep Zcash true"]));
  });

  test("a log out takes the yes and the chats along", async () => {
    await visit("sample=full&open&fast");
    await tab();
    await at("tab-wallet").click();
    await at("settings").click();
    await at("settings-log").click();
    await at("log-out").click();
    await at("password").fill("plain sample");
    await at("log-out-approve").click();
    await at("create").waitFor();
    expect((await brain()).at(-1)).toBe("forget everything");
  });
});

test("with Reduce Motion nothing travels, and everything still works", async () => {
  await visit("sample=full&open&fast");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tab();
  await at("idea-2").click();
  await isReady();
  await at("card-more").click();
  const moving = await page.evaluate(() => document.getAnimations().filter((one) => (one.effect as KeyframeEffect).getKeyframes().some((frame) => "transform" in frame && frame.transform !== "none")).length);
  expect(moving).toBe(0);
  await approve();
  await says("move-progress", /In your balance/);
});

describe("swiping between the pages", () => {
  const shown = async () => (await page.locator("[data-testid^=tab-][aria-current=page]").getAttribute("data-testid"))!.slice(4);
  const swipe = (by: number, { x = 195, y = 420 } = {}) => drag([[x, y]], [[x + by, y]]);

  test("goes to the page beside, in the bar's order, and the agent's right is its list of chats", async () => {
    await visit("sample=full&open&fast");
    await at("total").waitFor();
    // Telegram's own swipe down, which closes the app, is off from the start.
    expect(await page.evaluate(() => (window as unknown as { ryme: { guards: string[] } }).ryme.guards)).toContain("swipes off");
    await swipe(160);
    expect(await shown()).toBe("wallet");
    for (const tab of ["agent", "activity", "points", "points"]) {
      await swipe(-160, { x: 300 });
      await expect.poll(shown).toBe(tab);
    }
    await swipe(160);
    await expect.poll(shown).toBe("activity");
    await swipe(160);
    await expect.poll(shown).toBe("agent");
    // To the right is the list of chats, and from there to the left is the chat again.
    await swipe(160, { x: 100 });
    await expect.poll(() => at("chats-away").count()).toBe(1);
    expect(await shown()).toBe("agent");
    await swipe(-160, { x: 300 });
    await isGone("chats-away");
    expect(await shown()).toBe("agent");
    // A short throw is enough, and a short slow pull is not.
    await drag([[300, 420]], [[250, 420]], { steps: 3, rest: 0 });
    await expect.poll(shown).toBe("activity");
    await drag([[100, 420]], [[150, 420]], { steps: 12, rest: 200 });
    expect(await shown()).toBe("activity");
  });

  test("leaves Telegram's left edge alone, goes nowhere down the page, and not while typing", async () => {
    await visit("sample=full&open&fast");
    await at("tab-activity").click();
    await at("activity-row").first().waitFor();
    await swipe(200, { x: 12 });
    await swipe(40, { x: 195, y: 300 }).then(() => drag([[195, 300]], [[215, 600]]));
    expect(await shown()).toBe("activity");
    await at("activity-look").click();
    await swipe(160);
    await pause(300);
    expect(await shown()).toBe("activity");
  });

  test("what is under the finger comes first: a card slides, and a coin's page stays", async () => {
    await visit("sample=moves&open&fast");
    await at("move").nth(2).waitFor();
    await pause(700);
    const card = await boxOf(at("move").first());
    await swipe(-160, { x: card.x + 200, y: card.y + 30 });
    await expect.poll(() => at("move").count()).toBe(2);
    expect(await shown()).toBe("wallet");
    await at("coin-ETH").click();
    await at("chart").waitFor();
    await swipe(-160, { x: 300, y: 150 });
    await pause(300);
    expect([await shown(), await at("chart").isVisible()]).toEqual(["wallet", true]);
  });
});
