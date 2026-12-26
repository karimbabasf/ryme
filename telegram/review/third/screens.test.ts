import { type Browser, type Page, webkit } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { usdcNear } from "../../test/pretend-network";
import type { Shipped } from "../../test/ui/joined";
import { all, back, beside, build, Gate, moment, Net, password, phraseWords, PretendTelegram, ready, settled, toSwap, visit } from "../second/house";

/** The app as it ships, in WebKit. Each test states a promise: red means that the finding is there. "Sound" is green on purpose. */
let app: Shipped, browser: Browser, page: Page;
beforeAll(async () => {
  app = await build();
  browser = await webkit.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  app?.close();
});
afterEach(() => page?.context().close());

const fresh = "three quiet words";
/** Somebody else's wallet: the test words of the standard. */
const others = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const at = (id: string, on = page) => on.getByTestId(id);
const rich = (units = 100_000_000n) => {
  const net = new Net();
  net.holdings.set(usdcNear, units);
  return net;
};
const accountsIn = (phone: PretendTelegram) => [...phone.secrets.values()].map((item) => (JSON.parse(item) as { account: string }).account);
const mark = (phone: PretendTelegram, change: object) => phone.notes.set("ryme.mark", JSON.stringify({ ...(JSON.parse(phone.notes.get("ryme.mark")!) as object), ...change }));
/** The sample wallet with money in it, open, its 12 words saved or not. */
async function open(net: Net, isSaved = true) {
  const made = await settled(net);
  mark(made.phone, { isChecked: isSaved });
  page = await visit(browser, app, made.phone, net);
  await at("settings").waitFor();
  return made;
}
async function newPassword(on = page): Promise<void> {
  await at("new-password", on).fill(fresh);
  await at("new-password-again", on).fill(fresh);
  await at("next", on).click();
}
async function create(on = page): Promise<void> {
  await at("create", on).click();
  await at("next", on).click();
  await newPassword(on);
  await on.getByLabel("I understand").check();
  await at("make", on).click();
  await at("settings", on).waitFor();
}
async function restore(words: string, on = page): Promise<void> {
  await at("restore", on).click();
  await at("word-1", on).fill(words);
  await at("next", on).click();
  await newPassword(on);
}
async function hold(milliseconds = 2_200): Promise<void> {
  const box = (await at("log-out-hold").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await moment(page, milliseconds);
  await page.mouse.up();
}
/** Changed with the rule of 2026-12-19: the password and the face have the last word. */
async function approve(on = page, typed = password): Promise<void> {
  await at("password", on).fill(typed);
  await at("log-out-approve", on).click();
}
const question = async (on = page) => ({ title: await on.getByRole("dialog").getByRole("heading").innerText(), text: await at("log-out-text", on).last().innerText() });

describe("Two copies of the app on one phone", () => {
  it("the one that was put away shows no address of a wallet that was logged out of in the other", async () => {
    const net = new Net(), phone = new PretendTelegram();
    page = await visit(browser, app, phone, net);
    await create();
    await page.getByText("Add your first coins").waitFor();
    await PretendTelegram.show(page, false);
    const other = await beside(page, app, phone, net);
    await at("settings", other).click();
    await at("settings-log", other).click();
    // One question, because nothing was ever in it and no address of it was shown.
    expect((await question(other)).text).toContain("This wallet is empty");
    await at("log-out", other).click();
    await approve(other, fresh);
    await at("create", other).waitFor();
    expect(phone.secrets.size).toBe(0);
    await PretendTelegram.show(other, false);

    await PretendTelegram.show(page, true);
    await moment(page, 1_000);
    const isOpen = (await at("receive").count()) > 0;
    if (isOpen) {
      await at("receive").click();
      await at("pick-GRAM").click();
      await moment(page, 2_000);
    }
    expect(await at("deposit-address").count()).toBe(0);
  });

  it("nor after it has locked, when the face of the next wallet is what opens it", async () => {
    const net = new Net(), phone = new PretendTelegram();
    page = await visit(browser, app, phone, net);
    await create();
    const [gone] = accountsIn(phone);
    await page.clock.install();
    await PretendTelegram.show(page, false);
    const other = await beside(page, app, phone, net);
    await at("settings", other).click();
    await at("settings-log", other).click();
    await at("log-out", other).click();
    await approve(other, fresh);
    await restore(phraseWords.join(" "), other);
    await at("settings", other).waitFor();
    const [next] = accountsIn(phone);
    expect(next).not.toBe(gone);
    await PretendTelegram.show(other, false);

    await page.clock.fastForward(60 * 60_000);
    await PretendTelegram.show(page, true);
    /** The page's own clock stands still, so it is moved while the answers come in. */
    const until = async (id: string) => {
      for (let turn = 0; turn < 40 && !(await at(id).count()); turn += 1) {
        await page.clock.runFor(250);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    await until("settings");
    await at("receive").click();
    await until("pick-NEAR");
    await at("pick-NEAR").click();
    await until("deposit-address");
    const shown = (await at("deposit-address").count()) ? await at("deposit-address").getAttribute("data-address") : null;
    expect([null, next]).toContain(shown);
  });

  it("and it deletes no wallet but the one it shows", async () => {
    const net = new Net(), { phone } = await open(net);
    await PretendTelegram.show(page, false);
    const first = page, other = await beside(page, app, phone, net);
    await at("settings", other).click();
    await at("settings-log", other).click();
    await at("log-out", other).click();
    await approve(other);
    await create(other);
    const [next] = accountsIn(phone);
    // Money came, so nobody may delete this one without three questions.
    net.holdings.set(usdcNear, 500_000_000n);
    await PretendTelegram.show(other, false);

    await PretendTelegram.show(first, true);
    await moment(first, 1_000);
    if (await at("settings", first).count()) {
      await at("settings", first).click();
      await at("settings-log", first).click();
      await moment(first);
      // The words that are saved are the old wallet's. Nobody has ever seen those of the new one.
      if (await at("log-out", first).count()) await at("log-out", first).click().then(() => approve(first));
      await moment(first, 2_000);
    }
    expect(accountsIn(phone)).toEqual([next]);
  });
});

describe("Somebody who holds the unlocked phone, and passes neither Face ID nor the password", () => {
  const stranger = async () => {
    const net = rich(), { phone, account } = await settled(net);
    mark(phone, { isChecked: false });
    phone.saysYes = false;
    page = await visit(browser, app, phone, net);
    await at("password").waitFor();
    await back(page);
    const started = Date.now();
    await at("locked-out").click();
    // Changed with the same rule: from there only the 12 words lead on, and nothing deletes.
    await at("word-1").waitFor();
    expect(await page.locator('[data-testid^="log-out"]').count()).toBe(0);
    await moment(page, 1_500);
    return { net, phone, account, seconds: (Date.now() - started) / 1000 };
  };

  it("cannot delete the key", async () => {
    const { phone, account } = await stranger();
    expect(accountsIn(phone)).toEqual([account.id]);
  });

  it("cannot put a wallet of their own in its place that opens with the owner's Face ID", async () => {
    const { net, phone, account } = await stranger();
    if (await at("restore").count()) {
      await restore(others);
      await at("settings").waitFor();
    }
    // The owner, later.
    phone.saysYes = true;
    await page.context().close();
    page = await visit(browser, app, phone, net);
    await at("settings").waitFor();
    expect(accountsIn(phone)).toEqual([account.id]);
  });
});

describe("What logging out would cost, in the second question", () => {
  it("names money that is on its way, also when its card was put away", async () => {
    const net = rich(), line = new Gate();
    await open(net, false);
    await toSwap(page, "90");
    await ready(page);
    await at("approve").click();
    await page.locator('[data-testid="outcome"][data-status="moving"]').waitFor();
    await back(page);
    await at("move").waitFor();
    await at("move").press("Delete");
    await expect.poll(() => at("move").count()).toBe(0);
    await at("settings").click();
    await at("settings-log").click();
    await at("log-out-anyway").click();
    await moment(page);
    const { title, text } = await question();
    line.open();
    expect(title).toBe("You'd lose $10.00");
    expect(text).toContain("on its way");
  });

  it("says of which day the number is, when it is not today's", async () => {
    const net = rich(), { phone, engine, carry } = await settled(net);
    await engine.service.snapshot();
    carry();
    mark(phone, { isChecked: false });
    const sheet = JSON.parse(phone.notes.get("ryme.balances")!) as object, then = Date.now() - 3 * 86_400_000;
    phone.notes.set("ryme.balances", JSON.stringify({ ...sheet, read: then, readTon: then }));
    for (const host of ["free.rpc.fastnear.com", "near.drpc.org", "toncenter.com", "1click.chaindefuser.com", "api.hyperliquid.xyz"]) net.silent.add(host);
    page = await visit(browser, app, phone, net);
    await at("stale").waitFor();
    await at("settings").click();
    await at("settings-log").click();
    await at("log-out-anyway").click();
    await moment(page);
    const { text } = await question();
    expect(text).toMatch(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|days ago|[A-Z][a-z]{2} \d/);
  });
});

describe("A log out nobody can tell the end of", () => {
  it("is not read out as done", async () => {
    const { phone } = await open(rich()), real = phone.answer.bind(phone);
    await at("settings").click();
    await at("settings-log").click();
    await at("log-out").waitFor();
    // The safe place takes nothing and shows nothing any more. The wallet is in it.
    let isGoing = false;
    phone.answer = (type, data) => {
      isGoing ||= type === "web_app_secure_storage_save_key" || type === "web_app_secure_storage_clear";
      return isGoing && type.startsWith("web_app_secure_storage") ? [["secure_storage_failed", { req_id: data.req_id, error: "UNKNOWN_ERROR" }]] : real(type, data);
    };
    await at("log-out").click();
    await approve();
    await at("shut").waitFor();
    await moment(page, 300);
    expect([await all(page), phone.secrets.size]).toEqual([expect.stringContaining("Ryme can't open yet"), 1]);
    expect(await page.locator("#live").textContent()).not.toContain("You are logged out");
  });
});

describe("Settings", () => {
  /** An iPhone SE under Telegram's bar, with the text as large as iOS goes without the accessibility sizes, and a tall one. */
  it.each([[375, 590, 1.75], [390, 844, 1]] as const)("a double tap on Log out only opens the question, at %s x %s and text %s", async (width, height, text) => {
    const { phone } = await open(rich());
    await page.setViewportSize({ width, height });
    await page.evaluate((size) => void (document.documentElement.style.fontSize = `${size * 100}%`), text);
    await at("settings").click();
    await moment(page);
    for (const pause of [120, 200, 280, 360, 450]) {
      await at("settings-log").scrollIntoViewIfNeeded();
      const box = (await at("settings-log").boundingBox())!, tap = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await tap();
      await moment(page, pause);
      await tap();
      await moment(page, 1_200);
      expect(phone.secrets.size, `two taps ${pause} ms apart`).toBe(1);
      if (await at("log-out-stay").count()) await at("log-out-stay").click();
      await moment(page, 900);
    }
  });
});

describe("Sound", () => {
  it("a second after a log out nothing of the wallet is in the page, and on the phone only its moves and the note", async () => {
    const net = rich(), { phone, account } = await open(net, false);
    await at("settings").click();
    await at("settings-log").click();
    await at("log-out-anyway").click();
    await at("log-out-sure").click();
    await hold();
    await approve();
    await at("create").waitFor();
    await moment(page, 1_200);
    const html = await page.evaluate(() => document.documentElement.outerHTML + JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(["$100", "100.00", "USDC", account.id, account.ton.address, ...phraseWords.filter((word) => word.length > 5)].filter((one) => html.includes(one))).toEqual([]);
    expect([[...phone.secrets.keys()], phone.token, [...phone.cloud.keys()], [...phone.notes.keys()].filter((name) => name !== "ryme.moves")]).toEqual([[], "", [], ["ryme.left"]]);
    // Nor in anything the page ever wrote to its console.
    expect(phone.heard.filter((line) => line.includes(account.id) || phraseWords.filter((word) => new RegExp(`\\b${word}\\b`).test(line)).length > 2)).toEqual([]);
  });

  it("a second after they were closed the 12 words are out of the page: by Done, by Back, after a wrong answer, and put away in the middle of the check", async () => {
    const trace = async () => {
      await moment(page, 1_200);
      const html = await page.evaluate(() => document.documentElement.outerHTML);
      return phraseWords.filter((word) => new RegExp(`\\b${word}\\b`).test(html)).length;
    };
    const show = async () => {
      await at("show-words").click();
      await at("password").fill(password);
      await at("password-approve").click();
      await at("words").waitFor();
    };
    await open(rich());
    await at("settings").click();
    await at("settings-backup").click();
    await show();
    await at("words-seen").click();
    expect(await trace(), "Done").toBeLessThan(2);
    await at("settings-backup").click();
    await show();
    await back(page);
    expect(await trace(), "Back").toBeLessThan(2);
    await page.context().close();

    await open(rich(), false);
    await at("settings").click();
    await at("settings-backup").click();
    await show();
    await at("wrote").click();
    await at("question").waitFor();
    await PretendTelegram.show(page, false);
    await PretendTelegram.show(page, true);
    expect(await trace(), "put away in the check").toBeLessThan(2);
    expect(await all(page)).toContain("Back up your seed phrase");
  });
});
