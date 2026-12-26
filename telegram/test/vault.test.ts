import { scryptAsync } from "@noble/hashes/scrypt.js";
import { base64, hex } from "@scure/base";
import { beforeEach, describe, expect, it, test } from "vitest";
import { hours, minutes, seconds } from "../src/engine/clock";
import { makeLocks } from "../src/engine/locks";
import { isWeak } from "../src/engine/password-rule";
import { addressOf } from "../src/engine/ton-message";
import { hardness, type Unlock, Vault, waitAfter } from "../src/engine/vault";
import { PretendNetwork } from "./pretend-network";
import { PretendPhone, tick } from "./pretend-phone";
import { byPassword, firstLook, password, phrase, phraseWords, sampleEntropy, sampleKeys } from "./support";

const next = "a new password", wrong = "wrong horse";
const byFace: Unlock = { kind: "face", reason: "Test" };
let net: PretendNetwork, phone: PretendPhone;
beforeEach(() => {
  net = new PretendNetwork();
  phone = new PretendPhone();
});

const open = (on = phone, locks = makeLocks(navigator.locks)) =>
  new Vault({ phone: on, secrets: on.secrets, clock: net.clock, locks, time: async () => net.now, tonAddress: async (key) => addressOf(key), hardness: { N: 2, r: 8, p: 1 } });
/** The wallet that phone holds. Every call has to say which one it is for. */
const whose = (on = phone): string => [...on.secrets.items.values()].map((item) => (JSON.parse(item) as { account: string }).account)[0] ?? "";
const accountBy = (vault: Vault, unlock: Unlock, on = phone) => vault.withKeys(whose(on), unlock, async ({ near }) => near.hex);
const refused = (kind: string) => expect.objectContaining({ trouble: expect.objectContaining({ kind }) });
const state = async (on = phone) => (await open(on).state()).kind;
const keyItems = () => [...phone.secrets.items.keys()];

describe("the vault", () => {
  it("opens a new wallet with the face or the password", async () => {
    const vault = open();
    expect(await state()).toBe("empty");
    const made = await vault.create(password);
    expect(made.usesFace).toBe(true);
    expect(made.id).toMatch(/^[0-9a-f]{64}$/);
    expect(made.ton.address).toMatch(/^UQ/);
    expect(await vault.state()).toEqual({ kind: "ready", account: made, isMarked: true });
    expect(await accountBy(vault, byFace)).toBe(made.id);
    expect(await accountBy(vault, byPassword())).toBe(made.id);
  });

  it("opens nothing with a wrong password", async () => {
    const vault = open();
    await vault.create(password);
    for (const bad of [wrong, "", "Correct horse", "correct horse "]) {
      await expect(accountBy(vault, byPassword(bad))).rejects.toThrow(refused("wrongPassword"));
      net.now += hours(2);
      await expect(vault.words(whose(), bad)).rejects.toThrow(refused("wrongPassword"));
      net.now += hours(2);
      await expect(vault.setPassword(whose(), next, bad)).rejects.toThrow(refused("wrongPassword"));
      net.now += hours(2);
      await expect(vault.enrolFace(whose(), bad)).rejects.toThrow(refused("wrongPassword"));
      net.now += hours(2);
    }
  });

  it("keeps two sealed copies in one small item, and nothing in the clear", async () => {
    await open().restore(phraseWords, password);
    expect(keyItems()).toEqual(["ryme.key.a"]);
    const item = phone.secrets.items.get("ryme.key.a")!, everything = [...phone.secrets.items.values(), ...phone.notes.items.values(), phone.face.token].join("\n");
    expect(item.length).toBeLessThan(800);
    const record = JSON.parse(item) as { password: { N: number; salt: string }; face: object };
    expect(record.password).toMatchObject({ N: 2, r: 8, p: 1 });
    expect(record.face).not.toBeNull();
    const keys = sampleKeys(), secrets = [sampleEntropy(), ...[keys.near, keys.ton].map((key) => (key as unknown as { secret: Uint8Array }).secret)];
    for (const secret of secrets) for (const spelled of [hex.encode(secret), base64.encode(secret), base64.encode(secret).slice(0, 18)]) expect(everything).not.toContain(spelled);
    for (const text of [password, "shoot", "island"]) expect(everything).not.toContain(text);
    // The key to the face copy is with the phone's own lock and nowhere else.
    expect([...phone.secrets.items.values(), ...phone.notes.items.values()].join()).not.toContain(phone.face.token!);
  });

  it("asks at least as much work of a thief as it was measured for", () => expect(hardness).toEqual({ N: 131_072, r: 8, p: 1 }));

  it("on a Mac takes a wallet and signs with it, and neither makes one nor says its words", async () => {
    const phone = new PretendPhone();
    phone.showsWords = false;
    const vault = open(phone);
    await expect(vault.create(password)).rejects.toThrow(refused("wordsStayHidden"));
    expect(phone.secrets.items.size).toBe(0);
    const { id } = await vault.restore(phrase.split(" "), password);
    await expect(vault.words(id, password)).rejects.toThrow(refused("wordsStayHidden"));
    await vault.check(id, { kind: "password", password });
  });

  it("gives the same account for the same words, and shows them only for the password and the face", async () => {
    const vault = open(), restored = await vault.restore(["  Shoot ISLAND position soft burden budget\ntooth cruel issue economy destroy above "], password);
    expect(restored.id).toBe(sampleKeys().near.hex);
    expect((await vault.words(whose(), password)).join(" ")).toBe(phrase);
    expect(phone.face.reasons).toEqual([firstLook, "Show your seed phrase"]);
    const other = new PretendPhone();
    await expect(open(other).restore(Array(12).fill("abandon"), password)).rejects.toThrow(refused("words"));
    await expect(open(other).restore([...phraseWords.slice(1), "ankor"], password)).rejects.toThrow(expect.objectContaining({ trouble: { kind: "unknownWord", word: "ankor" } }));
    expect(other.secrets.items.size).toBe(0);
  });

  /** A copy that opens with the right password or face, and holds somebody else's words. */
  it("does not open a copy that was moved, swapped or changed", async () => {
    const vault = open(), other = new PretendPhone();
    await vault.create(password);
    await open(other).create(password);
    type Item = { account: string; ton: object; password: { box: string }; face: object };
    const mine = JSON.parse(phone.secrets.items.get("ryme.key.a")!) as Item, theirs = JSON.parse(other.secrets.items.get("ryme.key.a")!) as Item;
    const put = (item: object) => phone.secrets.items.set("ryme.key.a", JSON.stringify(item));
    phone.face.token = other.face.token;
    put({ ...mine, password: theirs.password, face: theirs.face });
    await expect(accountBy(vault, byFace)).rejects.toThrow(refused("faceChanged"));
    await expect(accountBy(vault, byPassword())).rejects.toThrow(refused("wrongPassword"));
    // The account beside the copies is part of what was sealed.
    for (const change of [{ account: theirs.account }, { ton: theirs.ton }, { password: mine.face }]) {
      put({ ...mine, ...change });
      await expect(accountBy(vault, byPassword())).rejects.toThrow();
    }
    const bent = base64.decode(mine.password.box);
    bent[3]! ^= 1;
    put({ ...mine, password: { ...mine.password, box: base64.encode(bent) } });
    net.now += hours(5);
    await expect(accountBy(vault, byPassword())).rejects.toThrow(refused("wrongPassword"));
    put(mine);
    net.now += hours(5);
    expect(await accountBy(vault, byPassword())).toBe(mine.account);
  });

  /** Sealed by the book, with the right password and for the right wallet, and what is in it is another one's. Nothing is ever signed with that. */
  it("does not use a key that is not this wallet's, however well it was sealed", async () => {
    const { id } = await open().create(password), item = JSON.parse(phone.secrets.items.get("ryme.key.a")!) as { ton: { address: string; key: string }; password: { salt: string } };
    const iv = new Uint8Array(12).fill(5), key = await scryptAsync(new TextEncoder().encode(password), base64.decode(item.password.salt), { N: 2, r: 8, p: 1, dkLen: 32 });
    const additionalData = new TextEncoder().encode(["ryme", 2, "password", id, item.ton.address, item.ton.key].join("|"));
    const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await crypto.subtle.importKey("raw", key as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt"]), sampleEntropy() as Uint8Array<ArrayBuffer>);
    phone.secrets.items.set("ryme.key.a", JSON.stringify({ ...item, password: { ...item.password, iv: base64.encode(iv), box: base64.encode(new Uint8Array(box)) } }));
    await expect(open().check(id, byPassword())).rejects.toThrow(refused("damaged"));
  });

  it("is never written over", async () => {
    const vault = open(), first = await vault.create(password);
    await expect(vault.create(password)).rejects.toThrow(refused("walletExists"));
    await expect(open().restore(phraseWords, password)).rejects.toThrow(refused("walletExists"));
    expect(await accountBy(vault, byPassword())).toBe(first.id);
  });

  it("whose password is forgotten gets a new one from its own 12 words, and from no others", async () => {
    const vault = open(), first = await vault.restore(phraseWords, password);
    for (let miss = 0; miss < 6; miss += 1) {
      await expect(accountBy(vault, byPassword(wrong))).rejects.toThrow(refused("wrongPassword"));
      net.now += hours(5);
    }
    expect((await open().restore(phraseWords, next)).id).toBe(first.id);
    expect(await accountBy(open(), byPassword(next))).toBe(first.id);
    await expect(accountBy(open(), byPassword(password))).rejects.toThrow(refused("wrongPassword"));
    expect(keyItems()).toHaveLength(1);
    const other = new PretendPhone();
    const words = await open(other).create(password).then(() => open(other).words(whose(other), password));
    await expect(open().restore(words, password)).rejects.toThrow(refused("walletExists"));
    expect(await accountBy(open(), byPassword(next))).toBe(first.id);
  });

  /** Somebody with the phone's passcode can add a face. A forgotten password must not be how that face gets the key. */
  it("keeps the face copy it had when its words give it a new password, and makes no new one", async () => {
    await open().restore(phraseWords, password);
    const token = phone.face.token;
    await open().restore(phraseWords, next);
    expect(phone.face.token).toBe(token);
    expect(await accountBy(open(), byFace)).toBe(sampleKeys().near.hex);
    phone.face.token = base64.encode(new Uint8Array(32).fill(1));
    await open().restore(phraseWords, password);
    await expect(accountBy(open(), byFace)).rejects.toThrow(refused("faceChanged"));
  });

  it("is made once when two copies of the app are asked at the same moment", async () => {
    const made = await Promise.allSettled([open().create(password), open().create(password), open().restore(phraseWords, password)]);
    const done = made.filter((one) => one.status === "fulfilled");
    expect(done).toHaveLength(1);
    expect(await accountBy(open(), byPassword())).toBe((done[0] as PromiseFulfilledResult<{ id: string }>).value.id);
  });

  it("retires the old password with the new one", async () => {
    const vault = open(), made = await vault.create(password);
    await vault.setPassword(whose(), next, password);
    await expect(accountBy(vault, byPassword())).rejects.toThrow(refused("wrongPassword"));
    expect(await accountBy(vault, byPassword(next))).toBe(made.id);
    expect(await accountBy(vault, byFace)).toBe(made.id);
    expect(keyItems()).toEqual(["ryme.key.b"]);
    await vault.setPassword(whose(), "and another one", next);
    expect(keyItems()).toEqual(["ryme.key.a"]);
  });

  it("gets a face later, and never by itself", async () => {
    phone.face.isThere = false;
    const vault = open(), made = await vault.create(password);
    expect(made.usesFace).toBe(false);
    await expect(accountBy(vault, byFace)).rejects.toThrow(refused("faceRefused"));
    await expect(vault.enrolFace(whose(), password)).rejects.toThrow(refused("faceRefused"));
    phone.face.isThere = true;
    await accountBy(vault, byPassword());
    expect(phone.face.token).toBeNull();
    expect((await vault.enrolFace(whose(), password)).usesFace).toBe(true);
    expect(await accountBy(vault, byFace)).toBe(made.id);
    // The person says no to the phone's own question, and the wallet is made all the same.
    const shy = new PretendPhone();
    shy.face.saysYes = false;
    expect((await open(shy).create(password)).usesFace).toBe(false);
    expect(await state(shy)).toBe("ready");
  });

  /** The phone seals the secret without asking anybody. Only a face that gives it back shows that this phone's owner was there. */
  it("is opened by a face only after that face gave the secret back once", async () => {
    const vault = open(), { read } = phone.face;
    for (const answer of [null, "", base64.encode(new Uint8Array(32).fill(3))]) {
      phone = new PretendPhone();
      phone.face.read = async () => answer;
      const made = await open().create(password);
      expect([made.usesFace, phone.face.token, await state()]).toEqual([false, null, "ready"]);
      // Not in Settings either, and the wallet stays as it was.
      await expect(open().enrolFace(whose(), password)).rejects.toThrow(refused("faceRefused"));
      expect([phone.face.token, await accountBy(open(), byPassword())]).toEqual([null, made.id]);
      phone.face.read = read.bind(phone.face);
      expect((await open().enrolFace(whose(), password)).usesFace).toBe(true);
      expect(await accountBy(open(), byFace)).toBe(made.id);
    }
    expect(vault.isBackedUp(whose())).toBe(false);
    // Once, and it says what for.
    phone = new PretendPhone();
    await open().create(password);
    expect(phone.face.reasons).toEqual([firstLook]);
  });

  /** A log out that could not take everything along can leave one behind, and Telegram can still hand that wallet's key back. */
  it("never writes into the mark of another wallet, and marks none that is not here", async () => {
    const vault = open(), { id } = await vault.create(password), theirs = JSON.stringify({ account: "0".repeat(64), isChecked: true, isUnseen: true });
    for (let turn = 0; turn < 10; turn += 1) await tick();
    phone.notes.items.set("ryme.mark", theirs);
    await vault.markBackedUp(id);
    await vault.noteSeen(id);
    expect([phone.notes.items.get("ryme.mark"), vault.isBackedUp(id), await vault.isUnseen(id)]).toEqual([theirs, false, false]);
    phone.secrets.items.clear();
    phone.flag.isRaised = false;
    await vault.mark(id);
    for (let turn = 0; turn < 10; turn += 1) await tick();
    expect([phone.notes.items.get("ryme.mark"), phone.flag.isRaised]).toEqual([theirs, false]);
  });

  it("takes an accent typed two ways as one password", async () => {
    const vault = open(), made = await vault.create("caf\u00e9 au lait");
    expect(await accountBy(vault, byPassword("cafe\u0301 au lait"))).toBe(made.id);
  });

  it("wipes the keys when the work is over, also when it goes wrong", async () => {
    const vault = open(), kept: object[] = [];
    await vault.create(password);
    await vault.withKeys(whose(), byFace, async ({ near, ton }) => void kept.push(near, ton));
    await expect(vault.withKeys(whose(), byFace, async ({ near }) => Promise.reject(void kept.push(near) as never))).rejects.toBeUndefined();
    expect(kept).toHaveLength(3);
    for (const key of kept) expect((key as { secret: Uint8Array }).secret.every((byte) => byte === 0)).toBe(true);
  });
});

describe("a phone that does not say what it holds", () => {
  it("is unreadable and never empty", async () => {
    for (const break_ of [(on: PretendPhone) => (on.secrets.isSilent = true), (on: PretendPhone) => (on.secrets.isLocked = true), (on: PretendPhone) => (on.notes.isSilent = true)]) {
      const fresh = new PretendPhone();
      break_(fresh);
      await expect(open(fresh).state()).rejects.toThrow(refused("unreadable"));
      if (!fresh.notes.isSilent) await expect(open(fresh).create(password)).rejects.toThrow(refused("unreadable"));
      const used = new PretendPhone();
      await open(used).create(password);
      break_(used);
      await expect(open(used).state()).rejects.toThrow(refused("unreadable"));
    }
  });

  /** Telegram for iPhone answers a read that failed with null, exactly as if nothing were there. */
  it("cannot get a wallet written over the one it fails to show", async () => {
    const made = await open().create(password);
    phone.secrets.isLocked = true;
    await expect(open().create(password)).rejects.toThrow(refused("unreadable"));
    await expect(open().restore(phraseWords, password)).rejects.toThrow(refused("unreadable"));
    phone.secrets.isLocked = false;
    expect(await accountBy(open(), byPassword())).toBe(made.id);
  });

  it("that lost its key is not a new phone", async () => {
    await open().create(password);
    phone.secrets.items.clear();
    expect(await state()).toBe("keyGone");
    const back = await open().restore(phraseWords, password);
    expect(await open().state()).toMatchObject({ kind: "ready", account: { id: back.id } });
  });

  it("with a damaged item is unreadable, and nothing is written over it", async () => {
    for (const bad of ["{", "null", '{"v":2}', '{"v":1,"turn":1,"account":"x"}']) {
      phone.secrets.items.set("ryme.key.a", bad);
      await expect(open().state()).rejects.toThrow(refused("damaged"));
      await expect(open().create(password)).rejects.toThrow(refused("damaged"));
      expect(phone.secrets.items.get("ryme.key.a")).toBe(bad);
    }
  });

  /** Before 2026-12-19 the Face ID copy held the 12 words. No wallet was ever made like that, so none is read. */
  it("refuses a record of the first form, and a face copy that holds anything but two keys", async () => {
    await open().create(password);
    const item = JSON.parse(phone.secrets.items.get("ryme.key.a")!) as { password: { iv: string; box: string }; face: { iv: string; box: string } };
    expect([base64.decode(item.password.box).length, base64.decode(item.face.box).length]).toEqual([32, 80]);
    for (const old of [{ ...item, v: 1 }, { ...item, face: { iv: item.password.iv, box: item.password.box } }]) {
      const text = JSON.stringify(old);
      phone.secrets.items.set("ryme.key.a", text);
      await expect(open().state()).rejects.toThrow(refused("damaged"));
      await expect(open().restore(phraseWords, password)).rejects.toThrow(refused("damaged"));
      expect(phone.secrets.items.get("ryme.key.a")).toBe(text);
    }
  });

  it("refuses work factors nobody here ever wrote", async () => {
    await open().create(password);
    const item = JSON.parse(phone.secrets.items.get("ryme.key.a")!) as { password: object };
    for (const change of [{ N: 2 ** 30 }, { N: 3 }, { r: 1024 }, { p: 1000 }, { N: "2" }]) {
      phone.secrets.items.set("ryme.key.a", JSON.stringify({ ...item, password: { ...item.password, ...change } }));
      await expect(open().state()).rejects.toThrow(refused("damaged"));
    }
  });

  it("leaves no test item behind, and touches nothing when there is a key", async () => {
    expect(await state()).toBe("empty");
    expect(keyItems()).toEqual([]);
    await open().create(password);
    phone.secrets.log.length = 0;
    await open().state();
    await accountBy(open(), byPassword());
    expect(phone.secrets.log.filter((call) => !call.startsWith("get"))).toEqual([]);
  });
});

/** The app dies at every point in turn, before a call and after it. What is left opens with the old password or the new one. */
describe("a kill in the middle", () => {
  const steps = Array.from({ length: 9 }, (_, count) => count);
  const ends = [...steps.map((count) => ({ before: count })), ...steps.slice(1).map((count) => ({ after: count }))];
  const tryOpen = async (...passwords: string[]) => {
    const found: (string | null)[] = [];
    for (const one of passwords) {
      // Far enough apart that a miss before it does not make it wait.
      net.now += hours(2);
      found.push(await accountBy(open(), byPassword(one)).catch(() => null));
    }
    return found;
  };

  test.each(ends)("of a new password loses nothing: %o", async (kill) => {
    const made = await open().create(password);
    phone.secrets.arm(kill);
    await open().setPassword(whose(), next, password).catch(() => undefined);
    phone.secrets.arm();
    expect(await state()).toBe("ready");
    const [old, fresh] = await tryOpen(password, next);
    expect([old, fresh].filter((one) => one !== null)).toEqual([made.id]);
    expect(await accountBy(open(), byFace)).toBe(made.id);
    // Once it has opened, what the kill left behind is gone, and so is the older password with it.
    expect(keyItems()).toHaveLength(1);
    expect(JSON.parse([...phone.secrets.items.values()][0]!)).toMatchObject({ account: made.id });
  });

  test.each(ends)("of a new password by the 12 words loses nothing: %o", async (kill) => {
    const made = await open().restore(phraseWords, password);
    phone.secrets.arm(kill);
    await open().restore(phraseWords, next).catch(() => undefined);
    phone.secrets.arm();
    expect((await tryOpen(password, next)).filter((one) => one !== null)).toEqual([made.id]);
    expect(await accountBy(open(), byFace)).toBe(made.id);
    expect(keyItems()).toHaveLength(1);
  });

  test.each(ends)("of a new face copy loses nothing: %o", async (kill) => {
    phone.face.isThere = false;
    const made = await open().create(password);
    phone.face.isThere = true;
    phone.secrets.arm(kill);
    await open().enrolFace(whose(), password).catch(() => undefined);
    phone.secrets.arm();
    expect(await accountBy(open(), byPassword())).toBe(made.id);
    await open().enrolFace(whose(), password);
    expect(await accountBy(open(), byFace)).toBe(made.id);
  });

  test.each(ends)("of a new wallet leaves none or a whole one: %o", async (kill) => {
    phone.secrets.arm(kill);
    await open().create(password).catch(() => undefined);
    phone.secrets.arm();
    const now = await state();
    expect(["empty", "ready"]).toContain(now);
    if (now === "ready") await accountBy(open(), byPassword());
    else await open().create(password);
    expect(await state()).toBe("ready");
  });

  it("is not believed when the phone says it kept a key and did not", async () => {
    phone.secrets.isForgetful = true;
    await expect(open().create(password)).rejects.toThrow(refused("unreadable"));
    phone.secrets.isForgetful = false;
    const made = await open().create(password);
    phone.secrets.isForgetful = true;
    await expect(open().setPassword(whose(), next, password)).rejects.toThrow(refused("unreadable"));
    expect(await accountBy(open(), byPassword())).toBe(made.id);
  });

  it("and a write that fails change nothing", async () => {
    for (const step of [0, 1]) {
      const fresh = new PretendPhone(), made = await open(fresh).create(password);
      fresh.secrets.failWrite = step;
      await open(fresh).setPassword(whose(fresh), next, password).catch(() => undefined);
      fresh.secrets.failWrite = null;
      const opened = await Promise.all([password, next].map((one) => accountBy(open(fresh), byPassword(one), fresh).catch(() => null)));
      expect(opened.filter((one) => one !== null)).toEqual([made.id]);
    }
  });

  /** Two copies without the browser's locks: one has the new password in, the other opens with what it read before. */
  it("does not let one copy clear away what another just wrote", async () => {
    const mine = makeLocks(undefined), theirs = makeLocks(undefined), made = await open(phone, mine).create(password);
    await Promise.allSettled([open(phone, mine).setPassword(whose(), next, password), ...Array.from({ length: 8 }, () => accountBy(open(phone, theirs), byPassword()))]);
    expect(await tryOpen(password, next)).toContain(made.id);
  });
});

describe("wrong passwords", () => {
  it("wait longer each time, also after a restart", async () => {
    await open().create(password);
    const waits = [0, 0, seconds(30), minutes(1), minutes(5), minutes(15), hours(1), hours(1)];
    for (const [index, wait] of waits.entries()) {
      await expect(accountBy(open(), byPassword(wrong)), `miss ${index + 1}`).rejects.toThrow(refused("wrongPassword"));
      if (wait === 0) continue;
      const until = net.now + wait;
      for (const ahead of [0, wait - 1]) {
        net.now = until - wait + ahead;
        // Not even the right one counts before then, and asking does not make it longer.
        await expect(accountBy(open(), byPassword())).rejects.toThrow(expect.objectContaining({ trouble: { kind: "wait", until } }));
      }
      net.now = until;
    }
    expect(waitAfter(1000)).toBe(hours(1));
    expect(await accountBy(open(), byPassword())).toBeTruthy();
    await expect(accountBy(open(), byPassword(wrong))).rejects.toThrow(refused("wrongPassword"));
    expect(await accountBy(open(), byPassword())).toBeTruthy();
  });

  it("are counted one at a time when many are tried at once", async () => {
    await open().create(password);
    const tries = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => accountBy(open(), byPassword(`guess number ${index}`))));
    const kinds = tries.map((one) => ((one as PromiseRejectedResult).reason as { trouble: { kind: string } }).trouble.kind);
    expect(kinds.filter((kind) => kind === "wrongPassword")).toHaveLength(3);
    expect(kinds.filter((kind) => kind === "wait")).toHaveLength(17);
  });

  it("that cannot be counted do not get an answer, and a clock set back does not lock anybody out", async () => {
    await open().create(password);
    phone.notes.failWrite = 0;
    await expect(accountBy(open(), byPassword(wrong))).rejects.toThrow(refused("unreadable"));
    phone.notes.failWrite = null;
    for (let miss = 0; miss < 3; miss += 1) await accountBy(open(), byPassword(wrong)).catch(() => undefined);
    net.now -= hours(24 * 365);
    const until = net.now + seconds(30);
    for (const later of [0, seconds(10), seconds(19)]) {
      net.now += later;
      await expect(accountBy(open(), byPassword())).rejects.toThrow(expect.objectContaining({ trouble: { kind: "wait", until } }));
    }
    net.now = until;
    expect(await accountBy(open(), byPassword())).toBeTruthy();
  });

  // Review 4, L5: the count was written after the try, and a write that failed ended the try as "unreadable" without counting it, so storage that refused writes allowed guesses without end.
  it("are not tried when the count can't be written, the right one neither, so the answer says nothing", async () => {
    await open().create(password);
    for (const guess of [wrong, "another guess", "a third guess", "a fourth guess", password]) {
      phone.notes.failWrite = 0;
      await expect(accountBy(open(), byPassword(guess)), guess).rejects.toThrow(refused("unreadable"));
    }
    phone.notes.failWrite = null;
    expect(await accountBy(open(), byPassword())).toBeTruthy();
  });

  it("are kept in memory too, for a count on the phone that goes back", async () => {
    await open().create(password);
    const vault = open();
    for (let miss = 0; miss < 3; miss += 1) await expect(accountBy(vault, byPassword(wrong))).rejects.toThrow(refused("wrongPassword"));
    await phone.notes.remove("ryme.tries");
    await expect(accountBy(vault, byPassword())).rejects.toThrow(expect.objectContaining({ trouble: expect.objectContaining({ kind: "wait" }) }));
    net.now += seconds(30);
    expect(await accountBy(vault, byPassword())).toBeTruthy();
  });

  it("do not stop the face", async () => {
    const made = await open().create(password);
    for (let miss = 0; miss < 3; miss += 1) await accountBy(open(), byPassword(wrong)).catch(() => undefined);
    expect(await accountBy(open(), byFace)).toBe(made.id);
  });
});

describe("passwords", () => {
  test.each([
    "", "1234567", "12345678", "password", "Password1", "P@ssw0rd!", "aaaaaaaa", "        ", "abababab", "abcabcabc", "qwertyuiop", "87654321", "iloveyou", "19901224", "24.12.1990",
    "+1 415 555 0100", "ryme1234", "Telegram2026", "bitcoin!!", "abcdefgh", "1q2w3e4r", "letmein1", "sunshine99", "qwerty123",
  ])("refuses %j before anything is stored", async (weak) => {
    expect(isWeak(weak)).toBe(true);
    await expect(open().create(weak)).rejects.toThrow(refused("weakPassword"));
    expect(phone.secrets.items.size).toBe(0);
  });

  // The iPhone app's own tests (PasswordTests.swift), and its list, which knows ten thousand.
  test.each([
    "short one", "nine char", "0987654321", "Password123!", "password2026", "qwertyqwerty", "aaaaaaaaaaaa", "          ", "1212121212", "abcdefghij", "sunshine2024", "!!Dragon1999", "iloveyou12345",
    "windows98windows98", "manchester1", "Rangers2026!", "christopher", "undertaker",
  ])("refuses %j as on iPhone", async (weak) => {
    expect(isWeak(weak)).toBe(true);
    await expect(open().create(weak)).rejects.toThrow(refused("weakPassword"));
  });
  test.each(["a brand new one", "caf\u{E9} au lait", "k7#mQ2vLx9", "violet tractor soup"])("takes %j as on iPhone", (fine) => expect(isWeak(fine)).toBe(false));

  it("opens a wallet that has a shorter one from before, and shows its words and signs with it", async () => {
    const old = "blue42fx", vault = open(), { id } = await vault.create(password);
    // As the app of 2026-12-20 sealed it, when eight letters were enough.
    const inside = vault as unknown as { changing: (account: string, password: string, change: (entropy: Uint8Array, record: object) => Promise<object>) => Promise<object>; passwordCopy: (entropy: Uint8Array, password: string, who: object) => Promise<object> };
    await inside.changing(id, password, async (entropy, record) => ({ ...record, password: await inside.passwordCopy(entropy, old, record) }));
    const later = open();
    expect(await accountBy(later, byPassword(old))).toBe(id);
    expect(await later.words(id, old)).toHaveLength(12);
    await expect(later.setPassword(id, "red43fxx", old)).rejects.toThrow(refused("weakPassword"));
    expect(await accountBy(later, byPassword(old))).toBe(id);
    await later.setPassword(id, next, old);
    expect(await accountBy(later, byPassword(next))).toBe(id);
  });

  test.each(["correct horse", "a new password", "tr0ub4dor&3", "blue-kettle-42", "Zugspitze im Nebel", "пароль от дачи", "83 lemons in Oslo", "qx7#mVt2pL"])("takes %j", (fine) => expect(isWeak(fine)).toBe(false));

  it("refuses a weak new one and keeps the old", async () => {
    const vault = open(), made = await vault.create(password);
    await expect(vault.setPassword(whose(), "short", password)).rejects.toThrow(refused("weakPassword"));
    expect(await accountBy(vault, byPassword())).toBe(made.id);
  });
});

describe("a key that an earlier login left in this phone", () => {
  const leftBehind = async () => {
    await open().restore(phraseWords, password);
    phone.secrets.logout();
    phone.notes.items.clear();
    phone.secrets.saysYes = false;
    return open();
  };
  const others = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");

  it("is closed off by 12 words only after its owner said so, and then for good", async () => {
    for (const words of [others, phraseWords]) {
      const vault = await leftBehind();
      expect((await vault.state()).kind).toBe("leftBehind");
      await expect(vault.restore(words, next)).rejects.toThrow(refused("oldWallet"));
      expect(keyItems()).toEqual([]);
      await vault.restore(words, next, true);
      expect(keyItems()).toEqual(["ryme.key.a"]);
      phone = new PretendPhone();
    }
  });

  it("comes back without the face key of a wallet that never got its own key into place", async () => {
    const vault = await leftBehind();
    phone.face.token = null;
    // Telegram took the old face key along. The new wallet gets one of its own, and then its key is never kept.
    const { set } = phone.secrets;
    phone.secrets.set = async (key, value) => (key.startsWith("ryme.key") ? Promise.reject(new Error("UNKNOWN_ERROR")) : set.call(phone.secrets, key, value));
    await expect(vault.restore(others, next, true)).rejects.toThrow();
    expect(phone.face.token).not.toBeNull();
    phone.secrets.set = set;
    phone.secrets.saysYes = true;
    await vault.bringBack();
    const back = await vault.state();
    expect(back.kind).toBe("ready");
    expect([keyItems(), await phone.face.isKept()]).toEqual([["ryme.key.a"], false]);
    expect(await accountBy(vault, byPassword())).toBe(whose());
  });

  it("is not asked about where there is none: a new phone, or a passcode that was taken off", async () => {
    phone.flag.isRaised = true;
    const vault = open();
    expect((await vault.state()).kind).toBe("keyGone");
    await vault.restore(others, next);
    expect(await state()).toBe("ready");
  });
});
