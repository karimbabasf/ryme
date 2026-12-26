import { type Browser, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engine, send } from "../../test/engine";
import { PretendNetwork, usdcNear } from "../../test/pretend-network";
import type { Shipped } from "../../test/ui/joined";
import { all, back, beside, build, Gate, moment, Net, password, PretendTelegram, ready, settled, toReview, toSwap, visit } from "./house";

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
const rich = () => {
  const net = new Net();
  net.holdings.set(usdcNear, 100_000_000n);
  return net;
};
const warning = /may have gone through after all/;

/** A send that 1Click takes and whose answer never comes back. The line breaks when the gate opens. */
async function sendIntoSilence() {
  const net = rich(), { phone } = await settled(net), page = await visit(browser, app, phone, net), line = new Gate();
  await toReview(page);
  await ready(page);
  net.lost.set("submit-intent", line);
  await page.getByTestId("approve").click();
  await line.arrival;
  expect(net.submitted.length).toBe(1);
  net.lost.clear();
  return { net, phone, page, line };
}

describe("M1. A move that may have gone is said before the next one, to somebody who can read it", () => {
  it("also when the person left the page before the answer was lost", async () => {
    const { net, page, line } = await sendIntoSilence();
    for (let step = 0; step < 3; step += 1) await back(page).then(() => moment(page));
    line.open();
    await moment(page, 4_000);
    await toReview(page);
    await ready(page);
    await page.getByTestId("approve").click();
    await expect.poll(async () => net.submitted.length > 1 || warning.test(await all(page)), { timeout: 10_000 }).toBe(true);
    expect({ payments: net.submitted.length, warned: warning.test(await all(page)) }).toEqual({ payments: 1, warned: true });
  });

  it("and is on Home from the moment it left", async () => {
    const { page } = await sendIntoSilence();
    for (let step = 0; step < 3; step += 1) await back(page).then(() => moment(page));
    await page.getByTestId("total").waitFor();
    expect(await page.getByTestId("move").count()).toBe(1);
  });

  it("and is not used up by an approval that was called off", async () => {
    const net = new PretendNetwork(), { wallet } = await engine(net), stop = new AbortController(), byFace = { kind: "face", reason: "Test" } as const;
    net.submit = "acceptedButSilent";
    await wallet.approve(await wallet.estimate(send("10")), byFace);
    net.submit = "accepted";
    await wallet.refresh();
    // Back, right after the tap. The screen says nothing about an approval that was called off (approving.ts:28).
    const left = wallet.approve(await wallet.estimate(send("10")), byFace, stop.signal).catch(() => undefined);
    stop.abort();
    await left;
    await expect(wallet.approve(await wallet.estimate(send("10")), byFace)).rejects.toMatchObject({ trouble: { kind: "lastMayHaveGone" } });
    expect(net.submitted.length).toBe(1);
  });

  it("Sound: when the app was closed instead, the warning comes, once, and the second yes pays", async () => {
    const { net, phone, page, line } = await sendIntoSilence();
    await page.context().close();
    line.open();
    const again = await visit(browser, app, phone, net);
    await again.getByTestId("move").waitFor();
    await toReview(again);
    await ready(again);
    await again.getByTestId("approve").click();
    await again.getByText(warning).first().waitFor();
    expect(net.submitted.length).toBe(1);
  });
});

describe("M2. What a person walked away from is not paid", () => {
  it("Telegram is minimised before the face is asked: no Face ID comes up, and nothing leaves", async () => {
    const net = rich(), { phone } = await settled(net), page = await visit(browser, app, phone, net), price = new Gate();
    await toReview(page);
    await ready(page);
    const prompts = () => phone.asked.filter((one) => one === "web_app_biometry_request_auth").length, before = prompts();
    net.slow.set("quote", price);
    await page.getByTestId("approve").click();
    await price.arrival;
    // To look at the address in the chat again, for one.
    await PretendTelegram.show(page, false);
    price.open();
    await moment(page, 3_000);
    expect({ prompts: prompts() - before, payments: net.submitted.length }).toEqual({ prompts: 0, payments: 0 });
  });

  it("Sound: Back does that, also while the face is being read", async () => {
    const net = rich(), { phone } = await settled(net), page = await visit(browser, app, phone, net), real = phone.answer.bind(phone), prompt = new Gate();
    await toReview(page);
    await ready(page);
    phone.answer = ((type: string, data: object) => (type === "web_app_biometry_request_auth" ? prompt.wait().then(() => real(type, data)) : real(type, data))) as never;
    await page.getByTestId("approve").click();
    await prompt.arrival;
    await back(page);
    prompt.open();
    await moment(page, 2_500);
    expect(net.submitted.length).toBe(0);
  });
});

describe("L1. A worse price than the one that was read needs a new yes", () => {
  const worse = async (kind: "send" | "swap") => {
    const net = rich(), { phone } = await settled(net);
    phone.saysYes = false;
    const page = await visit(browser, app, phone, net);
    await page.getByTestId("password").fill(password);
    await page.getByTestId("password-approve").click();
    await (kind === "send" ? toReview(page) : toSwap(page));
    await ready(page);
    await page.getByTestId("approve").click();
    await page.getByTestId("password").waitFor();
    // The password takes half a minute to find, and the price falls 2.6% in that time.
    net.loss = 0.028;
    await moment(page, 29_000);
    await page.getByTestId("password").fill(password);
    await page.getByTestId("password-approve").click();
    await moment(page, 3_000);
    return net.submitted.length;
  };
  it("under the password sheet of a send", async () => expect(await worse("send")).toBe(0));
  it("and of a swap", async () => expect(await worse("swap")).toBe(0));
});

describe("Sound: two open copies", () => {
  it.each(["base", "ton"])("both at the Face ID prompt, both let go, %s: one payment, and the other copy says why", async (network) => {
    const net = rich(), { phone, account } = await settled(net);
    net.payTon(account.ton.address, 20_000_000_000n);
    const one = await visit(browser, app, phone, net), two = await beside(one, app, phone, net), real = phone.answer.bind(phone), both = new Gate();
    const what = network === "base" ? {} : { coin: "GRAM", to: "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", network: null };
    for (const page of [one, two]) await toReview(page, what);
    for (const page of [one, two]) await ready(page);
    let up = 0;
    phone.answer = ((type: string, data: object) => {
      if (type !== "web_app_biometry_request_auth") return real(type, data);
      if ((up += 1) === 2) both.open();
      return both.wait().then(() => real(type, data));
    }) as never;
    await Promise.all([one, two].map((page) => page.getByTestId("approve").click()));
    await expect.poll(async () => (await all(one)) + (await all(two)), { timeout: 15_000 }).toMatch(/This one was not sent/);
    // toncenter takes one request a second, so the copy that won may still be on its way there.
    await moment(one, 5_000);
    expect(net.submitted.length + net.tonPayments.length).toBe(1);
  });
});
