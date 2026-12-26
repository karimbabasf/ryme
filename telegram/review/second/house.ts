import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { NoAnswer } from "../../src/engine/http";
import { signingKey } from "../../src/engine/quote";
import { PretendNetwork, Venue } from "../../test/pretend-network";
import { Gate, PretendPhone } from "../../test/pretend-phone";
import { password, phraseWords } from "../../test/support";
import { PretendTelegram, ship, type Shipped } from "../../test/ui/joined";

/**
 * The whole app as it ships, in a real browser: its screens, its real engine, the real telegram-web-app.js, a pretend Telegram
 * around it and the pretend 1Click, NEAR, Hyperliquid and TON behind it. One thing is changed in the built files: 1Click's
 * public key is the pretend one's, because nobody here can sign as 1Click.
 */
const venue = new Venue();

export async function build(): Promise<Shipped> {
  const app = await ship(), files = readdirSync(join(app.folder, "assets")).filter((name) => name.endsWith(".js"));
  let changed = 0;
  for (const name of files) {
    const path = join(app.folder, "assets", name), text = readFileSync(path, "utf8");
    if (!text.includes(signingKey)) continue;
    writeFileSync(path, text.replaceAll(signingKey, venue.publicKey));
    changed += 1;
  }
  if (changed !== 1) throw new Error(`1Click's key is in ${changed} files`);
  return app;
}

/** The pretend services, on this computer's own clock. `ahead` moves it. */
export class Net extends PretendNetwork {
  override readonly venue = venue;
  ahead = 0;
  /** The request arrives and is carried out, and its answer never gets back: the line is dead until the gate opens, and then it breaks. */
  readonly lost = new Map<string, Gate>();

  constructor() {
    super();
    Object.defineProperty(this, "now", { get: () => Date.now() + this.ahead, set: () => undefined });
    const answer = this.http;
    this.http = async (request) => {
      const route = new URL(request.url).pathname.split("/").at(-1)!, gate = this.lost.get(route), said = await answer(request);
      if (!gate) return said;
      await gate.wait();
      throw new NoAnswer();
    };
  }
}

export const face = { kind: "face" } as const;
export { Gate, password, phraseWords, PretendTelegram };

/** A phone with the sample wallet on it. Its words and its password are in the tests for everybody to read, and nothing is on it. */
export async function settled(net: Net, phone = new PretendTelegram()) {
  const before = new PretendPhone(), engine = net.app(before, { hardness: undefined });
  await engine.service.open();
  await engine.service.restore([...phraseWords], password);
  await engine.service.open();
  const carry = () => {
    phone.secrets.clear();
    for (const [key, value] of before.secrets.items) phone.secrets.set(key, value);
    for (const [key, value] of before.notes.items) phone.notes.set(key, value);
    phone.token = before.face.token!;
    phone.isAllowed = true;
  };
  carry();
  return { phone, engine, before, carry, account: engine.wallet.account };
}

/** Opens it. Everything the page asks of a service goes to `net`. */
export async function visit(browser: Browser, app: Shipped, phone: PretendTelegram, net: Net, said: string[] = []): Promise<Page> {
  const { page } = await phone.open(browser, "about:blank", said);
  await connect(page, net);
  // A new wallet gets the guide, whenever nothing lies over Home. test/ui/guide.test.ts walks it, everybody else skips it.
  await page.addLocatorHandler(page.getByTestId("guide-skip"), (skip) => skip.click());
  await phone.go(page, app.url);
  return page;
}

async function connect(page: Page, net: Net): Promise<void> {
  await page.route(/^https:/, async (route) => {
    const request = route.request(), headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    try {
      const { status, body } = await net.http({ url: request.url(), method: request.method() as "GET", body: request.postData(), timeout: 0 });
      await route.fulfill({ status, headers, contentType: "application/json", body: Buffer.from(body) });
    } catch {
      await route.abort().catch(() => undefined);
    }
  });
}

type Proxy = { __native: (type: string, data: string) => Promise<[string, object][]>; TelegramGameProxy: { receiveEvent: (event: string, data: object) => void }; TelegramWebviewProxy: object };
/** The app a second time, beside the first one: the same phone, the same storage, the same browser profile. */
export async function beside(first: Page, app: Shipped, phone: PretendTelegram, net: Net): Promise<Page> {
  const page = await first.context().newPage();
  await page.exposeFunction("__native", (type: string, data: string) => phone.answer(type, (JSON.parse(data) as object | null) ?? {}));
  await page.addInitScript(() => {
    const native = window as unknown as Proxy;
    native.TelegramWebviewProxy = { postEvent: (type: string, data: string) => void native.__native(type, data || "{}").then((replies) => replies.forEach(([event, what]) => native.TelegramGameProxy.receiveEvent(event, what))) };
  });
  await connect(page, net);
  await phone.go(page, app.url);
  return page;
}

/** Reads what the person at the phone can see right now. */
export const seen = (page: Page, id: string): Promise<string> => page.getByTestId(id).last().innerText();
/** Telegram's own Back button. */
export const back = (page: Page): Promise<void> =>
  page.evaluate(() => (window as unknown as { Telegram: { WebView: { receiveEvent: (event: string, data: object) => void } } }).Telegram.WebView.receiveEvent("back_button_pressed", {}));

export const friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00";
/** The way a person gets to the review of a send. */
export async function toReview(page: Page, { coin = "USDC", amount = "10", to = friend, network = "base" as string | null } = {}): Promise<void> {
  await page.getByTestId("total").waitFor();
  await page.getByTestId(`coin-${coin}`).click();
  await page.locator('#frame [data-testid="coin-send"]').click();
  await page.getByTestId("address").fill(to);
  if (network) await page.getByTestId(`network-${network}`).click();
  await page.getByTestId("amount").fill(amount);
  await page.getByTestId("review").click();
  await page.getByTestId("review-page").waitFor();
}
export async function toSwap(page: Page, amount: string | null = "10", coin = "USDC"): Promise<void> {
  await page.getByTestId("total").waitFor();
  await page.getByTestId(`coin-${coin}`).click();
  await page.locator('#frame [data-testid="coin-swap"]').click();
  if (amount) await page.getByTestId("amount").fill(amount);
}
/** The check that ends the backup since 2026-12-19: three words of the paper, each picked out of four. */
export async function findThree(page: Page, words: readonly string[]): Promise<void> {
  for (let turn = 1; turn <= 3; turn += 1) {
    await page.getByText(`${turn} of 3`).first().waitFor();
    const place = Number(/\d+/.exec(await page.getByTestId("question").last().innerText())![0]);
    await page.getByRole("button", { name: words[place - 1]!, exact: true }).click();
  }
  await page.getByTestId("backup-done").waitFor();
}
/** The last button can be pressed: the price on screen is the one for what is on screen. */
export const ready = (page: Page, within = 8_000): Promise<void> => page.locator('[data-testid="approve"]:not([disabled])').last().waitFor({ timeout: within });
export const isReady = (page: Page, within = 8_000): Promise<boolean> => ready(page, within).then(() => true, () => false);
/** Everything that can be read on the page, on one line. */
export const all = async (page: Page): Promise<string> => (await page.locator("body").innerText()).replace(/\s*\n+\s*/g, " / ");
export const moment = (page: Page, milliseconds = 800): Promise<void> => page.waitForTimeout(milliseconds);
