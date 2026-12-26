import { type Browser, type Page, webkit } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PretendNetwork } from "../../test/pretend-network";
import type { PretendPhone } from "../../test/pretend-phone";
import type { Shipped } from "../../test/ui/joined";
import { Cloud, IPhone, openPage } from "../clients";
import { all, back, build, moment, Net, password, phraseWords, PretendTelegram, settled, visit } from "./house";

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

/** A wallet nobody in here has seen before: the test words of the standard. */
const others = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const fresh = "three quiet words";
const accountIn = (phone: PretendTelegram): string | null => {
  const kept = phone.secrets.get("ryme.key.a") ?? phone.secrets.get("ryme.key.b");
  return kept === undefined ? null : (JSON.parse(kept) as { account: string }).account;
};
async function typeWords(page: Page, words: string): Promise<void> {
  await page.getByTestId("restore").click();
  await page.getByTestId("word-1").fill(words);
  await page.getByTestId("next").click();
  await page.getByTestId("new-password").fill(fresh);
  await page.getByTestId("new-password-again").fill(fresh);
  await page.getByTestId("next").click();
}

describe("M3. Nothing closes the way back to a wallet that is still on the phone without a clear yes", () => {
  /** Logged out and in again. The old key is on the phone, and the person does not take it back right now. */
  const passedBy = async () => {
    const net = new Net(), { phone, account } = await settled(net);
    phone.logout();
    phone.cloud.set("ryme_wallet", "1");
    const page = await visit(browser, app, phone, net);
    await page.getByText("Your wallet is still on this phone").waitFor();
    await page.getByTestId("shut-other").click();
    await page.getByTestId("restore").waitFor();
    return { page, phone, account };
  };

  it("not the 12 words of another wallet either: that is said or asked first", async () => {
    const { page, phone, account } = await passedBy();
    await typeWords(page, others);
    await moment(page, 3_000);
    // Once something else is in this login's place, Telegram hands nothing back (STORAGE_NOT_EMPTY).
    expect([null, account.id]).toContain(accountIn(phone));
  });

  it("and the page after it does not say that the key is not on this phone", async () => {
    const { page } = await passedBy();
    expect(await all(page)).not.toContain("Your key is not on this phone");
  });

  it("Sound: the words of the wallet that was left bring that wallet", async () => {
    const { page, phone, account } = await passedBy();
    await typeWords(page, phraseWords.join(" "));
    // Added with the fix: nobody can tell whose the old key is, so these words are asked about once as well.
    await page.getByTestId("close-old").click();
    await page.getByTestId("settings").waitFor();
    expect(accountIn(phone)).toBe(account.id);
  });

  it("Sound: a key that was closed off like that is not gone: after one more logout and login Telegram hands it back", async () => {
    const client = new IPhone(), net = new PretendNetwork(), place = globalThis as { window?: unknown }, before = place.window;
    const start = async () => {
      const page = await openPage(client);
      place.window = page.window;
      return net.app(page.phone as unknown as PretendPhone);
    };
    try {
      const first = await start(), old = await first.vault.create(fresh);
      (client.logout(), client.login());
      const second = await start();
      expect((await second.service.open()).kind).toBe("leftBehind");
      // The yes was added with the fix.
      await second.vault.restore(others.split(" "), fresh, true);
      (client.logout(), client.login());
      const third = await start();
      // Telegram's sheet lists both old storages by name and time, and the person picks (WebAppSecureStorage.swift). This model picks the older one.
      expect((await third.service.bringBack()).kind).toBe("locked");
      expect(third.wallet.account.id).toBe(old.id);
    } finally {
      place.window = before;
    }
  });

  it("Sound: 70 random lives of an iPhone never end in 'no wallet yet' or in a new wallet over an older one", async () => {
    const dice = (seed: number) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0), ((seed ^ (seed >>> 14)) >>> 0) / 4294967296);
    const wrong: string[] = [], seen = { opened: 0, empty: 0, made: 0 }, place = globalThis as { window?: unknown };
    for (let seed = 1; seed <= 70; seed += 1) {
      const roll = dice(seed), cloud = new Cloud(), client = new IPhone(cloud), net = new PretendNetwork(), life: string[] = [];
      for (let turn = 0; turn < 5; turn += 1) {
        const luck = roll();
        if (luck < 0.25) (client.logout(), client.login(), life.push("login"));
        else if (luck < 0.35) (client.keychain.clear(), life.push("passcode taken off"));
        client.sheet = roll() < 0.2 ? "closes" : "picks";
        client.givesTheSign = roll() < 0.8;
        cloud.trouble = roll() < 0.2 ? "unreadable" : null;
        client.shut.clear();
        if (roll() < 0.15) client.shut.add("ryme.key.a").add("ryme.key.b");
        const page = await openPage(client), before = place.window, finger = setInterval(() => page.window.dispatchEvent(new Event("pointerdown")), 25);
        place.window = page.window;
        try {
          const { service } = net.app(page.phone as unknown as PretendPhone);
          const hadOne = cloud.has("ryme_wallet") || [...client.keychain.keys()].some((name) => /ryme\.key\.[ab]$/.test(name));
          let door = await service.open();
          seen.opened += 1;
          if (door.kind === "leftBehind" && roll() < 0.6) door = await service.bringBack();
          life.push(door.kind);
          if (door.kind === "empty") seen.empty += 1;
          if (door.kind === "empty" && hadOne) wrong.push(`${seed}: empty after ${life.join(", ")}`);
          if (door.kind === "locked") continue;
          const isMade = await service.create(password).then(() => true, () => false);
          if (isMade) seen.made += 1;
          if (isMade && hadOne) wrong.push(`${seed}: a new one after ${life.join(", ")}`);
        } finally {
          clearInterval(finger);
          place.window = before;
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(seen.opened).toBe(350);
    expect(Math.min(seen.empty, seen.made)).toBeGreaterThan(30);
  });
});

describe("L2. What was typed is not there for whoever opens the phone next", () => {
  const away = async (page: Page) => {
    await PretendTelegram.show(page, false);
    await moment(page, 300);
    await PretendTelegram.show(page, true);
  };
  const open = async () => {
    const phone = new PretendTelegram();
    phone.cloud.set("ryme_wallet", "1");
    return visit(browser, app, phone, new Net());
  };
  it("the 12 words, after the app was put away", async () => {
    const page = await open();
    await page.getByTestId("restore").click();
    await page.getByTestId("word-1").fill(others);
    await away(page);
    const left = await page.locator("ol.cells input").evaluateAll((cells) => cells.map((cell) => (cell as HTMLInputElement).value).filter(Boolean));
    expect(left.length).toBe(0);
  });
  it("and a password, which one tap on the eye shows", async () => {
    const page = await open();
    await page.getByTestId("create").click();
    await page.getByTestId("next").click();
    await page.getByTestId("new-password").fill(fresh);
    await away(page);
    expect(await page.getByTestId("new-password").inputValue()).toBe("");
  });
});

describe("L3. Telegram's question about Face ID can be closed without an answer, and then the app goes on", () => {
  /** A tap beside the question: AlertComponent.swift closes it (dismissOnOutsideTap is true by default) and nobody tells the page. */
  const silent = (phone: PretendTelegram) => {
    const real = phone.answer.bind(phone);
    let isUp = false;
    phone.answer = (type, data) => (type === "web_app_biometry_request_access" ? ((isUp = true), []) : real(type, data));
    return () => expect.poll(() => isUp, { timeout: 15_000 }).toBe(true);
  };
  it("a new wallet is made, without Face ID", async () => {
    const phone = new PretendTelegram(), asked = silent(phone);
    const page = await visit(browser, app, phone, new Net());
    await page.getByTestId("create").click();
    await page.getByTestId("next").click();
    await page.getByTestId("new-password").fill(fresh);
    await page.getByTestId("new-password-again").fill(fresh);
    await page.getByTestId("next").click();
    await page.getByLabel("I understand").check();
    await page.getByTestId("make").click();
    // Added with the fix: the question is closed, and the person touches the page. Without a touch it takes a minute.
    await asked();
    await moment(page, 1_300);
    await page.mouse.click(60, 90);
    await expect.poll(() => page.getByTestId("settings").count(), { timeout: 15_000 }).toBe(1);
  });
  it("and in Settings it does not block every password after it", async () => {
    const net = new Net(), { phone } = await settled(net);
    phone.token = "";
    phone.isAllowed = false;
    silent(phone);
    const page = await visit(browser, app, phone, net), enter = async () => {
      await page.getByTestId("password").fill(password);
      await page.getByTestId("password-approve").click();
    };
    await enter();
    await page.getByTestId("settings").click();
    await page.getByTestId("settings-turn").click();
    await enter();
    await moment(page, 1_500);
    await back(page);
    await moment(page);
    await page.getByTestId("settings-backup").click();
    // Added when the backup got a first page.
    await page.getByTestId("show-words").click();
    await enter();
    // Changed with the password rule of 2026-12-19: the password is answered, and where a face opened this wallet it is not enough for the words.
    await expect.poll(() => page.getByTestId("password-problem").textContent(), { timeout: 15_000 }).toBe("Turn on Face ID in Settings first. Your seed phrase needs it too.");
  });
});
