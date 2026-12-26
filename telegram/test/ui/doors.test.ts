import { type Browser, chromium, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { PretendNetwork, usdcNear } from "../pretend-network";
import { PretendPhone } from "../pretend-phone";
import { face, password as oldPassword, phraseWords, some } from "../support";
import { PretendTelegram, ship, type Shipped } from "./joined";

/** The app as it ships, with its real engine, behind every door the phone can open. No service is reached: all of them are cut off. */
let app: Shipped, browser: Browser, phone: PretendTelegram, page: Page;
const said: string[] = [];
/** What the bot is told by the page. */
const told: string[] = [];

beforeAll(async () => {
  app = await ship();
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
  app?.close();
});
beforeEach(() => {
  phone = new PretendTelegram();
  said.length = 0;
  told.length = 0;
});
afterEach(() => page?.context().close());

async function open(): Promise<void> {
  ({ page } = await phone.open(browser, app.url, said));
  await page.route(/^https:/, (route) => route.abort());
  await page.route("**/api/outages", (route) => route.fulfill({ json: { activeIncidents: [] } }));
  await page.route("**/api/messages", (route) => (told.push(route.request().postData() ?? ""), route.fulfill({ status: 204 })));
}
const at = (id: string) => page.getByTestId(id);
const password = "three quiet words";

async function create(): Promise<void> {
  await at("create").click();
  await at("next").click();
  await at("new-password").fill(password);
  await at("new-password-again").fill(password);
  await at("next").click();
  await page.getByLabel("I understand").check();
  await at("make").click();
}
/** Opens it again, as after a restart. */
async function again(): Promise<void> {
  await page.context().close();
  await open();
}

describe("every door reaches its page", () => {
  test("a new phone makes a wallet, and finds it locked the next time", async () => {
    await open();
    await create();
    await at("settings").waitFor();
    expect([...phone.secrets.keys()]).toEqual(["ryme.key.a"]);
    // Telegram's own script would write the secret behind the face there.
    expect([phone.token.length, phone.heard.filter((one) => one.includes(phone.token) || one.includes("Telegram.WebView"))]).toEqual([44, []]);
    phone.saysYes = false;
    await again();
    await page.getByText("Locked. Nobody sees your money but you.").waitFor();
    await at("password").fill(password);
    await at("password-approve").click();
    await at("settings").waitFor();
    phone.saysYes = true;
    await again();
    await at("settings").waitFor();
  });

  test("without a network the wallet still opens, and says that it can't see instead of $0", async () => {
    await open();
    await create();
    await at("read-failed").waitFor();
    const text = (await page.locator("#frame").textContent())!;
    expect(text).toContain("Your money is safe");
    expect(text).not.toContain("$0");
  });

  test("a phone without a passcode is asked for one, and never offers a wallet", async () => {
    phone.hasPasscode = false;
    await open();
    expect(await at("shut").textContent()).toContain("If it has no passcode, set one in the Settings app");
    expect(await at("create").count()).toBe(0);
    // Set now. The same page finds out, and Face ID still works on it.
    phone.hasPasscode = true;
    await at("shut-action").click();
    await create();
    await at("settings").waitFor();
    expect(phone.token).not.toBe("");
  });

  test("a storage that fails from the first ask is the same page, not a device without one", async () => {
    phone.trouble = "UNKNOWN_ERROR";
    await open();
    expect(await at("shut").textContent()).toContain("Ryme can't open yet");
    phone.trouble = null;
    const start = Date.now();
    await at("shut-action").click();
    await at("create").waitFor();
    expect(Date.now() - start).toBeLessThan(4_000);
    await create();
    await at("settings").waitFor();
    expect(phone.token).not.toBe("");
  });

  test("a storage that never answers is too, with the cubes while it waits", async () => {
    phone.trouble = "silent";
    await open();
    await at("shut").waitFor();
    expect(await at("shut").textContent()).toContain("Ryme can't open yet");
  });

  test("a wallet whose key is gone asks for the 12 words first", async () => {
    await open();
    await create();
    await at("settings").waitFor();
    phone.secrets.clear();
    await again();
    await page.getByText("Your seed phrase brings everything back").waitFor();
    expect(await page.locator(".foot button").first().textContent()).toBe("Enter seed phrase");
  });

  test("a login before this one left the key here: Telegram hands it back, and no new wallet is offered first", async () => {
    await open();
    await create();
    await at("settings").waitFor();
    phone.logout();
    await again();
    expect(await at("shut").textContent()).toContain("Your wallet is still on this phone");
    expect(await at("create").count()).toBe(0);
    await at("shut-action").click();
    await at("password").fill(password);
    await at("password-approve").click();
    await at("settings").waitFor();
    expect([...phone.secrets.keys()]).toEqual(["ryme.key.a"]);
  });

  test("and when the person closes Telegram's question, a finger on the page brings the button back", async () => {
    await open();
    await create();
    await at("settings").waitFor();
    phone.logout();
    phone.closesSheet = true;
    await again();
    await at("shut-action").click();
    await page.waitForTimeout(2_000);
    expect(await at("shut-action").getAttribute("aria-busy")).toBe("true");
    await page.mouse.click(60, 90);
    await page.locator('[data-testid="shut-action"]:not([aria-busy="true"])').waitFor({ timeout: 3_000 });
    expect(await at("shut").textContent()).toContain("Your wallet is still on this phone");
    phone.closesSheet = false;
    await at("shut-action").click();
    await at("password").waitFor();
  });

  test("the 12 words take the password again once the phone was put away", async () => {
    await open();
    await create();
    await at("settings").click();
    await page.getByTestId("settings-backup").click();
    await at("show-words").click();
    await at("password").fill(password);
    await at("password-approve").click();
    await at("words").waitFor();
    await PretendTelegram.show(page, false);
    await PretendTelegram.show(page, true);
    await at("show-words").waitFor();
    expect(await at("words").count()).toBe(0);
  });

  test("a new phone knows from the account that there is a wallet, and a new one takes one more yes", async () => {
    await open();
    await create();
    await at("settings").waitFor();
    const { cloud } = phone;
    expect([...cloud]).toEqual([["ryme_wallet", "1"]]);
    phone = new PretendTelegram();
    cloud.forEach((value, key) => phone.cloud.set(key, value));
    await again();
    await page.getByText("Your seed phrase brings everything back").waitFor();
    await at("create").click();
    await at("next").click();
    // A password the phone keeps opens with the phone's passcode, and with it the 12 words.
    expect(await at("new-password").getAttribute("autocomplete")).toBe("off");
    await at("new-password").fill(password);
    await at("new-password-again").fill(password);
    await at("next").click();
    await page.getByText("The old wallet stays closed").waitFor();
    expect(phone.secrets.size).toBe(0);
    await page.getByLabel("I understand").check();
    await at("make").click();
    await at("settings").waitFor();
    expect(phone.secrets.size).toBe(1);
  });

  test("a Telegram that keeps no secrets, an old one, Android for now, and no Telegram at all", async () => {
    const open_ = async (says = "Ryme is on iPhone and Mac for now") => {
      await again();
      expect(await at("shut").textContent()).toContain(says);
    };
    await open();
    phone.trouble = "UNSUPPORTED";
    await open_();
    phone.trouble = null;
    phone.version = "8.0";
    await open_();
    phone.version = "9.1";
    phone.platform = "android";
    phone.asked.length = 0;
    await open_();
    // Closed means closed: not even a look at the safe place.
    expect(phone.asked.filter((one) => one.includes("secure_storage"))).toEqual([]);
    expect(phone.secrets.size).toBe(0);
    for (const platform of ["tdesktop", "weba", "webk"]) {
      phone.platform = platform;
      await open_("Not in this Telegram");
    }
    expect(phone.asked.filter((one) => one.includes("secure_storage"))).toEqual([]);
    await page.goto("about:blank");
    const plain = await browser.newPage();
    await plain.goto(app.url);
    expect(await plain.getByTestId("shut").textContent()).toContain("Open Ryme in Telegram");
    await plain.close();
  });
});

describe("a seed phrase that is none", () => {
  const swapped = [phraseWords[1]!, phraseWords[0]!, ...phraseWords.slice(2)];
  test.each([["ios", 375, 667], ["macos", 400, 580]] as const)("is said before anybody picks a password, where it can be seen, on %s", async (platform, width, height) => {
    phone.platform = platform;
    await open();
    await page.setViewportSize({ width, height });
    await at("restore").click();
    await at("word-1").fill(swapped.join(" "));
    await at("next").click();
    await at("start-trouble").waitFor();
    expect(await at("start-trouble").innerText()).toContain("doesn't work");
    expect(await at("new-password").count()).toBe(0);
    const [note, button] = await Promise.all([at("start-trouble").boundingBox(), at("next").boundingBox()]);
    expect(note!.y).toBeGreaterThan(0);
    expect(note!.y + note!.height).toBeLessThanOrEqual(button!.y);
    expect(button!.y + button!.height).toBeLessThanOrEqual(height);
    // The right order goes on.
    await at("word-1").fill(phraseWords.join(" "));
    await at("next").click();
    await at("new-password").waitFor();
  });
});

describe("Telegram for Mac", () => {
  /** All that its assistant gets to read without asking: the text, the names, and what is typed where it is not a password. */
  const readable = () =>
    page.evaluate(() => {
      const typed = [...document.querySelectorAll("input")].filter((one) => one.type !== "password").map((one) => one.value);
      const named = [...document.querySelectorAll("[aria-label], [title], [alt]")].flatMap((one) => ["aria-label", "title", "alt"].map((name) => one.getAttribute(name) ?? ""));
      return [document.body.innerText, ...typed, ...named].join(" ").toLowerCase().split(/[^a-z]+/);
    });
  const none = async () => expect((await readable()).filter((one) => phraseWords.includes(one))).toEqual([]);

  test("opens a wallet with its words, and shows them nowhere, nor the password, nor a way to make one", async () => {
    phone.platform = "macos";
    await open();
    await at("restore").waitFor();
    expect(await at("create").count()).toBe(0);
    await at("restore").click();
    // One by one, the way a guess would show up beside them, and one that is wrong.
    for (const [i, word] of phraseWords.entries()) {
      await at(`word-${i + 1}`).pressSequentially(i === 3 ? `${word}q` : word);
      await none();
    }
    // The list of words comes a moment after the app.
    await expect.poll(() => page.locator(".cell[data-wrong]").count()).toBe(1);
    await at("word-4").fill(phraseWords[3]!);
    await none();
    await at("next").click();
    await at("new-password").fill(password);
    await at("new-password-again").fill(password);
    expect(await page.getByRole("button", { name: "Show password" }).count()).toBe(0);
    expect(await readable()).not.toContain("quiet");
    await at("next").click();
    await at("settings").waitFor();
    expect([...phone.secrets.keys()]).toEqual(["ryme.key.a"]);
    await at("settings").click();
    await at("settings-backup").click();
    await at("backup-elsewhere").waitFor();
    expect(await at("show-words").count()).toBe(0);
    await none();
    // Logging out here says nothing about the iPhone, so the account goes on saying that there is a wallet.
    await expect.poll(() => phone.cloud.size).toBe(1);
    await at("backup-leave").click();
    await at("settings-log").click();
    await at("log-out").click();
    await at("password").fill(password);
    await at("log-out-approve").click();
    await at("restore").waitFor();
    expect([phone.secrets.size, phone.cloud.size]).toEqual([0, 1]);
    // The phrase was typed here, so it is on paper: the bot hears that it has nothing to remind of, and nothing else.
    expect(new Set(told.flatMap((one) => Object.keys(JSON.parse(one) as object)))).toEqual(new Set(["initData", "remind"]));
    expect(told.map((one) => (JSON.parse(one) as { remind: unknown }).remind)).toContainEqual({ kind: "backup", isOver: true });
    expect(said.filter((one) => !one.includes("ERR_FAILED"))).toEqual([]);
  });

  test("a window made smaller is no keyboard, so the bar stays", async () => {
    phone.platform = "macos";
    await open();
    await page.setViewportSize({ width: 390, height: 620 });
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-keyboard"))).toBe(false);
  });
});

test("the bar keeps off the edge where Telegram says that nothing is there", async () => {
  await open();
  await create();
  const bar = at("tab-bar");
  await bar.waitFor();
  // As on iPhone: 10 into the 34 points of the home indicator.
  await expect.poll(async () => Math.round(844 - (await bar.boundingBox())!.y - (await bar.boundingBox())!.height)).toBe(24);
});

test("Telegram putting the app aside counts as away, also while the page can be seen", async () => {
  await open();
  await page.clock.install();
  await page.reload();
  await create();
  await at("settings").waitFor();
  phone.saysYes = false;
  await PretendTelegram.show(page, false);
  await page.clock.fastForward(5 * 60_000 + 1_000);
  expect(await at("settings").count()).toBe(1);
  await PretendTelegram.show(page, true);
  await page.getByText("Locked. Nobody sees your money but you.").waitFor();
  expect(await at("settings").count()).toBe(0);
});

/** A wallet that lived on a pretend network until a moment ago, with one swap under way. The shipped app finds it and no network. */
test("a swap under way is on Home at once without a network, and until its owner has seen how it ended", async () => {
  const net = new PretendNetwork(), before = new PretendPhone();
  net.now = Date.now();
  net.holdings = new Map([[usdcNear, 100_000_000n]]);
  const engine = net.app(before, { hardness: undefined });
  await engine.service.open();
  await engine.service.restore(phraseWords, oldPassword);
  await engine.service.snapshot();
  await engine.service.swap(await engine.service.swapQuote({ from: "USDC", to: "ETH", pay: some("10", 6), slippage: 0.005 }), face);
  const move = () => {
    for (const [key, value] of before.secrets.items) phone.secrets.set(key, value);
    for (const [key, value] of before.notes.items) phone.notes.set(key, value);
    phone.token = before.face.token!;
    phone.isAllowed = true;
  };
  move();
  await open();
  await at("move").waitFor();
  expect(await at("move").textContent()).toBe("Swapping 10.00 USDC to ETHOn its way to your balance");
  // Only now has the network been given up on.
  await at("stale").waitFor();
  expect(await at("total").textContent()).toContain("$100.00");
  expect(await at("move").count()).toBe(1);

  net.settle();
  await engine.wallet.refresh();
  move();
  await again();
  await at("move").waitFor();
  expect(await at("move").textContent()).toBe("Swapped 10.00 USDC to ETHIn your balance now");
  // Closed without a look at it: it is still there. After a look it is not, also not the next time.
  await again();
  await at("move").click();
  expect(await at("outcome").getAttribute("data-status")).toBe("done");
  await at("move-done").click();
  await expect.poll(() => at("move").count()).toBe(0);
  await expect.poll(() => phone.notes.get("ryme.moves")).toContain('"seen":"over"');
  await again();
  await at("total").waitFor();
  expect(await at("move").count()).toBe(0);
});
