import { type Browser, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cardPlace, steps } from "../../src/ui/words";
import type { Activity, Coin } from "../../src/wallet";
import { usdcNear } from "../../test/pretend-network";
import type { Shipped } from "../../test/ui/joined";
import { all, build, findThree, isReady, moment, Net, password, phraseWords, PretendTelegram, ready, settled, toReview, toSwap, visit } from "./house";

/** Each test states a promise. Red means that the finding is there. "Sound" is green on purpose. */
let app: Shipped, browser: Browser;
beforeAll(async () => {
  app = await build();
  browser = await webkit.launch();
});
afterAll(async () => {
  await browser?.close();
  app?.close();
});
const usdc = (units = 100_000_000n) => {
  const net = new Net();
  net.holdings.set(usdcNear, units);
  return net;
};
const exchange = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P";
const open = async (net: Net, gram = 0n) => {
  const { phone, account } = await settled(net);
  if (gram > 0n) net.payTon(account.ton.address, gram);
  const page = await visit(browser, app, phone, net);
  await page.getByTestId("total").waitFor();
  return { page, phone, account, net };
};

describe("L4. A stranger's coin does not take the app down", () => {
  it("Send, when the only thing held is one this app does not offer", async () => {
    const net = new Net();
    net.assets.set("nep141:junk.near", { symbol: "JUNK", chain: "near", decimals: 6, price: 1, contract: "junk.near" });
    net.holdings.set("nep141:junk.near", 5_000_000n);
    const { page } = await open(net);
    const send = page.getByTestId("send");
    if (await send.isEnabled()) await send.click();
    await moment(page);
    expect((await all(page)).replace(/Ryme needs JavaScript.*$/, "").length).toBeGreaterThan(0);
  });
});

describe("L5. What was picked for one address is not kept for the next", () => {
  it("the network: more than one fits, so it is asked again", async () => {
    const { page } = await open(usdc());
    await page.getByTestId("coin-USDC").click();
    await page.locator('#frame [data-testid="coin-send"]').click();
    await page.getByTestId("address").fill("0xb9Dbe955A7384beFB90E42860B754a02102B7a00");
    await page.getByTestId("network-base").click();
    await page.getByRole("button", { name: /^Address 0x/ }).click();
    await page.getByTestId("address").fill("0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97");
    await moment(page);
    expect(await page.getByTestId("network-base").count()).toBe(1);
  });
  it("the comment: at an exchange it says whose money it is", async () => {
    const { page } = await open(new Net(), 5_000_000_000n);
    await page.getByTestId("coin-GRAM").click();
    await page.locator('#frame [data-testid="coin-send"]').click();
    await page.getByTestId("address").fill(`ton://transfer/${exchange}?text=111222`);
    await expect.poll(() => page.getByTestId("comment").inputValue()).toBe("111222");
    await page.getByTestId("address").fill("ton://transfer/EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs");
    await moment(page);
    expect(await page.getByTestId("comment").inputValue()).toBe("");
  });
});

describe("L6. The review shows the comment that is signed, letter by letter", () => {
  it("with its line breaks and its spaces", async () => {
    const { page, net } = await open(new Net(), 5_000_000_000n);
    await toReview(page, { coin: "GRAM", amount: "1", network: null, to: `ton://transfer/${exchange}?text=12%0A34%20%2056` });
    const shown = await page.getByTestId("review-comment").innerText();
    await ready(page);
    await page.getByTestId("approve").click();
    await expect.poll(() => net.tonPayments.length, { timeout: 15_000 }).toBe(1);
    expect(shown).toBe(net.tonPayments[0]!.comment);
  });
});

describe("L7. No step is marked done that no service reported", () => {
  it("a deposit that 1Click calls FAILED was never confirmed", () => {
    const held: Activity = { id: "1", what: { kind: "received", amount: null, coin: "BTC" }, date: new Date(), status: { kind: "held" }, arrived: null, back: null };
    const find = () => ({ symbol: "BTC" }) as Coin;
    expect(cardPlace(held, find)).toBe("Not there yet. We keep asking");
    expect(steps(held, find).find(({ text }) => text === "Confirmed")?.state).not.toBe("done");
  });
});

describe("L8. A problem is said where the person looks", () => {
  it("after 'The price moved', when the new price can't be had", async () => {
    const { page, net } = await open(usdc());
    await toSwap(page);
    await ready(page);
    net.loss = 0.02;
    await page.getByTestId("approve").click();
    await page.getByText("The price moved").waitFor();
    await page.locator('[data-testid="sheet"] [data-testid="approve"]:not([disabled])').waitFor();
    net.silent.add("quote");
    await page.locator('[data-testid="sheet"] [data-testid="approve"]').click();
    await moment(page, 5_000);
    const sheet = await page.locator("#sheets").innerText();
    expect(sheet === "" || /network did not answer/.test(sheet)).toBe(true);
  });

  it("and at the lock, when the wait needs the network and there is none", async () => {
    const net = usdc(), { phone } = await settled(net);
    phone.saysYes = false;
    const page = await visit(browser, app, phone, net), attempt = async (typed: string) => {
      await page.getByTestId("password").fill(typed);
      await page.getByTestId("password-approve").click();
      await moment(page, 1_500);
    };
    for (let turn = 0; turn < 3; turn += 1) await attempt("not it at all");
    for (const host of ["free.rpc.fastnear.com", "near.drpc.org"]) net.silent.add(host);
    await attempt(password);
    await moment(page, 2_500);
    expect(await page.locator("#frame, #sheets").allInnerTexts().then((texts) => texts.join(" "))).toMatch(/network|online|offline/i);
  });
});

describe("B1. A share of a balance can be swapped", () => {
  it.each(["share-25", "share-50", "max"])("19.987655 USDC, %s", async (share) => {
    const { page } = await open(usdc(19_987_655n));
    await toSwap(page, null);
    await page.getByTestId(share).click();
    expect(await isReady(page)).toBe(true);
  });
});

describe("B2. An address and a comment in another spelling can be sent to", () => {
  it("a Bitcoin address in capitals, as QR codes carry it", async () => {
    const net = new Net();
    net.holdings.set("nep141:btc.omft.near", 1_000_000n);
    const { page } = await open(net);
    await toReview(page, { coin: "BTC", amount: "0.005", network: null, to: "BITCOIN:BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ" });
    expect(await isReady(page)).toBe(true);
  });
  it("a comment that was copied with a letter nobody can see", async () => {
    const { page } = await open(new Net(), 5_000_000_000n);
    await toReview(page, { coin: "GRAM", amount: "1", network: null, to: `ton://transfer/${exchange}?text=12%E2%80%8B34` });
    expect(await isReady(page)).toBe(true);
  });
});

describe("Sound", () => {
  it("the 12 words and the password leave no trace in the page, in the notes or in the open in the safe place", async () => {
    // Since the backup ends with a check, this wallet's words are not saved yet: the choices of the check are words as well.
    const net = usdc(), { phone } = await settled(net);
    phone.notes.set("ryme.mark", JSON.stringify({ ...(JSON.parse(phone.notes.get("ryme.mark")!) as object), isChecked: false }));
    const page = await visit(browser, app, phone, net);
    await page.getByTestId("settings").click();
    await page.getByTestId("settings-backup").click();
    await page.getByTestId("show-words").click();
    await page.getByTestId("password").fill(password);
    await page.getByTestId("password-approve").click();
    await page.getByTestId("words").waitFor();
    await page.getByTestId("wrote").click();
    await findThree(page, phraseWords);
    await moment(page, 1_200);
    const kept = await page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map((one) => one.value).join() + JSON.stringify({ ...localStorage, ...sessionStorage }));
    for (const place of [kept, ...phone.notes.values(), ...phone.secrets.values(), ...phone.heard]) {
      expect(place.includes(password)).toBe(false);
      expect(phraseWords.filter((word) => new RegExp(`\\b${word}\\b`).test(place)).length).toBeLessThan(2);
    }
  });

  it("five minutes out of sight lock it, and then nothing of the balance is in the page", async () => {
    const { page, phone } = await open(usdc());
    await page.clock.install();
    await PretendTelegram.show(page, false);
    await page.clock.fastForward(5 * 60_000 + 1_000);
    phone.saysYes = false;
    await PretendTelegram.show(page, true);
    await page.clock.runFor(2_000);
    await page.getByText("Locked. Nobody sees your money but you.").waitFor();
    await moment(page, 1_500);
    expect(await page.evaluate(() => document.body.textContent)).not.toMatch(/100\.00|USDC/);
  });

  it("Receive never shows the address of one coin under the name of another, not for one frame", async () => {
    const net = new Net();
    net.assets.set("nep141:ltc.omft.near", { symbol: "LTC", chain: "ltc", decimals: 8, price: 100 });
    net.assets.set("nep141:doge.omft.near", { symbol: "DOGE", chain: "doge", decimals: 8, price: 0.1 });
    const { page } = await open(net);
    await page.getByTestId("receive").click();
    await page.getByTestId("pick-LTC").click();
    await page.getByTestId("deposit-address").waitFor();
    await page.evaluate(() => {
      const seen = ((window as unknown as { pairs: Set<string> }).pairs = new Set<string>()), of = (pick: string) => document.querySelector(`.page ${pick}`);
      const look = () => {
        seen.add(`${of('[data-testid="receive-coin"] .choice-name')?.textContent} ${of('[data-testid="deposit-address"]')?.getAttribute("data-address")?.[0]}${of('[data-testid="qr"]')?.getAttribute("data-text")?.[0]}`);
      };
      // After every change React makes, not once a frame: a frame that falls between two changes hides the wrong pair.
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      look();
    });
    await page.getByTestId("receive-coin").click();
    await page.getByTestId("pick-DOGE").click();
    await page.getByTestId("deposit-address").waitFor();
    await moment(page);
    const pairs = await page.evaluate(() => [...(window as unknown as { pairs: Set<string> }).pairs]);
    expect(pairs).toContain("LTC LL");
    expect(pairs).toContain("DOGE DD");
    expect(pairs.filter((pair) => /^LTC D|^DOGE L/.test(pair))).toEqual([]);
  });
});
