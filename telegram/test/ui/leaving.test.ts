import { type Browser, type Page, webkit } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { all, back, build, findThree, Gate, moment, Net, password, phraseWords, PretendTelegram, ready, settled, toReview, visit } from "../../review/second/house";
import { usdcNear } from "../pretend-network";
import type { Shipped } from "./joined";

/** Logging out of the app as it ships: WebKit, its real engine, Telegram's real script, a pretend Telegram and pretend services around it. */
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

const fresh = "three quiet words", warning = /may have gone through after all/;
const rich = (units = 100_000_000n) => {
  const net = new Net();
  net.holdings.set(usdcNear, units);
  return net;
};
const at = (id: string) => page.getByTestId(id);
/** Somebody's wallet with 100 USDC in it, whose words were typed once, or not. */
async function open(net: Net, isSaved = true) {
  const made = await settled(net);
  made.phone.cloud.set("ryme_wallet", "1");
  const mark = JSON.parse(made.phone.notes.get("ryme.mark")!) as object;
  made.phone.notes.set("ryme.mark", JSON.stringify({ ...mark, isChecked: isSaved }));
  page = await visit(browser, app, made.phone, net);
  await at("settings").waitFor();
  return made;
}
const again = async (phone: PretendTelegram, net: Net) => {
  await page.context().close();
  page = await visit(browser, app, phone, net);
};
async function create(): Promise<void> {
  await at("create").click();
  await at("next").click();
  await at("new-password").fill(fresh);
  await at("new-password-again").fill(fresh);
  await at("next").click();
  await page.getByLabel("I understand").check();
  await at("make").click();
  await at("settings").waitFor();
}
const ask = async () => {
  await at("settings").click();
  await at("settings-log").click();
  await at("log-out-sheet").waitFor();
  await moment(page, 700);
};
const title = () => page.getByRole("dialog").getByRole("heading").innerText();
async function hold(milliseconds = 2_200): Promise<void> {
  const box = (await at("log-out-hold").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await moment(page, milliseconds);
  await page.mouse.up();
}
/** The password, and then the face. */
async function approve(typed = password): Promise<void> {
  await at("password").fill(typed);
  await at("log-out-approve").click();
}
/** All three, to the end. */
async function leave(): Promise<void> {
  await at("log-out-anyway").click();
  await at("log-out-sure").click();
  await hold();
  await approve();
}
/** What is left on the phone and in the account that has to do with a key, or says that there is one. */
const left = (phone: PretendTelegram) => ({
  safe: [...phone.secrets.keys()], token: phone.token, cloud: [...phone.cloud.keys()], notes: [...phone.notes.keys()].filter((name) => !["ryme.moves", "ryme.left"].includes(name)),
});
const nothing = { safe: [], token: "", cloud: [], notes: [] };

describe("a wallet whose words are saved", () => {
  it("goes after one question, to Welcome, and the next start is at Welcome too", async () => {
    const net = rich(), { phone } = await open(net);
    await ask();
    expect(await title()).toBe("Log out?");
    await at("log-out").click();
    await approve();
    await at("create").waitFor();
    expect(left(phone)).toEqual(nothing);
    expect(await all(page)).toContain("The simple way to hold crypto");
    await moment(page, 1_000);
    expect(await all(page)).not.toMatch(/100|USDC/);
    await again(phone, net);
    await at("create").waitFor();
    expect(await all(page)).toContain("The simple way to hold crypto");
    // And Telegram logged out and in again has nothing to offer either.
    phone.logout();
    await again(phone, net);
    await at("create").waitFor();
    await create();
    expect(phone.secrets.size).toBe(1);
  });

  it("stays after 'Stay', Back, or a tap beside the sheet", async () => {
    const { phone } = await open(rich()), before = [...phone.secrets.values()];
    for (const leave of [() => at("log-out-stay").click(), () => back(page), () => page.mouse.click(195, 90)]) {
      if (await at("settings-log").count()) await at("settings-log").click();
      else await ask();
      await at("log-out-sheet").waitFor();
      await moment(page, 700);
      await leave();
      await expect.poll(() => at("log-out-sheet").count()).toBe(0);
    }
    expect([...phone.secrets.values()]).toEqual(before);
  });
});

describe("a wallet that was used and whose words are not saved", () => {
  it("asks three times, names the money, and leads to the backup first. After the check it asks once", async () => {
    const { phone } = await open(rich(), false);
    await ask();
    expect(await title()).toBe("Back up your seed phrase first");
    await at("log-out-anyway").click();
    expect(await title()).toBe("You'd lose $100.00");
    await at("log-out-sure").click();
    expect(await title()).toBe("Last chance");
    // A tap is not enough, nor half of it, nor a finger that slides away.
    await at("log-out-hold").click();
    await hold(1_200);
    const box = (await at("log-out-hold").boundingBox())!;
    await page.mouse.move(box.x + 90, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 90, box.y - 90, { steps: 4 });
    await moment(page, 2_400);
    await page.mouse.up();
    await moment(page, 400);
    expect([phone.secrets.size, await title()]).toEqual([1, "Last chance"]);
    await at("log-out-stay").click();
    await at("settings-log").click();
    await at("log-out-save").click();
    await at("show-words").click();
    await at("password").fill(password);
    await at("password-approve").click();
    await at("wrote").click();
    await findThree(page, phraseWords);
    await at("backup-leave").click();
    await at("settings-log").click();
    expect(await title()).toBe("Log out?");
  });

  it("says how old its number is when nobody could look since, and not only at what hour that was", async () => {
    const net = rich(), { phone, engine, carry } = await settled(net);
    await engine.service.snapshot();
    carry();
    phone.notes.set("ryme.mark", JSON.stringify({ ...(JSON.parse(phone.notes.get("ryme.mark")!) as object), isChecked: false }));
    const then = Date.now() - 3 * 86_400_000;
    phone.notes.set("ryme.balances", JSON.stringify({ ...(JSON.parse(phone.notes.get("ryme.balances")!) as object), read: then, readTon: then }));
    for (const host of ["free.rpc.fastnear.com", "near.drpc.org", "toncenter.com", "1click.chaindefuser.com", "api.hyperliquid.xyz"]) net.silent.add(host);
    page = await visit(browser, app, phone, net);
    await at("stale").waitFor();
    await ask();
    await at("log-out-anyway").click();
    expect([await title(), await at("log-out-text").last().innerText()]).toEqual(["You'd lose $100.00", expect.stringContaining("Ryme last looked 3 days ago.")]);
  });

  it("never has the dangerous button where it was just tapped: a double tap keeps the wallet", async () => {
    await open(rich(), false);
    await ask();
    const dangers = ["log-out-anyway", "log-out-sure", "log-out-hold"];
    for (const id of dangers.slice(0, 2)) {
      const box = (await at(id).boundingBox())!, spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await at(id).click();
      await moment(page, 700);
      const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)!.closest("button")?.dataset.testid, spot);
      expect(under, `after ${id}`).toBe("log-out-stay");
    }
    // And it is never the yellow one.
    expect(await page.locator(`.yellow:is(${dangers.map((id) => `[data-testid="${id}"]`).join()})`).count()).toBe(0);
  });

  it("goes after the hold, says that it works on it, and the same words bring it back", async () => {
    const net = rich(), { phone, account } = await open(net, false);
    await ask();
    await leave();
    await at("create").waitFor();
    expect(left(phone)).toEqual(nothing);
    await at("restore").click();
    await at("word-1").fill(phraseWords.join(" "));
    await at("next").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
    await at("total").waitFor();
    await expect.poll(() => at("total").textContent()).toContain("$100.00");
    expect((JSON.parse(phone.secrets.get("ryme.key.a")!) as { account: string }).account).toBe(account.id);
  });

  /** A phone gives a finger to the button it came down on, so the button never hears that it left. */
  it("takes a finger that holds still, and not one that slides off, has company, or is covered by a call", async () => {
    const { phone } = await open(rich(), false);
    await ask();
    await at("log-out-anyway").click();
    await at("log-out-sure").click();
    await moment(page, 700);
    const finger = (type: string, by = { x: 0, y: 0 }, pointerId = 7) =>
      at("log-out-hold").evaluate((button, { type, by, pointerId }) => {
        const { left, top, width, height } = button.getBoundingClientRect();
        button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch", isPrimary: pointerId === 7, pointerId, clientX: left + width / 2 + by.x, clientY: top + height / 2 + by.y }));
      }, { type, by, pointerId });
    for (const spoil of [() => finger("pointermove", { x: 0, y: -90 }), () => finger("pointerdown", { x: 20, y: 0 }, 8), () => finger("pointercancel"), () => page.evaluate(() => window.dispatchEvent(new Event("blur")))]) {
      await finger("pointerdown");
      await expect.poll(() => at("log-out-hold").getAttribute("data-held")).toBe("true");
      await moment(page, 600);
      await spoil();
      await expect.poll(() => at("log-out-hold").getAttribute("data-held")).toBeNull();
      await moment(page, 1_700);
      await finger("pointerup");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    }
    expect([phone.secrets.size, await title()]).toEqual([1, "Last chance"]);
    // A thumb that rolls a little still holds.
    await finger("pointerdown");
    await finger("pointermove", { x: 18, y: 12 });
    await approve();
    await at("create").waitFor();
    expect(left(phone)).toEqual(nothing);
  });

  it("is not left half asked: the phone was put away, and the questions start over", async () => {
    const { phone } = await open(rich(), false);
    await ask();
    await at("log-out-anyway").click();
    await at("log-out-sure").click();
    const box = (await at("log-out-hold").boundingBox())!;
    await page.mouse.move(box.x + 90, box.y + 20);
    await page.mouse.down();
    await moment(page, 900);
    await PretendTelegram.show(page, false);
    await moment(page, 1_600);
    await PretendTelegram.show(page, true);
    await page.mouse.up();
    expect([await at("log-out-sheet").count(), phone.secrets.size]).toEqual([0, 1]);
    await at("settings-log").click();
    expect(await title()).toBe("Back up your seed phrase first");
  });
});

describe("a wallet that was made a moment ago", () => {
  const made = async () => {
    const net = new Net(), phone = new PretendTelegram();
    page = await visit(browser, app, phone, net);
    await create();
    await at("first-run").waitFor();
    return { net, phone };
  };
  it("goes after one question, and after three once an address of it was shown or nobody could look", async () => {
    const { net, phone } = await made();
    await ask();
    expect([await title(), await at("log-out-text").innerText()]).toEqual(["Log out?", expect.stringContaining("This wallet is empty")]);
    await at("log-out-stay").click();
    net.silent.add("toncenter.com");
    await at("settings-log").click();
    expect(await title()).toBe("Back up your seed phrase first");
    net.silent.clear();
    await back(page);
    await moment(page);
    await back(page);
    await at("receive").click();
    await at("pick-GRAM").click();
    await at("deposit-address").waitFor();
    await back(page);
    await ask();
    expect(await title()).toBe("Back up your seed phrase first");
    await at("log-out-anyway").click();
    expect(await title()).toBe("You'd lose this wallet");
    expect(phone.secrets.size).toBe(1);
  });
});

describe("the lock screen", () => {
  const locked = async (isSaved: boolean) => {
    const net = rich(), made = await settled(net);
    const mark = JSON.parse(made.phone.notes.get("ryme.mark")!) as object;
    made.phone.notes.set("ryme.mark", JSON.stringify({ ...mark, isChecked: isSaved }));
    made.phone.saysYes = false;
    page = await visit(browser, app, made.phone, net);
    await at("password").waitFor();
    await back(page);
    return { ...made, net };
  };

  /** Ported from the iPhone's testLockedOutComesBackWithTheWords. */
  it("takes no wallet off the phone, not even with the password", async () => {
    const { phone } = await locked(true);
    // The first read of the balance is written down behind the lock, whenever it comes.
    await expect.poll(() => phone.notes.has("ryme.balances")).toBe(true);
    const before = left(phone);
    await at("locked-out").click();
    await at("word-1").waitFor();
    expect(await page.locator('[data-testid^="log-out"]').count()).toBe(0);
    expect(left(phone)).toEqual(before);
  });

  it("says what is wrong with the words before anybody picks a password", async () => {
    await locked(false);
    await at("locked-out").click();
    await at("word-1").fill("legal winner thank year wave sausage worth useful legal winner thank yellow");
    await at("next").click();
    await at("start-trouble").waitFor();
    expect(await at("start-trouble").innerText()).toContain("another wallet");
    expect(await at("new-password").count()).toBe(0);
  });

  it("and leads to the 12 words, which delete nothing", async () => {
    const { phone, account } = await locked(false);
    await at("locked-out").click();
    await at("word-1").fill(phraseWords.join(" "));
    await at("next").click();
    await at("new-password").fill(fresh);
    await at("new-password-again").fill(fresh);
    await at("next").click();
    await at("settings").waitFor();
    expect([...phone.secrets.values()].map((item) => (JSON.parse(item) as { account: string }).account)).toEqual([account.id]);
    expect(phone.token).not.toBe("");
  });
});

/** Ported from testLogOutAsksForTheFaceOrThePassword and testLockNow. In Telegram it is both. */
describe("who may log out, and Lock now", () => {
  it("takes the password and the face, and says that nothing happened when one of them is wrong", async () => {
    const { phone } = await open(rich()), before = left(phone);
    await ask();
    await at("log-out").click();
    await approve("not it at all");
    await at("log-out-problem").waitFor();
    expect(await at("log-out-problem").innerText()).toBe("You are still logged in. That password is not right.");
    phone.saysYes = false;
    await approve();
    await expect.poll(() => at("log-out-problem").innerText()).toContain("Face ID did not work");
    expect(left(phone)).toMatchObject({ safe: before.safe, token: before.token, cloud: before.cloud });
    phone.saysYes = true;
    await approve();
    await at("create").waitFor();
  });

  it("stays locked in front of the same face until somebody taps", async () => {
    await open(rich());
    await at("settings").click();
    await at("settings-lock").click();
    await at("locked-out").waitFor();
    expect(await page.locator(".ghosts *").count()).toBe(0);
    await moment(page, 1_500);
    expect(await at("total").count()).toBe(0);
    await at("approve").click();
    await at("total").waitFor();
  });
});

describe("a log out that does not go through", () => {
  it("says so, and the wallet works on", async () => {
    const net = rich(), { phone } = await open(net), real = phone.answer.bind(phone);
    await ask();
    phone.answer = (type, data) => (type === "web_app_secure_storage_save_key" ? [["secure_storage_failed", { req_id: data.req_id, error: "UNKNOWN_ERROR" }]] : real(type, data));
    await at("log-out").click();
    await approve();
    await at("log-out-problem").waitFor();
    expect(await at("log-out-problem").innerText()).toContain("You are still logged in");
    phone.answer = real;
    await at("log-out-stay").click();
    await back(page);
    await moment(page);
    await toReview(page);
    await ready(page);
    await at("approve").click();
    await expect.poll(() => net.submitted.length).toBe(1);
  });

  it("and where nobody can tell how it ended, nobody is told that it is done, by the page or by VoiceOver", async () => {
    const { phone } = await open(rich()), real = phone.answer.bind(phone), heard: string[] = [];
    await ask();
    await page.exposeFunction("hear", (text: string) => void heard.push(text));
    await page.evaluate(() => new MutationObserver(() => (window as unknown as { hear: (text: string) => void }).hear(document.getElementById("live")!.textContent!)).observe(document.getElementById("live")!, { childList: true, characterData: true, subtree: true }));
    // From the first thing that goes: before that the password could not even be tried.
    let isGoing = false;
    phone.answer = (type, data) => {
      isGoing ||= type === "web_app_secure_storage_save_key" || type === "web_app_secure_storage_clear";
      return isGoing && type.startsWith("web_app_secure_storage") ? [["secure_storage_failed", { req_id: data.req_id, error: "UNKNOWN_ERROR" }]] : real(type, data);
    };
    await at("log-out").click();
    await approve();
    await at("shut").waitFor();
    await expect.poll(() => heard.filter(Boolean).at(-1)).toBe("Ryme can't open yet");
    expect([heard.filter((text) => text.includes("logged out")), phone.secrets.size]).toEqual([[], 1]);
    // Where it is known it is said.
    phone.answer = real;
    await at("shut-action").click();
    await ask();
    await at("log-out").click();
    await approve();
    await at("create").waitFor();
    await expect.poll(() => heard.filter(Boolean).at(-1)).toBe("You are logged out");
  });

  it("without a network it says what is left, and the next start clears it", async () => {
    const net = rich(), { phone } = await open(net);
    await ask();
    phone.isCloudSilent = true;
    await at("log-out").click();
    await approve();
    await at("create").waitFor({ timeout: 15_000 });
    expect(await all(page)).toContain("your key is gone from this phone");
    expect(left(phone)).toEqual({ ...nothing, cloud: ["ryme_wallet"] });
    phone.isCloudSilent = false;
    await again(phone, net);
    await at("create").waitFor();
    expect(await all(page)).toContain("The simple way to hold crypto");
    await expect.poll(() => left(phone)).toEqual(nothing);
  });

  it("closed by the person in the middle of it: the next start has the whole wallet or none", async () => {
    for (const stopAt of [1, 2, 3, 4]) {
      const net = rich(), { phone } = await open(net), real = phone.answer.bind(phone);
      await ask();
      let count = 0;
      const dead = new Gate();
      phone.answer = ((type: string, data: object) => {
        if (/save_key|clear|update_token|custom_method/.test(type)) count += 1;
        if (count < stopAt) return real(type, data);
        dead.open();
        return [];
      }) as never;
      await at("log-out").click();
    await approve();
      await dead.wait();
      phone.answer = real;
      await again(phone, net);
      await at("settings").or(at("create")).waitFor();
      if (await at("settings").count()) {
        await expect.poll(() => at("total").textContent()).toContain("$100.00");
        expect(phone.notes.has("ryme.left")).toBe(false);
      } else await expect.poll(() => left(phone)).toEqual(nothing);
      await page.context().close();
    }
  });

  it("and a key from an earlier login of Telegram is said to be here, and can be brought back", async () => {
    const net = rich(), { phone } = await open(net);
    phone.old.set("ryme.key.a", phone.secrets.get("ryme.key.a")!);
    await ask();
    await at("log-out").click();
    await approve();
    await page.getByText("An older key is still here").waitFor();
    expect(phone.secrets.size).toBe(0);
    await at("shut-action").click();
    await at("locked-out").waitFor();
    expect(phone.secrets.size).toBe(1);
  });
});

/** The answer comes while nobody looks. It is news until its owner is back on the page that shows it. */
describe("an answer that came while the app was minimised", () => {
  const silenced = async () => {
    const net = rich(), { phone } = await open(net), line = new Gate();
    await page.clock.install();
    await toReview(page);
    await ready(page);
    net.silent.add("status");
    net.lost.set("submit-intent", line);
    await at("approve").click();
    await line.arrival;
    net.lost.clear();
    line.open();
    await page.locator('[data-testid="outcome"][data-status="checking"]').waitFor();
    await PretendTelegram.show(page, false);
    net.silent.delete("status");
    net.ahead += 20_000;
    await page.clock.runFor(20_000);
    await page.locator('[data-testid="outcome"][data-status="moving"]').waitFor();
    return { net, phone };
  };
  const sendAgain = async (net: Net) => {
    await toReview(page);
    await page.clock.runFor(1_000);
    await ready(page);
    await at("approve").click();
    await expect.poll(async () => net.submitted.length > 1 || warning.test(await all(page)), { timeout: 10_000 }).toBe(true);
    return { payments: net.submitted.length, isWarned: warning.test(await all(page)) };
  };

  it("has been seen by who comes back to that page", async () => {
    const { net } = await silenced();
    await PretendTelegram.show(page, true);
    await page.clock.runFor(1_000);
    for (let step = 0; step < 2; step += 1) await back(page).then(() => page.clock.runFor(800));
    if (await at("chart").count()) await back(page).then(() => page.clock.runFor(800));
    expect(await sendAgain(net)).toEqual({ payments: 2, isWarned: false });
  });

  it("and by nobody when the wallet locked meanwhile: the warning comes before the next one", async () => {
    const { net, phone } = await silenced();
    net.ahead += 6 * 60_000;
    await page.clock.fastForward(6 * 60_000);
    phone.saysYes = false;
    await PretendTelegram.show(page, true);
    await page.clock.runFor(1_000);
    await at("password").waitFor();
    expect(await at("outcome").count()).toBe(0);
    phone.saysYes = true;
    await at("password").fill(password);
    await at("password-approve").click();
    await page.clock.runFor(1_000);
    expect(await sendAgain(net)).toEqual({ payments: 1, isWarned: true });
  });
});
