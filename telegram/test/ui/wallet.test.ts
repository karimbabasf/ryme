import { type Browser, chromium, type Page } from "playwright";
import type { ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { serveSample } from "./serve";

/** What came from the iPhone on 2026-12-20, in the browser: points and the yes to them, the fee, and the pages that changed. */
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

async function open(query: string, size = { width: 390, height: 844 }): Promise<void> {
  page = await browser.newPage({ viewport: size });
  page.on("pageerror", (error) => trouble.push(error.message));
  page.on("console", (message) => message.type() === "error" && trouble.push(message.text()));
  page.setDefaultTimeout(15_000);
  await page.goto(`${url}?${query}`);
}
const at = (id: string) => page.getByTestId(id);
const text = (id: string) => at(id).innerText();
const calls = async (start: string) => (await page.evaluate(() => (window as unknown as { ryme: { calls: string[] } }).ryme.calls)).filter((call) => call.startsWith(start));
const says = (id: string) => expect.poll(() => text(id));
const small = { width: 375, height: 667 };
const password = "gentle ripple canvas";

async function toPoints(query: string): Promise<void> {
  await open(query);
  await at("tab-points").click();
  await at("points").waitFor();
}
/** From the first page to the page of risks. */
async function toRisks(): Promise<void> {
  await at("create").click();
  await at("next").click();
  await at("new-password").fill(password);
  await at("new-password-again").fill(password);
  await at("next").click();
  await at("agree").waitFor({ state: "attached" });
}

describe("the yes to points", () => {
  test("is a box that is not ticked, on the page that says what it is to", async () => {
    await open("sample=new&fast");
    await toRisks();
    await page.getByRole("heading", { name: "Four things to know" }).waitFor();
    expect(await page.locator(".risks li").allInnerTexts()).toEqual(expect.arrayContaining([expect.stringContaining("Ryme's server sees your address")]));
    expect([await at("agree").isChecked(), await at("make").isEnabled()]).toEqual([false, false]);
    expect(await calls("points")).toEqual([]);
    await at("agree").check({ force: true });
    await at("make").click();
    await at("tab-points").click();
    await expect.poll(() => calls("points")).toEqual(["points:hello", "points:visit"]);
    expect(await calls("opening")).toEqual(["opening"]);
    await says("points-balance").toContain("0");
    await says("nothing-to-claim").toContain("It fills by itself. The first 0.01 is ready in");
  });

  test("is not asked for where nobody counts, and then nothing is sent", async () => {
    await open("sample=new&fast&points=closed");
    await toRisks();
    await page.getByRole("heading", { name: "Three things to know" }).waitFor();
    await at("agree").check({ force: true });
    await at("make").click();
    await at("tab-points").click();
    await says("points-note").toContain("Opening soon");
    expect([await calls("points"), await calls("opening")]).toEqual([[], []]);
    await at("tab-wallet").click();
    await at("settings").click();
    await at("settings-backup").waitFor();
    expect(await at("settings-points").count()).toBe(0);
  });

  test("of a wallet from before is Start earning, with the same words", async () => {
    await toPoints("sample=full&open&fast&points=unasked");
    await says("points-note").toContain("It sees your public address, what moves in and out and which Telegram account asks, never your seed phrase or chats.");
    expect(await calls("points")).toEqual([]);
    await at("points-start").click();
    await expect.poll(() => calls("points")).toEqual(["points:visit"]);
    await at("drip").waitFor();
  });

  test("can be taken back in Settings, and off is off", async () => {
    await toPoints("sample=full&open&fast");
    await at("claim").waitFor();
    await at("tab-wallet").click();
    await at("settings").click();
    expect(await at("settings-points").isChecked()).toBe(true);
    await at("settings-points").click();
    expect(await page.locator(".switch-card").innerText()).toContain("Off. Nothing is sent, and what was counted waits for you.");
    const asked = (await calls("points")).length;
    await at("tg-back").click();
    await at("tab-points").click();
    await says("points-note").toContain("Earn points");
    expect(await calls("points")).toHaveLength(asked);
    expect(await at("drip").count()).toBe(0);
  });
});

describe("the points page", () => {
  test("claims on the server first, and then shows the new number", async () => {
    await toPoints("sample=full&open&fast");
    await says("points-balance").toContain("12.33 points");
    await says("drip").toContain("From swaps and tasks");
    const first = await text("drip");
    expect(first).toMatch(/0\.25\d{3} of 0\.33333[\s\S]*Full in 6 h[\s\S]*\+10\.33/);
    // It runs while the page is open, by the server's numbers.
    await expect.poll(() => text("drip")).not.toBe(first);
    expect(await text("claim")).toContain("Claim 10.58");
    await at("claim").click();
    await says("points-balance").toContain("22.91 points");
    expect(await calls("points")).toEqual(["points:visit", "points:claim"]);
    await expect.poll(() => at("nothing-to-claim").getAttribute("aria-hidden")).toBe("false");
    expect(await text("nothing-to-claim")).toBe("All claimed. Come back in a day for 0.33 more.");
    expect(await at("drip").innerText()).toMatch(/0\.0000\d of 0\.33333/);
  });

  test("a claim nobody answered changes no number", async () => {
    await toPoints("sample=full&open&fast&points=dropped");
    await at("claim").click();
    await says("points-trouble").toContain("No connection. Your points keep filling.");
    expect(await text("points-balance")).toContain("12.33 points");
    await at("points-again").click();
    await at("claim").waitFor();
  });

  test("three ways on top, the rest behind one line, and a checked one that is done stays where it is", async () => {
    await toPoints("sample=full&open&fast");
    const rows = () => page.locator(".points-earn .earn-title").allInnerTexts();
    await at("check-send").waitFor();
    const before = ["Every dollar you swap", "Send $10 to another network", "Swap into 3 different coins", "Claim 7 times in 2 weeks"];
    expect(await rows()).toEqual(before);
    expect(await page.locator(".earn-note").first().innerText()).toBe("$227.68 so far");
    await at("check-send").click();
    await expect.poll(() => at("task-send").innerText()).toContain("Done");
    // Done, it still opens what counted for it.
    expect([await rows(), await at("check-send").count(), await at("task-send").isDisabled()]).toEqual([before, 0, false]);
    // A count of nothing new is said as well.
    await at("check-coins").click();
    await expect.poll(() => calls("points:check")).toHaveLength(2);
    expect(await at("task-coins").innerText()).toContain("2 of 3");
    await at("more-tasks").click();
    // What can still be done before what is done.
    await expect.poll(rows).toEqual([...before, "Swap in 4 different weeks", "Hold $25 for 30 days", "Swap $500 in total", "Receive your first $5", "Swap your first $5"]);
    await at("rules").click();
    await page.getByText("Points are not money, and Ryme promises nothing for them.").waitFor();
  });

  test("each trouble has its words, and only what helps to tap", async () => {
    for (const [points, words, button] of [
      ["offline", "No connection", "points-again"], ["refused", "Can't count right now", "points-again"], ["tomorrow", "Try again tomorrow", null], ["locked", "Your password, once", "points-password"],
    ] as const) {
      await toPoints(`sample=full&open&fast&points=${points}`);
      await says("points-note").toContain(words);
      expect(await page.locator(".points-foot button").evaluateAll((all) => all.map((one) => one.dataset.testid))).toEqual(button ? [button] : []);
      await page.close();
    }
  });

  test("the password, once, where only a face has opened the wallet", async () => {
    await toPoints("sample=full&open&fast&points=locked");
    await at("points-password").click();
    await at("password").fill("wrong one");
    await at("password-approve").click();
    await says("password-problem").toContain("That password is not right.");
    await at("password").fill("plain sample");
    await at("password-approve").click();
    await at("claim").waitFor();
    await says("points-balance").toContain("12.33 points");
  });
});

describe("pages that changed", () => {
  test("a swap says what Ryme takes, by its own quote, and GRAM pays nothing", async () => {
    await open("sample=full&open&fast");
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("1");
    await expect.poll(() => at("approve").isEnabled()).toBe(true);
    expect(await text("approve")).toBe("Swap");
    expect(await at("approve").getAttribute("aria-description")).toBe("Asks for Face ID");
    await at("details").click();
    const facts = () => page.locator(".details .facts dt").allInnerTexts();
    expect(await facts()).toEqual(["Price may slip", "You'll get at least", "Rate", "Ryme's fee, 0.25%", "Swap service", "Time"]);
    const dollars = async (id: string) => Number((await text(id)).replace(/[$,]/g, ""));
    const worth = Number((await page.locator(".pay .card-worth").innerText()).replace(/[$,]/g, ""));
    expect(await dollars("ryme-fee")).toBeCloseTo(worth * 0.0025, 1);
    await at("get-coin").click();
    await at("search").fill("gram");
    await at("pick-GRAM").click();
    await expect.poll(facts).toEqual(["Price may slip", "You'll get at least", "Rate", "Fee", "Time"]);
  });

  test("the warning stands over the code, also on a small phone, and NEAR says the least to send", async () => {
    for (const size of [small, { width: 390, height: 844 }]) {
      await open("sample=full&open&fast", size);
      await at("receive").click();
      await at("pick-NEAR").click();
      await at("deposit-rules").waitFor();
      const [rules, code, foot] = await Promise.all([at("deposit-rules").boundingBox(), page.locator(".qr-tile").boundingBox(), at("copy").boundingBox()]);
      expect(rules!.y + rules!.height).toBeLessThanOrEqual(code!.y);
      expect(rules!.y + rules!.height).toBeLessThan(foot!.y);
      expect(await text("deposit-rules")).toMatch(/^Send only NEAR on NEAR, at least 0\.17 NEAR \(\$[\d.]+\)\. Coins sent on another network are lost\.$/);
      await page.close();
    }
  });

  test("what loses money at a one-time address is in sight beside Copy, on the smallest phone and a Mac, before a wallet is backed up", async () => {
    for (const [query, size, coin] of [["", small, "USDC"], ["", small, "BTC"], ["", { width: 390, height: 844 }, "USDC"], ["&platform=macos", { width: 400, height: 580 }, "USDC"], ["", small, "XLM"]] as const) {
      await open(`sample=not-backed-up&open&fast${query}`, size);
      await at("receive").click();
      await at(`pick-${coin}`).click();
      if (coin === "USDC") await at("network-base").click();
      await at("deposit-life").waitFor();
      const rules = await text("deposit-rules"), hasMemo = (await at("memo").count()) > 0;
      for (const words of ["at least", "once, before", "on another network are lost"]) expect(rules).toContain(words);
      // One that can't leave again says so first. The memo is half of its address, so that comes before anything.
      expect(rules.startsWith("You can swap XLM here, but not send it out yet.")).toBe(coin === "XLM");
      const [said, line] = await Promise.all([at(hasMemo ? "swaps-only" : "deposit-life").boundingBox(), at("watching").boundingBox()]);
      expect(said!.y + said!.height, `${coin} at ${size.width}`).toBeLessThanOrEqual(line!.y);
      await page.close();
    }
  });

  test("Share sends what the page says, and not a bare address", async () => {
    await page?.close();
    page = await browser.newPage({ viewport: small });
    await page.addInitScript(() => void (navigator.share = async (what) => void Object.assign(window, { shared: what?.text })));
    await page.goto(`${url}?sample=full&open&fast`);
    await at("receive").click();
    await at("pick-USDC").click();
    await at("network-base").click();
    await at("share").click();
    expect(await page.evaluate(() => (window as unknown as { shared: string }).shared)).toMatch(/^Send USDC on the Base network only, at least 2 USDC, before \w+day .*\. The address works once\.\n0x[0-9a-fA-F]{40}$/);
  });

  const toSwap = async () => {
    await at("coin-ETH").click();
    await at("coin-swap").click();
    await at("amount").fill("0.5");
  };
  const toSend = async () => {
    await at("coin-USDC").click();
    await at("coin-send").click();
    await at("address").fill("0x52908400098527886E0F7030069857D2E4169EE7");
    await at("network-base").click();
    await at("amount").fill("250");
    await at("review").click();
  };
  const tapped = async () => {
    await expect.poll(() => at("approve").isEnabled()).toBe(true);
    await at("approve").click();
  };
  const tab = () => at("tab-activity").getAttribute("aria-current");

  test("the button under a problem asks for what helps, on a swap", async () => {
    await open("sample=costly&open&fast");
    await toSwap();
    // The amount is on the same page, and the same one again would cost as much.
    await says("swap-retry").toBe("Try a bigger amount");
    expect(await at("swap-retry").isDisabled()).toBe(true);
    await page.close();

    await open("sample=no-price&open&fast");
    await toSwap();
    await says("swap-retry").toBe("Get a new price");
    expect(await at("swap-retry").isEnabled()).toBe(true);
    await page.close();

    await open("sample=last-may-have-gone&open&fast");
    await toSwap();
    await tapped();
    await says("swap-retry").toBe("See activity");
    await at("swap-retry").click();
    await expect.poll(tab).toBe("page");
    await at("activity-row").first().waitFor();
    expect(await calls("swap:")).toEqual([]);
  });

  test("and on a send: to the form, or to Activity", async () => {
    await open("sample=costly&open&fast");
    await toSend();
    await says("review").toBe("Try a bigger amount");
    expect(await at("review").isDisabled()).toBe(true);
    await at("amount").fill("300");
    await says("review").toBe("Review");
    await page.close();

    await open("sample=spent&open&fast");
    await toSend();
    await tapped();
    await says("send-retry").toBe("Try a smaller amount");
    await at("send-retry").click();
    await at("amount").waitFor();
    expect(await at("amount").inputValue()).toBe("250");
    await page.close();

    await open("sample=last-may-have-gone&open&fast");
    await toSend();
    await tapped();
    await says("send-retry").toBe("See activity");
    await at("send-retry").click();
    await expect.poll(tab).toBe("page");
    await expect.poll(() => at("review-page").count()).toBe(0);
    expect(await calls("send:")).toEqual([]);
  });

  test("a wait ends by itself, and then the same send can go", async () => {
    await open("sample=still-checking&open&fast");
    await toSend();
    await expect.poll(() => at("approve").isEnabled()).toBe(true);
    await page.clock.install();
    await at("approve").click();
    await says("send-retry").toMatch(/^Wait until \d+:\d\d [AP]M$/);
    expect(await at("send-retry").isDisabled()).toBe(true);
    await page.clock.fastForward(181_000);
    await says("send-retry").toBe("Try again");
    await at("send-retry").click();
    await tapped();
    await expect.poll(() => calls("send:").then((all) => all.length)).toBe(1);
  });

  test("an address that only looks like one they paid is stopped in words", async () => {
    await open("sample=full&open&fast");
    await at("tab-activity").click();
    await at("activity-row").first().waitFor();
    await at("tab-wallet").click();
    await at("send").click();
    // The sample's history has a send to 0x5290...9EE7.
    await at("address").fill("0x5290f00dbeef27886e0f7030069857d2beef9ee7");
    await says("address-trouble").toContain("This isn't the address you paid before. It only starts and ends the same, which is a known scam.");
    expect(await at("review").isDisabled()).toBe(true);
  });

  test("a page that did not load can be asked for again, and left", async () => {
    await open("sample=full&open&fast");
    let isDown = true;
    await page.route(/ReceivePage/, (route) => (isDown ? route.abort() : route.continue()));
    await page.reload();
    await at("receive").click();
    await at("part-failed").waitFor();
    expect(await page.locator(".page").innerText()).toContain("Receive did not load. Check that you are online.");
    await at("tg-back").click();
    await expect.poll(() => page.locator(".page").count()).toBe(0);
    isDown = false;
    await at("receive").click();
    await at("part-failed").waitFor({ state: "detached" });
    await page.getByRole("heading", { name: "Receive" }).waitFor();
    trouble.splice(0);
  });

  test("what goes on under the button fades, and not at its end", async () => {
    await open("sample=full&open&fast", small);
    await at("settings").click();
    await at("settings-terms").click();
    const more = () => page.locator(".page .scroller").getAttribute("data-more");
    await expect.poll(more).toBe("");
    await page.locator(".page .scroller").evaluate((room) => room.scrollTo(0, room.scrollHeight));
    await expect.poll(more).toBeNull();
  });

  test("out of sight the page has nobody's money on it", async () => {
    await open("sample=full&open&fast");
    await at("total").waitFor();
    const hide = (isHidden: boolean) => page.evaluate((isHidden) => {
      Object.defineProperty(document, "hidden", { value: isHidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      const cover = document.querySelector<HTMLElement>("[data-testid=cover]"), box = cover?.getBoundingClientRect();
      return box ? box.width >= 390 && box.height >= 844 && document.elementFromPoint(195, 200)?.closest("[data-testid=cover]") === cover : null;
    }, isHidden);
    // In the same turn: a page that is put away may not get another one.
    expect(await hide(true)).toBe(true);
    expect(await hide(false)).toBeNull();
  });

  const twelve = "legal winner thank year wave sausage worth useful legal winner thank yellow";
  /** From the clipboard into one box. What the page writes there afterwards is in `wrote`. */
  const paste = (words: string, box = 1) =>
    at(`word-${box}`).evaluate((cell, words) => {
      const data = new DataTransfer();
      data.setData("text", words);
      Object.assign(window, { wrote: null });
      navigator.clipboard.writeText = async (text) => void Object.assign(window, { wrote: text });
      cell.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, words);
  const wrote = () => page.evaluate(() => (window as unknown as { wrote: string | null }).wrote);
  const typed = () => page.locator(".cell input").evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value).join(" ").trim());

  test("the last word on paper, and nothing of it in the clipboard", async () => {
    await open("sample=new&fast");
    await at("restore").click();
    // Into any of the boxes, all 12 land in their own.
    const own = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor";
    await paste(own, 5);
    await expect.poll(() => page.locator(".words-left").innerText()).toBe("All 12 are in, and your clipboard is clear.");
    expect([await typed(), await wrote()]).toEqual([own, ""]);
  });

  test("a phrase that does not hold stays in the clipboard: it may be the only copy at hand", async () => {
    await open("sample=new&fast");
    await at("restore").click();
    await paste(twelve);
    await page.waitForTimeout(600);
    expect([await page.locator(".words-left").innerText(), await wrote()]).toEqual(["All 12 are in.", null]);
  });

  test("a phrase of 24 words is not cut to 12, and stays in the clipboard", async () => {
    await open("sample=new&fast");
    await at("restore").click();
    await paste(`${twelve} ${twelve}`);
    await says("start-trouble").toBe("Ryme's seed phrase has 12 words. This one has 24.");
    expect([await typed(), await wrote(), await at("next").isDisabled()]).toEqual(["", null, true]);
    await paste(twelve);
    await expect.poll(() => at("start-trouble").count()).toBe(0);
    expect(await typed()).toBe(twelve);
  });

  test("a word that is none is named by its number, and it is no word that is missing", async () => {
    await open("sample=new&fast");
    await at("restore").click();
    await at("word-1").fill(twelve.replace("thank", "tahnk"));
    await at("word-12").blur();
    await expect.poll(() => page.locator(".words-left").innerText()).toBe("Check word 3");
    expect(await at("next").isDisabled()).toBe(true);
    // Nobody is told off for a word that is not finished.
    await at("word-3").focus();
    await expect.poll(() => page.locator(".words-left").innerText()).toBe("1 word to go");
  });
});
