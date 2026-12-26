import { type Browser, type Page, webkit } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { all, back, build, Gate, isReady, moment, Net, password, PretendTelegram, ready, settled, toReview, toSwap, visit } from "../../review/second/house";
import { usdcNear } from "../pretend-network";
import type { Shipped } from "./joined";

/** What the second review found and only the whole app can show: it runs as it ships, in WebKit, with its real engine and Telegram's real script. */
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

const rich = (units = 100_000_000n) => {
  const net = new Net();
  net.holdings.set(usdcNear, units);
  return net;
};
const open = async (net: Net, phone?: PretendTelegram) => {
  const made = await settled(net, phone);
  page = await visit(browser, app, made.phone, net);
  return { ...made, net };
};
const warning = /may have gone through after all/;
const fresh = "three quiet words", others = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const at = (id: string) => page.getByTestId(id);
const prompts = (phone: PretendTelegram) => phone.asked.filter((one) => one === "web_app_biometry_request_auth").length;
async function enter(typed = password): Promise<void> {
  await at("password").fill(typed);
  await at("password-approve").click();
}

describe("M1. A move that may have gone", () => {
  it("is on Home from the moment it left, the button says so, and its warning waits for somebody who can read it", async () => {
    const { net } = await open(rich()), line = new Gate();
    await toReview(page);
    await ready(page);
    net.lost.set("submit-intent", line);
    await at("approve").click();
    await line.arrival;
    await expect.poll(() => at("approve").innerText()).toBe("Sending");
    net.lost.clear();
    for (let step = 0; step < 3; step += 1) await back(page).then(() => moment(page));
    await at("total").waitFor();
    expect(await at("move").count()).toBe(1);
    line.open();
    await moment(page, 4_000);
    await toReview(page);
    await ready(page);
    await at("approve").click();
    await page.getByText(warning).first().waitFor();
    expect(net.submitted).toHaveLength(1);
  });

  it("and that a screen has shown to be on its way is not brought up again", async () => {
    const { net } = await open(rich()), line = new Gate();
    await toReview(page);
    await ready(page);
    net.lost.set("submit-intent", line);
    await at("approve").click();
    await line.arrival;
    net.lost.clear();
    line.open();
    await page.locator('[data-testid="outcome"][data-status="moving"]').waitFor();
    await back(page);
    await moment(page);
    await back(page);
    await moment(page);
    await toReview(page);
    await ready(page);
    await at("approve").click();
    await expect.poll(() => net.submitted.length, { timeout: 8_000 }).toBe(2);
  });
});

describe("M2. What a person walked away from", () => {
  it("is not paid, and no Face ID comes up over the chat", async () => {
    const { net, phone } = await open(rich()), price = new Gate();
    await toReview(page);
    await ready(page);
    const before = prompts(phone);
    net.slow.set("quote", price);
    await at("approve").click();
    await price.arrival;
    await PretendTelegram.show(page, false);
    price.open();
    await moment(page, 1_500);
    expect([prompts(phone) - before, net.submitted.length]).toEqual([0, 0]);
    // Back again, the same button pays once.
    await PretendTelegram.show(page, true);
    await ready(page);
    await at("approve").click();
    await expect.poll(() => net.submitted.length).toBe(1);
  });

  it("is not what the Face ID prompt itself looks like, whatever the phone says while it is up", async () => {
    const { net, phone } = await open(rich()), real = phone.answer.bind(phone), up = new Gate();
    await toReview(page);
    await ready(page);
    phone.answer = ((type: string, data: object) => (type === "web_app_biometry_request_auth" ? up.wait().then(() => real(type, data)) : real(type, data))) as never;
    await at("approve").click();
    await up.arrival;
    await PretendTelegram.show(page, false);
    await PretendTelegram.show(page, true);
    up.open();
    await expect.poll(() => net.submitted.length).toBe(1);
  });
});

describe("M3. A key that is still on the phone", () => {
  const passedBy = async () => {
    const net = new Net(), { phone, account } = await settled(net);
    phone.logout();
    phone.cloud.set("ryme_wallet", "1");
    page = await visit(browser, app, phone, net);
    await page.getByText("Your wallet is still on this phone").waitFor();
    await at("shut-other").click();
    await at("restore").waitFor();
    return { phone, account };
  };
  const type = async (words: string) => {
    await at("restore").click();
    await at("word-1").fill(words);
    await at("next").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
  };

  it("is closed off by other words only after one plain yes, and no means no", async () => {
    const { phone } = await passedBy();
    expect(await all(page)).not.toContain("Your key is not on this phone");
    expect(await all(page)).toContain("The old key is still on this phone");
    await type(others);
    await at("keep-old").click();
    await moment(page);
    expect([...phone.secrets.keys()]).toEqual([]);
    await at("next").click();
    await at("close-old").click();
    await at("settings").waitFor();
    expect([...phone.secrets.keys()]).toEqual(["ryme.key.a"]);
  });

  it("has a way back to the door, and Telegram still hands it over there", async () => {
    const { phone, account } = await passedBy();
    await moment(page);
    await back(page);
    await at("shut-action").click();
    await enter();
    await at("settings").waitFor();
    expect((JSON.parse(phone.secrets.get("ryme.key.a")!) as { account: string }).account).toBe(account.id);
  });
});

describe("L2. What was typed is gone when the app was put away", () => {
  const away = async () => {
    await PretendTelegram.show(page, false);
    await PretendTelegram.show(page, true);
  };
  it("the 12 words, the password after them, and a new one in Settings", async () => {
    const phone = new PretendTelegram();
    phone.cloud.set("ryme_wallet", "1");
    page = await visit(browser, app, phone, new Net());
    await at("restore").click();
    await at("word-1").fill(others);
    await at("next").click();
    await at("new-password").fill(fresh);
    await away();
    // Back where the words are typed, and none of them is there.
    const typed = (cells: Element[]) => cells.map((cell) => (cell as HTMLInputElement).value).join("");
    expect(await page.locator('[data-testid^="word-"]').evaluateAll(typed)).toBe("");
    // The picture of the page that was left fades for half a second, and takes its words with it.
    await expect.poll(() => page.locator("ol.cells input").evaluateAll(typed)).toBe("");
    await at("word-1").waitFor();
    await at("word-1").fill(others);
    await at("next").click();
    expect(await at("new-password").inputValue()).toBe("");
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
    await at("settings").click();
    await at("settings-change").click();
    await at("new-password").fill("another good one");
    await away();
    expect(await at("new-password").inputValue()).toBe("");
    await back(page);
    await at("settings-backup").click();
    await at("show-words").click();
    await at("password").fill(fresh);
    await away();
    expect(await at("password").count()).toBe(0);
    await at("show-words").waitFor();
  });

  it("and somebody who left the page where a password is changed is not pulled back to Settings", async () => {
    const { phone } = await open(rich()), real = phone.answer.bind(phone), kept = new Gate();
    await at("settings").click();
    await at("settings-change").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("change-password").click();
    phone.answer = ((type: string, data: object) => (type === "web_app_secure_storage_save_key" ? kept.wait().then(() => real(type, data)) : real(type, data))) as never;
    await enter();
    await kept.arrival;
    for (let step = 0; step < 3; step += 1) await back(page).then(() => moment(page));
    await at("settings").waitFor();
    kept.open();
    await expect.poll(() => [...phone.secrets.keys()]).toEqual(["ryme.key.b"]);
    await moment(page, 1_000);
    expect(await at("settings-change").count()).toBe(0);
  });
});

describe("L3. Telegram's question about Face ID, closed without an answer", () => {
  /** A tap beside it: the question goes, and nobody tells the page. */
  const silence = (phone: PretendTelegram) => {
    const real = phone.answer.bind(phone), question = { isUp: false, speak: () => void (phone.answer = real) };
    phone.answer = (type, data) => {
      if (type !== "web_app_biometry_request_access") return real(type, data);
      question.isUp = true;
      return [];
    };
    return question;
  };
  it("still makes the wallet, without Face ID, and Settings can ask again on the same page", async () => {
    const phone = new PretendTelegram(), question = silence(phone);
    page = await visit(browser, app, phone, new Net());
    await at("create").click();
    await at("next").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
    await page.getByLabel("I understand").check();
    await at("make").click();
    await expect.poll(() => question.isUp).toBe(true);
    // A touch counts once the question has been there for a second, so that the tap which brought it does not end it.
    await moment(page, 1_300);
    await page.mouse.click(60, 90);
    await at("settings").waitFor();
    expect(phone.token).toBe("");
    question.speak();
    await at("settings").click();
    await at("settings-turn").click();
    await enter(fresh);
    await expect.poll(() => phone.token).not.toBe("");
    await expect.poll(() => at("settings-turn").count()).toBe(0);
  });
});

it("L4. Send draws its page when nothing that is held can be sent", async () => {
  const net = new Net();
  net.assets.set("nep141:junk.near", { symbol: "JUNK", chain: "near", decimals: 6, price: 1, contract: "junk.near" });
  net.holdings.set("nep141:junk.near", 5_000_000n);
  await open(net);
  await at("total").waitFor();
  await at("send").click();
  expect([await at("amount-note").textContent(), await at("receive-first").innerText()]).toEqual(["You have no BTC yet", "Receive BTC"]);
});

it("L6. The review shows the comment that is signed, with its line breaks and its spaces", async () => {
  const net = new Net(), { phone, account } = await settled(net);
  net.payTon(account.ton.address, 5_000_000_000n);
  page = await visit(browser, app, phone, net);
  await toReview(page, { coin: "GRAM", amount: "1", network: null, to: "ton://transfer/UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P?text=12%0A34%20%2056" });
  const shown = await at("review-comment").innerText();
  await ready(page);
  await at("approve").click();
  await expect.poll(() => net.tonPayments.length, { timeout: 15_000 }).toBe(1);
  expect(shown).toBe(net.tonPayments[0]!.comment);
});

describe("L8. A problem is said where the person looks", () => {
  it("after 'The price moved', when the new price can't be had", async () => {
    const { net } = await open(rich());
    await toSwap(page);
    await ready(page);
    net.loss = 0.02;
    await at("approve").click();
    await page.getByText("The price moved").waitFor();
    const sheet = page.locator('[data-testid="sheet"] [data-testid="approve"]:not([disabled])');
    await sheet.waitFor();
    net.silent.add("quote");
    await sheet.click();
    await at("get-note").waitFor();
    expect(await at("get-note").innerText()).toMatch(/NEAR Intents is not answering/);
    await expect.poll(() => page.locator("#sheets").innerText()).toBe("");
  });

  it("at the lock and over the 12 words, when the wait needs the network and there is none", async () => {
    const net = rich(), { phone } = await settled(net), cut = () => ["free.rpc.fastnear.com", "near.drpc.org"].forEach((host) => net.silent.add(host));
    phone.saysYes = false;
    page = await visit(browser, app, phone, net);
    await enter();
    await at("settings").click();
    await at("settings-backup").click();
    await at("show-words").click();
    for (let turn = 0; turn < 3; turn += 1) await enter("not it at all").then(() => moment(page, 900));
    cut();
    await enter();
    await expect.poll(() => at("password-problem").innerText(), { timeout: 12_000 }).toMatch(/network did not answer/);
    await page.context().close();
    page = await visit(browser, app, phone, net);
    await enter();
    await expect.poll(() => page.locator("#frame").innerText(), { timeout: 12_000 }).toMatch(/still locked.*network did not answer/s);
    expect(await isReady(page, 3_000)).toBe(true);
  });
});

/** Every other test of the agent's page has the sample agent behind it. This one has the agent that ships, which nobody had opened in a test until 2026-12-23. */
it("The agent that ships opens, takes the yes, keeps it, and shows its settings", async () => {
  const { phone, net } = await open(rich()), broken: string[] = [];
  const watch = () => page.on("pageerror", (error) => broken.push(String(error)));
  watch();
  await at("total").waitFor();
  await at("tab-agent").click();
  await at("agent-consent").waitFor();
  await at("agent-agree").click();
  await at("agent-consent").waitFor({ state: "detached" });
  await page.locator(".agent-foot textarea").waitFor();
  await at("agent-settings").click();
  await expect.poll(() => at("agent-swaps").count()).toBe(1);
  await page.context().close();
  page = await visit(browser, app, phone, net);
  watch();
  await at("total").waitFor();
  await at("tab-agent").click();
  await page.locator(".agent-foot textarea").waitFor();
  expect(await at("agent-consent").count()).toBe(0);
  expect(broken).toEqual([]);
});
