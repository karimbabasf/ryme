import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hours, minutes } from "../../src/engine/clock";
import { makeLocks } from "../../src/engine/locks";
import { showNetwork } from "../../src/engine/show";
import { PretendNetwork, usdcNear } from "../pretend-network";
import { PretendPhone, tick } from "../pretend-phone";
import { byPassword, face, password, phrase, phraseWords, problem, sampleKeys, some } from "../support";
import { Android, type Client, Cloud, everywhere, IPhone, openPage } from "../../review/clients";

/** The key, over the two Telegram clients as they are. A promise per test: red means the finding is there. */
let net: PretendNetwork;
beforeEach(() => {
  net = new PretendNetwork();
});

/** The app as somebody opens it in that client, one copy at a time. */
async function open(client: Client) {
  const page = await openPage(client, everywhere), app = net.app(page.phone as never, { locks: makeLocks(undefined) });
  return { ...app, page, door: (await app.service.open()).kind };
}
const itemOf = (page: Awaited<ReturnType<typeof openPage>>, key: string): Promise<string | null> =>
  new Promise((resolve, reject) => page.telegram.SecureStorage.getItem(key, (error, value) => (error ? reject(new Error(error)) : resolve(value))));
const restoreItem = (page: Awaited<ReturnType<typeof openPage>>, key: string): Promise<string> =>
  new Promise((resolve) => page.telegram.SecureStorage.restoreItem(key, (error, value) => resolve(error ?? (value ? "restored" : "nothing"))));

describe("F1. A face, or the phone's passcode, never leads to the 12 words", () => {
  /**
   * Telegram for iPhone sets `isInspectable = true` on every Mini App (WebAppWebView.swift:198), and its own docs tell anyone
   * how to attach Safari: core.telegram.org/bots/webapps, "Debug Mode for Mini Apps". The token's key is .userPresence, so the
   * passcode opens it. What follows is typed into that console. It calls nothing of the wallet's code.
   */
  it("not even for somebody who holds the phone, its passcode, a cable and a Mac", async () => {
    const iphone = new IPhone(), owner = await open(iphone);
    await owner.service.restore(phraseWords, password);
    expect(owner.service.hasFace()).toBe(true);

    iphone.passesWith = "passcode";
    const thief = await openPage(iphone), { BiometricManager } = thief.telegram;
    const kept = JSON.parse((await itemOf(thief, "ryme.key.a"))!) as { account: string; ton: { address: string; key: string }; face: { iv: string; box: string } };
    const token = await new Promise<string>((resolve) => BiometricManager.authenticate({}, (passed, given) => resolve(passed ? given! : "")));
    const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "base64"));
    const key = await crypto.subtle.importKey("raw", bytes(token), "AES-GCM", false, ["decrypt"]);
    const additionalData = new TextEncoder().encode(["ryme", 2, "face", kept.account, kept.ton.address, kept.ton.key].join("|"));
    const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(kept.face.iv), additionalData }, key, bytes(kept.face.box)).then((plain) => new Uint8Array(plain), () => null);
    // It does open, and what is in it are the two signing keys: the money, and nothing that leads to the words.
    const { near, ton } = sampleKeys(), secret = (key: object) => [...(key as { secret: Uint8Array }).secret];
    expect([...opened!]).toEqual([...secret(near), ...secret(ton)]);
    for (let from = 0; from + 16 <= opened!.length; from += 1) expect(entropyToMnemonic(opened!.slice(from, from + 16), wordlist)).not.toBe(phrase);
  });

  it("and a face still opens the wallet and signs a swap and a payment, for the same two accounts", async () => {
    const iphone = new IPhone(), { service, vault, wallet } = await open(iphone);
    await service.restore(phraseWords, password);
    const { near, ton } = sampleKeys();
    // Changed for the third review: the vault is told whose wallet it is asked for (H1). What is proved is the same.
    expect(await vault.withKeys(near.hex, { kind: "face", reason: "x" }, async (keys) => [keys.near.hex, keys.ton.hex])).toEqual([near.hex, ton.hex]);
    net.holdings.set(usdcNear, 100_000_000n);
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    await service.snapshot();
    const swap = await service.swapQuote({ from: "USDC", to: "ETH", pay: some("10", 6), slippage: 0.005 });
    expect((await service.swap(swap, face)).status.kind).toBe("moving");
    const pay = await service.sendQuote({ coin: "GRAM", network: showNetwork("ton"), address: "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", amount: some("1", 9) });
    expect((await service.send(pay, face)).status.kind).toBe("moving");
    expect([net.submitted.length, net.tonPayments.length]).toEqual([1, 1]);
  });
});

describe("F2. A wallet that this Telegram account had is never 'no wallet yet'", () => {
  async function phoneWithWallet(): Promise<IPhone> {
    const iphone = new IPhone(), first = await open(iphone);
    expect(first.door).toBe("empty");
    await first.service.create(password);
    expect((await open(iphone)).door).toBe("locked");
    return iphone;
  }

  const out = (iphone: IPhone) => (iphone.logout(), iphone.login());

  it("after a logout and a login on the same iPhone: Telegram gives the key back, and the wallet is as it was", async () => {
    const iphone = await phoneWithWallet(), { account } = JSON.parse([...iphone.keychain.values()][0]!) as { account: string };
    out(iphone);
    expect(iphone.keychain.size).toBe(1);
    const { door, service, store, wallet } = await open(iphone);
    expect(door).toBe("leftBehind");
    expect(await service.bringBack()).toEqual({ kind: "locked" });
    await service.unlock(byPassword());
    expect(wallet.account.id).toBe(account);
    // The moves of before are not in this login, so nothing leaves until an older signature can't run any more.
    expect(await store.lostAt()).toBe(net.now);
    // The secret behind the face went with the logout. The owner turns it on again, with the password.
    expect([service.hasFace(), (await problem(service.unlock(face))).kind]).toEqual([false, "faceRefused"]);
    await service.turnOnFace(password);
    await service.unlock(face);
    expect((await open(iphone)).door).toBe("locked");
  });

  it("and the way back to that key is not closed by 'Create a wallet'", async () => {
    const iphone = await phoneWithWallet();
    out(iphone);
    // Telegram would hand the old key back right now, for one tap of the owner.
    const copy = new Map(iphone.keychain);
    expect(await restoreItem(await openPage(iphone), "ryme.key.a")).toBe("restored");
    iphone.keychain.clear();
    copy.forEach((value, key) => iphone.keychain.set(key, value));

    const { service } = await open(iphone);
    expect(await problem(service.create("another password"))).toEqual({ kind: "oldWallet" });
    expect(await restoreItem(await openPage(iphone), "ryme.key.a")).toBe("restored");
  });

  /** A password was changed once, so the key is in the other slot. And the app was once stopped inside its own test of the storage. */
  it("also when it is in slot b, or when the app was stopped between writing its test item and taking it away", async () => {
    for (const leave of [async (iphone: IPhone) => (await open(iphone)).service.changePassword("a second password", byPassword()), async () => undefined]) {
      const iphone = await phoneWithWallet();
      await leave(iphone);
      out(iphone);
      await new Promise<void>((resolve) => void openPage(iphone).then((page) => page.telegram.SecureStorage.setItem("ryme.check", "left by a kill", () => resolve())));
      const { door, service } = await open(iphone);
      expect([door, (await service.bringBack()).kind]).toEqual(["leftBehind", "locked"]);
    }
  });

  /** The iPhone says nothing when its sheet is closed. Waiting for an answer would be the last thing the app ever does. */
  it("when the person closes Telegram's sheet, nothing hangs, nothing is empty, and the next try still works", async () => {
    const iphone = await phoneWithWallet();
    out(iphone);
    iphone.sheet = "closes";
    const { page, service } = await open(iphone);
    vi.stubGlobal("window", page.window);
    try {
      const asked = service.bringBack();
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      page.window.dispatchEvent(new Event("pointerdown"));
      expect(await asked).toEqual({ kind: "leftBehind" });
      expect(await problem(service.create("another password"))).toEqual({ kind: "oldWallet" });
      iphone.sheet = "picks";
      expect(await service.bringBack()).toEqual({ kind: "locked" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("nor from a client that gives no sign of the old key: then Telegram is simply asked for it", async () => {
    const iphone = await phoneWithWallet();
    out(iphone);
    iphone.givesTheSign = false;
    expect((await open(iphone)).door).toBe("locked");
    out(iphone);
    iphone.sheet = "closes";
    const page = await openPage(iphone), { service } = net.app(page.phone as never, { locks: makeLocks(undefined) });
    vi.stubGlobal("window", page.window);
    try {
      const opened = service.open();
      await new Promise((resolve) => setTimeout(resolve, 1_100));
      page.window.dispatchEvent(new Event("pointerdown"));
      expect(await opened).toEqual({ kind: "leftBehind" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /** Both reads say nothing, a test item can be written and read, and still there is something in this login's own place. */
  it("nor when the key is here and its read fails every time: that is a phone that can't say, and nothing is written over it", async () => {
    const iphone = await phoneWithWallet(), [kept] = [...iphone.keychain];
    iphone.shut.add("ryme.key.a");
    const { door, service } = await open(iphone);
    expect(door).toBe("unreadable");
    for (const isOldLost of [false, true]) await problem(service.create("another password", isOldLost));
    await problem(service.restore(phraseWords, "another password"));
    expect([...iphone.keychain]).toEqual([kept]);
  });

  it("on a new iPhone, while the key is in the old one: only the 12 words, or a word of the owner, lead on", async () => {
    const old = await phoneWithWallet(), fresh = new IPhone(old.cloud), { door, service } = await open(fresh);
    expect(door).toBe("keyGone");
    expect(await problem(service.create("another password"))).toEqual({ kind: "oldWallet" });
    expect(fresh.keychain.size).toBe(0);
    await service.restore(phraseWords, password);
    expect((await open(fresh)).door).toBe("locked");
    // Lost for good, and its owner says so.
    const last = new IPhone(old.cloud), { service: again } = await open(last);
    await again.create("another password", true);
    expect((await open(last)).door).toBe("locked");
  });

  it("but a wallet of somebody else who was logged in on this iPhone takes nothing from either of them", async () => {
    const iphone = await phoneWithWallet(), first = iphone.cloud;
    iphone.logout();
    iphone.login(new Cloud());
    const guest = await open(iphone);
    expect(guest.door).toBe("leftBehind");
    await guest.service.create("the guest's password", true);
    expect((await open(iphone)).door).toBe("locked");
    iphone.logout();
    iphone.login(first);
    const owner = await open(iphone);
    expect(owner.door).toBe("leftBehind");
    expect([...iphone.keychain.keys()]).toHaveLength(2);
  });

  it("and the account keeps one word about it, on the first try or on the next start", async () => {
    const iphone = new IPhone(), { service } = await open(iphone);
    iphone.cloud.trouble = null;
    await service.create(password);
    for (let turn = 0; turn < 20; turn += 1) await tick();
    expect([...iphone.cloud]).toEqual([["ryme_wallet", "1"]]);
    // The word did not get through when the wallet was made.
    iphone.cloud.clear();
    const notes = await openPage(iphone).then((page) => page.phone.notes), mark = JSON.parse((await notes.get("ryme.mark"))!) as object;
    await notes.set("ryme.mark", JSON.stringify({ ...mark, isFlagged: undefined }));
    await open(iphone);
    for (let turn = 0; turn < 20; turn += 1) await tick();
    expect([...iphone.cloud]).toEqual([["ryme_wallet", "1"]]);
  });

  it("nor when the account can't be asked: an answer that did not come or can't be read is not 'never'", async () => {
    for (const trouble of ["unreadable", "silent"] as const) {
      const cloud = new Cloud([["ryme_wallet", "1"]]), iphone = new IPhone(cloud);
      cloud.trouble = trouble;
      const { door, service } = await open(iphone);
      expect(door, trouble).toBe("unreadable");
      expect(await problem(service.create(password)), trouble).toEqual({ kind: "offline" });
      expect(iphone.keychain.size).toBe(0);
      cloud.trouble = null;
      expect((await open(iphone)).door).toBe("keyGone");
    }
  });
});

describe("F3. On Android the wallet outlives what Telegram does to its file", () => {
  async function phoneWithWallet(): Promise<Android> {
    const android = new Android(), first = await open(android);
    await first.service.restore(phraseWords, password);
    android.restart();
    expect((await open(android)).door).toBe("locked");
    android.restart();
    return android;
  }
  const opens = async (android: Android, ...tries: string[]): Promise<string> => {
    android.restart();
    const { door, service } = await open(android);
    if (door !== "locked") return door;
    for (const one of tries) {
      net.now += hours(2);
      if (await service.unlock(byPassword(one)).then(() => true, () => false)) return "opens";
    }
    return "no password opens it";
  };

  it("one keystore call that fails while the app starts", async () => {
    const android = await phoneWithWallet();
    android.keystoreIsBusyFor = 1;
    await open(android).catch(() => undefined);
    expect(await opens(android, password)).toBe("opens");
  });

  /** The place that lost it has it again after one start, so the next accident can hit the other place. */
  it("one after the other, the secrets and then the notes, and the notes and then the secrets", async () => {
    for (const order of [["_s", ""], ["", "_s"]] as const) {
      const android = await phoneWithWallet();
      for (const which of order) {
        const file = [...android.files.keys()].find((name) => name.startsWith(which === "_s" ? "storage-" : "42_"))!;
        android.files.delete(file);
        expect(await opens(android, password), `${order} after ${file}`).toBe("opens");
      }
    }
  });

  const stops = Array.from({ length: 9 }, (_, write) => write);
  const until = async (android: Android, work: Promise<unknown>): Promise<boolean> => {
    let isOver = false;
    void work.catch(() => undefined).finally(() => (isOver = true));
    for (let turn = 0; turn < 20_000 && !android.isStopped && !isOver; turn += 1) await tick();
    return android.isStopped;
  };

  it("the app stopped inside any file write of a new password, of Face ID, or of a new password by the 12 words", async () => {
    const ways: [string, (app: Awaited<ReturnType<typeof open>>) => Promise<void>][] = [
      ["a new password", ({ service }) => service.changePassword("a second password", byPassword())], ["Face ID", ({ service }) => service.turnOnFace(password)],
      ["the words", ({ service }) => service.restore(phraseWords, "a second password")],
    ];
    for (const [name, way] of ways) {
      let stopped = 0;
      for (const write of stops) {
        const android = await phoneWithWallet(), app = await open(android);
        android.stopInWrite = write;
        if (await until(android, way(app))) stopped += 1;
        expect(await opens(android, password, "a second password"), `${name}, write ${write}`).toBe("opens");
      }
      expect(stopped, name).toBeGreaterThan(4);
    }
  });

  it("and of a new wallet: there is none, or a whole one", async () => {
    for (const write of stops) {
      const android = new Android(), app = await open(android);
      android.stopInWrite = write;
      await until(android, app.service.restore(phraseWords, password));
      expect(await opens(android, password), `write ${write}`).toBeOneOf(["opens", "empty", "keyGone"]);
    }
  });

  it("and when both are gone, the account still knows that there was one", async () => {
    const android = await phoneWithWallet();
    for (const name of [...android.files.keys()]) android.files.delete(name);
    expect(await opens(android, password)).toBe("keyGone");
  });

  it("while an iPhone, which loses nothing like this, writes no second copy", async () => {
    const iphone = new IPhone(), { service, page } = await open(iphone);
    await service.restore(phraseWords, password);
    await service.changePassword("a second password", byPassword());
    expect([await page.phone.notes.get("ryme.spare"), iphone.keychain.size]).toEqual([null, 1]);
    // And Android's has nothing in it for a face.
    const android = await phoneWithWallet(), kept = await openPage(android, everywhere).then(({ phone }) => phone.notes.get("ryme.spare"));
    expect(JSON.parse(kept!)).toMatchObject({ v: 2, face: null, account: sampleKeys().near.hex });
  });

  it("and is not open to wallets yet: nothing is kept there, and nothing is looked at", async () => {
    const android = new Android(), { phone } = await openPage(android), { service } = net.app(phone as never, { locks: makeLocks(undefined) });
    expect([phone.secrets, (await service.open()).kind]).toEqual([null, "unsupported"]);
    await problem(service.create(password));
    expect([...android.files.keys()].filter((name) => name.startsWith("storage-"))).toEqual([]);
  });

  /** secure_config.json says which file is whose, for all bots together, and every secure write of any of them replaces it. */
  it("another Mini App stopped in the middle of its own write", async () => {
    const android = await phoneWithWallet();
    android.files.set("secure_config.json", "");
    expect(await opens(android, password)).toBe("opens");
  });
});

describe("Low", () => {
  it("L. the wait after wrong passwords cannot be skipped with the phone's own clock", async () => {
    let ahead = 0;
    const phone = new PretendPhone(), { service } = net.app(phone, { clock: { ...net.clock, now: () => net.now + ahead } });
    await service.create(password);
    for (let miss = 0; miss < 7; miss += 1) {
      net.now += hours(1);
      expect((await problem(service.unlock(byPassword(`wrong guess ${miss}`)))).kind).toBe("wrongPassword");
    }
    let counted = 0;
    // Settings, General, Date & Time, one hour on. Ten times, in ten minutes of real time.
    for (let guess = 0; guess < 10; guess += 1) {
      net.now += minutes(1);
      ahead += hours(1);
      if ((await problem(service.unlock(byPassword(`next guess ${guess}`)))).kind === "wrongPassword") counted += 1;
    }
    expect(counted).toBe(0);
    // Nor with the network switched off. The face asks nobody.
    net.silent = new Set(["free.rpc.fastnear.com", "near.drpc.org"]);
    ahead += hours(48);
    expect((await problem(service.unlock(byPassword()))).kind).toBe("offline");
    await service.unlock(face);
    // With the right time the right password opens it.
    net.silent.clear();
    net.now += hours(1);
    ahead = 0;
    await service.unlock(byPassword());
  });

  it("L. and the wait that the third miss starts is counted from the chain's time, whatever the phone says", async () => {
    let ahead = -hours(24);
    const phone = new PretendPhone(), { service } = net.app(phone, { clock: { ...net.clock, now: () => net.now + ahead } });
    await service.create(password);
    for (let miss = 0; miss < 3; miss += 1) await problem(service.unlock(byPassword(`wrong guess ${miss}`)));
    ahead = 0;
    expect((await problem(service.unlock(byPassword()))).kind).toBe("waitBeforeTrying");
  });

  it("L. notes that were lost are remembered as lost, also when the app stops right after it noticed", async () => {
    const phone = new PretendPhone();
    await net.app(phone).service.create(password);
    phone.notes.items.clear();
    // Counted from here: the mark is read, then written. There the app stops.
    for (let calls = 1; calls < 8; calls += 1) {
      phone.notes.items.clear();
      phone.notes.arm({ after: calls });
      await net.app(phone).service.open().catch(() => undefined);
      phone.notes.arm();
      const next = net.app(phone);
      await next.service.open();
      expect(await next.store.lostAt(), `stopped after call ${calls}`).not.toBeNull();
      net.now += minutes(10);
    }
  });
});
