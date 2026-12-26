import { type Browser, chromium, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findThree } from "../../review/second/house";
import { PretendTelegram, ship, type Shipped } from "../ui/joined";

/**
 * The joined app as it ships, on the real services: a new wallet with nothing in it, inside a stand-in for the Telegram app.
 * Reads, dry quotes and addresses only. Its words are never printed.
 */
let app: Shipped;
beforeAll(async () => void (app = await ship()), 60_000);
afterAll(() => app?.close());

const password = "three quiet words";
const friend = "0x52908400098527886E0F7030069857D2E4169EE7";
const usdc = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const hosts = ["1click.chaindefuser.com", "free.rpc.fastnear.com", "near.drpc.org", "api.hyperliquid.xyz", "toncenter.com"];

describe.each([["WebKit", webkit], ["Chromium", chromium]] as const)("the app on the live services, %s", (name, kind) => {
  const phone = new PretendTelegram(), said: string[] = [], asked: { url: string; body: string }[] = [], own: Record<string, string> = {};
  let browser: Browser, page: Page, words: string[] = [];
  const at = (id: string) => page.getByTestId(id);
  const open = async (on = phone): Promise<void> => {
    await page?.context().close();
    ({ page } = await on.open(browser, app.url, said));
    page.on("request", (request) => asked.push({ url: request.url(), body: request.postData() ?? "" }));
  };
  const back = () => page.evaluate(() => (window as unknown as { Telegram: { WebView: { receiveEvent: (event: string, data: object) => void } } }).Telegram.WebView.receiveEvent("back_button_pressed", {}));
  const address = () => at("deposit-address").getAttribute("data-address");
  /** The address of a coin on a network, with the page it is on left open. */
  const receive = async (coin: string, network?: string): Promise<string> => {
    await at("receive").click();
    await at("search").fill(coin);
    await at(`pick-${coin}`).click();
    if (network) await at(`network-${network}`).click();
    await at("deposit-address").waitFor({ timeout: 40_000 });
    return (await address())!;
  };
  const ownAddresses = async (): Promise<Record<string, string>> => {
    const found: Record<string, string> = {};
    for (const coin of ["NEAR", "GRAM"]) {
      found[coin] = await receive(coin);
      await back();
      await at("deposit-address").waitFor({ state: "detached" });
    }
    return found;
  };

  beforeAll(async () => void (browser = await kind.launch()));
  afterAll(() => browser?.close());

  test("makes a wallet, and shows what it holds and today's prices", async () => {
    await open();
    await at("create").click();
    await at("next").click();
    await at("new-password").fill(password);
    await at("new-password-again").fill(password);
    await at("next").click();
    await page.getByLabel("I understand").check();
    const start = Date.now();
    await at("make").click();
    await at("total").waitFor();
    console.log(`${name}: new wallet to balance ${Date.now() - start} ms`);
    expect(await at("total").textContent()).toContain("$0.00");
    expect(await at("first-run").count()).toBe(1);
    expect(await at("send").isEnabled()).toBe(true);
    const price = Number((await at("coin-BTC").locator(".coin-value").textContent())!.replace(/[$,]/g, ""));
    expect(price).toBeGreaterThan(5_000);
    expect(await page.locator(".coin").count()).toBeGreaterThanOrEqual(24);
    expect(await page.getByText("No price").count()).toBe(0);
  });

  test("draws the chart of every range", async () => {
    await at("coin-BTC").click();
    const seen = new Set<string>();
    // The words under the price belong to the line that is drawn, not to the button that was pressed.
    for (const [range, says] of [["1H", "past hour"], ["1W", "past week"], ["1M", "past month"], ["1Y", "past year"], ["1D", "today"]] as const) {
      await page.locator(".coin[data-open] .ranges").getByText(range, { exact: true }).click();
      await expect.poll(() => page.locator(".coin[data-open] .price-change").textContent(), { timeout: 20_000 }).toContain(says);
      const line = (await page.locator(".coin[data-open] .chart path").first().getAttribute("d")) ?? "";
      expect(line.length).toBeGreaterThan(200);
      seen.add(line);
    }
    expect(seen.size).toBe(5);
    // Nothing of it is held, and its three buttons are there all the same.
    expect([await at("coin-send").count(), await at("coin-receive").count(), await at("coin-swap").count()]).toEqual([1, 1, 1]);
    await at("coin-BTC").click();
  });

  test("backs up its 12 words, behind the password", async () => {
    await at("settings").click();
    expect(await at("settings-backup").textContent()).toContain("Not backed up yet");
    await at("settings-backup").click();
    await at("show-words").click();
    await at("password").fill("not it at all");
    await at("password-approve").click();
    await expect.poll(() => at("password-problem").textContent()).toBe("That password is not right.");
    await at("password").fill(password);
    await at("password-approve").click();
    await at("words").waitFor();
    words = await at("words").locator("li").evaluateAll((all) => all.map((one) => one.lastChild!.textContent!.trim()));
    expect(words.length === 12 && words.every((word) => /^[a-z]{3,8}$/.test(word))).toBe(true);
    await at("wrote").click();
    await findThree(page, words);
    await at("backup-leave").click();
    await expect.poll(() => at("settings-backup").textContent()).toContain("Your seed phrase is on paper");
    await back();
    await at("settings").waitFor();
  });

  test("gives an address on three networks, with the least to send, and watches", async () => {
    const shapes = [["USDC", "base", /^0x[0-9a-fA-F]{40}$/], ["BTC", undefined, /^(bc1|1|3)[0-9a-zA-Z]{25,61}$/], ["SOL", undefined, /^[1-9A-HJ-NP-Za-km-z]{32,44}$/]] as const;
    for (const [coin, network, shape] of shapes) {
      expect(await receive(coin, network)).toMatch(shape);
      const least = await at("deposit-minimum").textContent();
      expect(least).toMatch(new RegExp(`^[0-9.,]+ ${coin} \\(\\$[0-9.]+\\)$`));
      expect(await at("watching").textContent()).toContain(`Watching for your ${coin}`);
      console.log(`${name}: ${coin}, at least ${least}`);
      await back();
      await at("deposit-address").waitFor({ state: "detached" });
    }
  });

  test("locks, and opens with the face or the password, with the balance on screen in time", async () => {
    Object.assign(own, await ownAddresses());
    expect([own.NEAR, own.GRAM]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^UQ[\w-]{46}$/)]);
    phone.saysYes = false;
    await open();
    await at("password").fill(password);
    await at("password-approve").click();
    await at("total").waitFor();
    phone.saysYes = true;
    const times: number[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const start = Date.now();
      await open();
      await at("total").waitFor();
      times.push(Date.now() - start);
    }
    console.log(`${name}: from nothing to the balance, behind Face ID: ${times.join(", ")} ms`);
    expect(Math.min(...times)).toBeLessThan(1_500);
  });

  test("refuses a swap and a send of money that is not there", async () => {
    // One lie, from one service: 5 USDC. What the app then asks and is told is real.
    let isLying = true;
    await page.route(/fastnear|drpc/, async (route) => {
      const body = route.request().postData() ?? "", given = /"args_base64":"([^"]+)"/.exec(body)?.[1], { token_ids = [] } = JSON.parse(given ? Buffer.from(given, "base64").toString() : "{}") as { token_ids?: string[] };
      const said = body.includes("mt_tokens_for_owner") ? [{ token_id: usdc }] : body.includes("mt_batch_balance_of") ? token_ids.map((id) => (id === usdc ? "5000000" : "0")) : null;
      if (!isLying || !said) return route.continue();
      await route.fulfill({ json: { jsonrpc: "2.0", id: "1", result: { result: [...Buffer.from(JSON.stringify(said))], block_height: 1, block_hash: "x", logs: [] } }, headers: { "access-control-allow-origin": "*" } });
    });
    await at("coin-USDC").locator(".coin-under").filter({ hasText: /\u00b7 \$[45]\./ }).waitFor({ timeout: 40_000 });
    const before = asked.length, sent = () => asked.slice(before).filter(({ url, body }) => url.includes("submit-intent") || (url.endsWith("/quote") && !body.includes('"dry":true')));

    await at("coin-USDC").click();
    await at("coin-swap").click();
    await at("amount").fill("10");
    expect(await at("approve").textContent()).toBe("Not enough USDC");
    await at("amount").fill("3");
    await expect.poll(() => at("approve").isEnabled(), { timeout: 30_000 }).toBe(true);
    console.log(`${name}: 3 USDC would bring ${await page.locator(".details-least").textContent()}`);
    isLying = false;
    await at("approve").click();
    await expect.poll(() => at("approve").textContent(), { timeout: 30_000 }).toBe("Not enough USDC");
    expect(await at("outcome").count()).toBe(0);
    isLying = true;
    await back();
    await at("coin-send").waitFor();

    await at("coin-send").click();
    await at("address").fill(friend);
    await at("network-base").click();
    await at("amount").fill("10");
    expect(await at("review").textContent()).toBe("Not enough USDC");
    await at("amount").fill("3");
    await at("review").click();
    await at("review-page").waitFor({ timeout: 30_000 });
    expect(await at("review-address").getAttribute("data-address")).toBe(friend);
    await expect.poll(() => at("approve").isEnabled()).toBe(true);
    console.log(`${name}: 3 USDC would arrive as ${await at("review-arrives").textContent()}`);
    isLying = false;
    await at("approve").click();
    await at("review-trouble").waitFor({ timeout: 30_000 });
    expect(await at("review-trouble").textContent()).toBe("Your money has not moved. It is more than you have.");
    expect(sent()).toEqual([]);
    expect(await at("outcome").count()).toBe(0);
  });

  test("comes back on another phone from its 12 words, with the same addresses", async () => {
    const other = new PretendTelegram();
    await open(other);
    await at("restore").click();
    await at("word-1").fill(words.join(" "));
    await at("next").click();
    await at("new-password").fill("another quiet word");
    await at("new-password-again").fill("another quiet word");
    await at("next").click();
    await at("total").waitFor();
    expect(await ownAddresses()).toEqual(own);
  });

  test("told nobody its secrets, asked nobody else, and said nothing on the console", async () => {
    const everything = [...asked.map(({ url, body }) => url + body), ...phone.notes.values(), ...said, JSON.stringify(await page.evaluate(() => [{ ...localStorage }, { ...sessionStorage }]))].join("\n");
    const secrets = [password, "another quiet word", ...words.slice(1).map((word, i) => `${words[i]} ${word}`), ...words.slice(1).map((word, i) => `"${words[i]}","${word}"`)];
    expect(secrets.filter((secret) => everything.includes(secret)).length).toBe(0);
    const reached = new Set(asked.map(({ url }) => new URL(url).host));
    expect([...reached].filter((host) => !hosts.includes(host) && host !== new URL(app.url).host)).toEqual([]);
    // Browsers write down every "no" from a service. Finding the least to send is asking until 1Click stops saying it, and
    // toncenter takes one question a second, which five starts in a row are too many for. The app asks again by itself.
    expect(said.filter((one) => !/^Failed to load resource: the server responded with a status of (400|429)/.test(one))).toEqual([]);
  });
});
