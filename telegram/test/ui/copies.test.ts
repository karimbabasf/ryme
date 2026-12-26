import { type Browser, type Page, webkit } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { all, back, beside, build, Gate, moment, Net, password, PretendTelegram, settled, visit } from "../../review/second/house";
import { usdcNear } from "../pretend-network";
import { freshAddresses } from "../support";
import type { Shipped } from "./joined";

/** What the third review found and only the whole app can show: it runs as it ships, in WebKit, with its real engine and Telegram's real script. */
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
const at = (id: string, on = page) => on.getByTestId(id);
const rich = () => {
  const net = new Net();
  net.holdings.set(usdcNear, 100_000_000n);
  net.depositAddresses = [...freshAddresses];
  return net;
};
async function open(isSaved = true) {
  const net = rich(), made = await settled(net);
  made.phone.notes.set("ryme.mark", JSON.stringify({ ...(JSON.parse(made.phone.notes.get("ryme.mark")!) as object), isChecked: isSaved }));
  page = await visit(browser, app, made.phone, net);
  await at("settings").waitFor();
  return { ...made, net };
}
async function receive(coin: string, network: string | null, on = page): Promise<string> {
  await at("receive", on).click();
  await at(`pick-${coin}`, on).click();
  if (network) await at(`network-${network}`, on).click();
  await at("deposit-address", on).waitFor();
  return (await at("deposit-address", on).getAttribute("data-address"))!;
}
/** From now on counts every state of the page with that address somewhere in it, also one that lasts a single frame. */
async function everShown(address: string): Promise<() => Promise<number>> {
  await page.evaluate((address) => {
    const state = Object.assign(window, { times: 0 }), look = () => document.documentElement.outerHTML.includes(address) && (state.times += 1);
    new MutationObserver(look).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }, address);
  return () => page.evaluate((address) => (window as unknown as { times: number }).times + (document.documentElement.outerHTML.includes(address) ? 1 : 0), address);
}
/** Holds back every answer of the safe place from now on, or has it fail. */
function slow(phone: PretendTelegram, how: "late" | "fails") {
  const real = phone.answer.bind(phone), gate = new Gate();
  phone.answer = ((type: string, data: { req_id?: string }) => {
    if (!type.startsWith("web_app_secure_storage")) return real(type, data);
    return how === "late" ? gate.wait().then(() => real(type, data)) : [["secure_storage_failed", { req_id: data.req_id, error: "UNKNOWN_ERROR" }]];
  }) as never;
  return { gate, end: () => void (phone.answer = real) };
}
const logOut = async (on: Page) => {
  await at("settings", on).click();
  await at("settings-log", on).click();
  await at("log-out", on).waitFor();
  await moment(on, 700);
  await at("log-out", on).click();
  await at("password", on).fill(password);
  await at("log-out-approve", on).click();
  await at("create", on).waitFor();
};

describe("an address that was on screen when the app was put away", () => {
  it.each([["its own, on TON", "GRAM", null], ["its own, on NEAR", "NEAR", null], ["a one-time one", "USDC", "base"]] as const)("is not on screen again after a log out in another copy: %s", async (_, coin, network) => {
    const { phone, net } = await open(), address = await receive(coin, network);
    await PretendTelegram.show(page, false);
    expect(await at("deposit-address").count()).toBe(0);
    const other = await beside(page, app, phone, net);
    await logOut(other);
    await PretendTelegram.show(other, false);
    const times = await everShown(address);
    await PretendTelegram.show(page, true);
    await at("create").waitFor();
    await moment(page, 1_000);
    expect([await times(), await all(page)]).toEqual([0, expect.stringContaining("The simple way to hold crypto")]);
  });

  it("waits for a phone that is slow to say whose wallet it holds, and is the same one when it says yes", async () => {
    const { phone, net } = await open(), address = await receive("USDC", "base");
    await PretendTelegram.show(page, false);
    const { gate, end } = slow(phone, "late"), times = await everShown(address);
    await PretendTelegram.show(page, true);
    // A phone that answers at once brings the address back with nothing flashing in its place.
    expect(Number(await at("deposit-wait").getByText("Getting an address").evaluate((line) => getComputedStyle(line).opacity))).toBeLessThan(0.5);
    await moment(page, 2_000);
    expect([await times(), await at("deposit-wait").innerText(), await at("copy").isDisabled()]).toEqual([0, "Getting an address", true]);
    gate.open();
    end();
    await at("deposit-address").waitFor();
    expect([await at("deposit-address").getAttribute("data-address"), await at("copy").isDisabled()]).toEqual([address, false]);
    // And what comes to it is still watched for.
    net.report(address, "PROCESSING");
    await at("outcome").waitFor();
    expect(await at("outcome").getAttribute("data-status")).toBe("moving");
  });

  it("is not shown on a guess when the phone does not say it at all, and one tap asks again", async () => {
    const { phone } = await open(), address = await receive("GRAM", null);
    await PretendTelegram.show(page, false);
    const { end } = slow(phone, "fails"), times = await everShown(address);
    await PretendTelegram.show(page, true);
    await at("deposit-failed").waitFor();
    expect([await times(), await at("deposit-failed").innerText()]).toEqual([0, expect.stringContaining("did not say whether your wallet is still on it")]);
    end();
    await at("deposit-failed").getByRole("button").click();
    await at("deposit-address").waitFor();
    expect(await at("deposit-address").getAttribute("data-address")).toBe(address);
  });
});

describe("Face ID for a new wallet", () => {
  const biometry = (phone: PretendTelegram) => phone.asked.filter((one) => /biometry_(request|update)/.test(one));
  const create = async (): Promise<void> => {
    await at("create").click();
    await at("next").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
    await page.getByLabel("I understand").check();
    await at("make").click();
    await at("settings").waitFor();
  };

  it("is asked for once, with nothing between Telegram's question and the face itself", async () => {
    const phone = new PretendTelegram();
    page = await visit(browser, app, phone, rich());
    await create();
    const from = phone.asked.indexOf("web_app_biometry_request_access");
    expect(phone.asked.slice(from, from + 3)).toEqual(["web_app_biometry_request_access", "web_app_biometry_update_token", "web_app_biometry_request_auth"]);
    expect(biometry(phone)).toHaveLength(3);
    expect(phone.token).not.toBe("");
  });

  it("who says no to the face has a wallet without it, and Settings turns it on later", async () => {
    const phone = new PretendTelegram(), real = phone.answer.bind(phone);
    phone.answer = (type, data) => (type === "web_app_biometry_request_auth" ? [["biometry_auth_requested", { status: "failed" }]] : real(type, data));
    page = await visit(browser, app, phone, rich());
    await create();
    expect([phone.token, (JSON.parse(phone.secrets.get("ryme.key.a")!) as { face: unknown }).face]).toEqual(["", null]);
    const turnOn = async () => {
      await at("password").fill(fresh);
      await at("password-approve").click();
    };
    await at("settings").click();
    await at("settings-turn").click();
    await turnOn();
    await expect.poll(() => at("password-problem").innerText()).toContain("Face ID is still off");
    phone.answer = real;
    await turnOn();
    await expect.poll(() => at("settings-turn").count()).toBe(0);
    expect(phone.token).not.toBe("");
  });
});

/** The tap that opens the sheet, and the one right after it. Both ways in, and both kinds of phone: with a button under the finger, and without. */
describe("a double tap on what opens the question", () => {
  const small = { width: 375, height: 590 }, large = { width: 390, height: 844 };
  it.each([[small], [large]] as const)("leaves the first question open and unanswered: %o", async (size) => {
    const { phone } = await open();
    await page.setViewportSize(size);
    await at("settings").click().then(() => moment(page, 700));
    const id = "settings-log", step = "only";
    for (const pause of [90, 160, 240, 320, 400]) {
      await at(id).scrollIntoViewIfNeeded();
      const box = (await at(id).boundingBox())!, spot = [box.x + box.width / 2, box.y + box.height / 2] as const;
      await page.mouse.click(...spot);
      await moment(page, pause);
      await page.mouse.click(...spot);
      await moment(page, 900);
      expect([await at("log-out-sheet").getAttribute("data-step"), phone.secrets.size], `${pause} ms apart`).toEqual([step, 1]);
      await at("log-out-sheet").waitFor();
      await back(page);
      await expect.poll(() => at("log-out-sheet").count()).toBe(0);
      await moment(page, 500);
    }
  });

  it("and a key counts at once, because nobody presses one twice by accident", async () => {
    const { phone } = await open();
    await at("settings").click();
    await moment(page, 700);
    await at("settings-log").focus();
    await page.keyboard.press("Enter");
    await at("log-out").waitFor({ state: "attached" });
    const since = await page.evaluate(() => {
      const start = performance.now();
      document.querySelector<HTMLElement>('[data-testid="log-out"]')!.focus();
      return start;
    });
    await page.keyboard.press("Enter");
    expect(await page.evaluate((start) => performance.now() - start, since)).toBeLessThan(450);
    await at("password").fill(password);
    await page.keyboard.press("Enter");
    await at("create").waitFor();
    expect(phone.secrets.size).toBe(0);
  });
});

it("an address from a moment ago is named before the last question: who pays it later loses that too", async () => {
  await open(false);
  await receive("USDC", "base");
  await back(page);
  await moment(page, 500);
  await at("settings").click();
  await at("settings-log").click();
  await at("log-out-anyway").click();
  await moment(page, 500);
  expect(await at("log-out-text").last().innerText()).toBe("Without the seed phrase nobody can bring it back, not even us. If somebody still pays an address you shared, that is lost too.");
});
