import { beforeEach, describe, expect, it, test } from "vitest";
import { Android, Cloud, everywhere, IPhone, openPage } from "../review/clients";
import { readTon } from "../src/engine/addresses";
import { hours, minutes } from "../src/engine/clock";
import { makeLocks } from "../src/engine/locks";
import { showNetwork } from "../src/engine/show";
import type { Phone } from "../src/telegram/phone";
import type { WalletService } from "../src/wallet";
import { PretendNetwork, usdcNear } from "./pretend-network";
import { Gate, PretendPhone, tick } from "./pretend-phone";
import { byPassword, face, firstLook, freshAddresses, friend, password, phraseWords, problem, sampleKeys, says, some } from "./support";

/** Walking away from the wallet for good, and coming back to it. */
const fresh = "a new password", others = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const base = showNetwork("base"), nearNetwork = showNetwork("near"), tonNetwork = showNetwork("ton");
let net: PretendNetwork, phone: PretendPhone;
beforeEach(() => {
  net = new PretendNetwork();
  phone = new PretendPhone();
});
const rest = async (turns = 40) => {
  for (let turn = 0; turn < turns; turn += 1) await tick();
};
const app = (on: Phone = phone) => net.app(on as PretendPhone, { locks: makeLocks(undefined) });
/** The app as it is after a start. */
async function start(on: Phone = phone) {
  const made = app(on), door = (await made.service.open()).kind;
  return { ...made, door };
}
async function opened(holdings: Record<string, bigint> = { [usdcNear]: 100_000_000n }) {
  net.holdings = new Map(Object.entries(holdings));
  await (await start()).service.restore([...phraseWords], password);
  const made = await start();
  await made.service.unlock(face);
  await made.service.snapshot();
  return made;
}
const send = async (service: WalletService, amount = "10") => service.send(await service.sendQuote({ coin: "USDC", network: base, address: friend, amount: some(amount, 6) }), face);
/** Sent, taken, and the answer never came. */
async function sendIntoSilence(service: WalletService): Promise<void> {
  [net.submit, net.silent] = ["acceptedButSilent", new Set(["status"])];
  expect((await send(service)).status.kind).toBe("checking");
  [net.submit, net.silent] = ["accepted", new Set()];
}
/** Everything on this phone and in the account that has to do with a key, or says that there is one. */
const left = (on = phone) => ({
  safe: [...on.secrets.items.keys()], face: on.face.token, flag: on.flag.isRaised,
  notes: [...on.notes.items.keys()].filter((name) => !["ryme.moves", "ryme.left"].includes(name)),
});
const nothing = { safe: [], face: null, flag: false, notes: [] };

describe("logging out", () => {
  it("leaves no copy of the key and no word about it, and the next start is a phone that never had one", async () => {
    const { service } = await opened();
    await problem(service.unlock(byPassword("wrong horse")));
    await service.markBackedUp();
    await rest();
    expect(left()).toEqual({ safe: ["ryme.key.a"], face: expect.any(String), flag: true, notes: ["ryme.mark", "ryme.balances", "ryme.tries"] });
    expect(await service.logOut(password)).toEqual({ kind: "empty" });
    expect(left()).toEqual(nothing);
    expect([service.lastSnapshot(), service.hasFace(), service.isBackedUp()]).toEqual([null, false, false]);
    const next = await start();
    expect(next.door).toBe("empty");
    await rest();
    expect(left()).toEqual(nothing);
    // A wallet made after that needs no word about an older one, and is backed up by nobody yet.
    await next.service.create(fresh);
    expect([next.service.isBackedUp(), (await start()).door]).toEqual([false, "locked"]);
  });

  it("and the same 12 words bring it back, with a new password and everything it did", async () => {
    const { service } = await opened();
    await send(service);
    await service.logOut(password);
    const next = await start();
    await next.service.restore([...phraseWords], fresh);
    expect(next.wallet.account.id).toBe(sampleKeys().near.hex);
    expect(await problem(next.service.unlock(byPassword()))).toEqual({ kind: "wrongPassword" });
    await next.service.unlock(byPassword(fresh));
    expect(says((await next.service.snapshot()).coins.find(({ id }) => id === "USDC")!.balance)).toBe("90");
    expect(await next.service.activity("USDC")).toHaveLength(1);
    expect([next.service.isBackedUp(), (await start()).door]).toEqual([true, "locked"]);
  });

  it("takes both slots when a new password was once cut short, and a key that is in the other one", async () => {
    const { service } = await opened();
    phone.secrets.arm({ after: 6 });
    await service.changePassword(fresh, byPassword()).catch(() => undefined);
    phone.secrets.arm();
    expect(left().safe).toEqual(["ryme.key.a", "ryme.key.b"]);
    const next = await start();
    // Nobody was told that it changed, and it did: the newer copy counts.
    expect(await next.service.logOut(fresh)).toEqual({ kind: "empty" });
    expect(left()).toEqual(nothing);
  });

  it("calls off what waits for a face, and a move that was signed goes on under its own account", async () => {
    const { service, store } = await opened(), quote = await service.sendQuote({ coin: "USDC", network: base, address: friend, amount: some("10", 6) });
    const gate = (phone.face.gate = new Gate()), waiting = service.send(quote, face).then(() => "went", () => "stopped");
    await gate.arrival;
    phone.face.gate = null;
    await service.logOut(password);
    gate.open();
    expect([await waiting, net.submitted.length]).toEqual(["stopped", 0]);
    phone.face.gate = null;

    const again = await opened(), answer = new Gate();
    net.slow.set("submit-intent", answer);
    const going = send(again.service);
    await answer.arrival;
    await again.service.logOut(password);
    answer.open();
    expect((await going).status.kind).toBe("moving");
    expect((await store.all(sampleKeys().near.hex)).map(({ legs }) => legs[0]!.state)).toEqual(["moving"]);
  });

  it("keeps the warning about a lost answer for whoever comes back with the same words", async () => {
    const { service } = await opened();
    await sendIntoSilence(service);
    // It was said once already, and nobody answered it.
    expect(await problem(send(service))).toEqual({ kind: "lastMayHaveGone" });
    expect(await service.logOut(password)).toEqual({ kind: "empty" });
    await service.restore([...phraseWords], fresh);
    await service.snapshot();
    expect(await problem(send(service))).toEqual({ kind: "lastMayHaveGone" });
    expect(net.submitted).toHaveLength(1);
    await send(service);
    expect(net.submitted).toHaveLength(2);
  });
});

/** Each is told truthfully: what was not done is not called done. */
describe("a log out that does not get through", () => {
  it("is none: the phone refuses, the wallet is here as before, and the next start does not go on with it", async () => {
    for (const break_ of [(on: PretendPhone) => (on.secrets.failWrite = 0), (on: PretendPhone) => (on.notes.failWrite = 0)]) {
      phone = new PretendPhone();
      const { service } = await opened();
      await service.markBackedUp();
      break_(phone);
      expect(await problem(service.logOut(password))).toEqual({ kind: "keyTrouble" });
      phone.secrets.failWrite = phone.notes.failWrite = null;
      expect([service.isBackedUp(), service.hasFace(), says(service.lastSnapshot()!.coins.find(({ id }) => id === "USDC")!.balance)]).toEqual([true, true, "100"]);
      const next = await start();
      expect(next.door).toBe("locked");
      await next.service.unlock(face);
      await next.service.unlock(byPassword());
      expect([next.service.isBackedUp(), phone.notes.items.has("ryme.left"), phone.flag.isRaised]).toEqual([true, false, true]);
      expect(await next.service.logOut(password)).toEqual({ kind: "empty" });
    }
  });

  it("and where the phone stops answering nobody calls it done, or calls it not done", async () => {
    const { service } = await opened();
    const remove = phone.secrets.remove.bind(phone.secrets);
    phone.secrets.remove = async (key) => {
      await remove(key);
      phone.secrets.isSilent = true;
      throw new Error("SILENT");
    };
    expect(await service.logOut(password)).toEqual({ kind: "unreadable" });
    phone.secrets.isSilent = false;
    phone.secrets.remove = remove;
    expect((await start()).door).toBeOneOf(["locked", "empty"]);
  });

  it("without a network the key goes all the same. It is said that one word is left, and the next start takes it away", async () => {
    const { service } = await opened();
    await rest();
    phone.flag.isSilent = true;
    expect(await service.logOut(password)).toEqual({ kind: "empty", isOwed: true });
    expect(left()).toEqual({ ...nothing, flag: true });
    // Still no network: the owner logged out, so this is no lost key.
    const offline = await start();
    expect(offline.door).toBe("empty");
    await rest();
    phone.flag.isSilent = false;
    expect([(await start()).door, await rest().then(() => left())]).toEqual(["empty", nothing]);
  });

  it("and so is a Face ID secret that Telegram did not take back", async () => {
    const { service } = await opened(), { forget } = phone.face;
    phone.face.forget = async () => false;
    expect(await service.logOut(password)).toEqual({ kind: "empty", isOwed: true });
    expect(left()).toEqual({ ...nothing, face: expect.any(String) });
    phone.face.forget = forget;
    await start();
    await rest();
    expect(left()).toEqual(nothing);
  });

  /** The note about a log out is not taken away when the next wallet is made. That wallet's own mark then says more. */
  it("and a wallet that was made after it and lost its key is still a lost key", async () => {
    const { service } = await opened();
    await service.logOut(password);
    const { remove } = phone.notes;
    phone.notes.remove = async (key) => (key === "ryme.left" ? Promise.reject(new Error("UNKNOWN_ERROR")) : remove.call(phone.notes, key));
    await service.create(fresh);
    expect(phone.notes.items.get("ryme.left")).toBe("left");
    phone.notes.remove = remove;
    phone.secrets.items.clear();
    expect((await start()).door).toBe("keyGone");
  });

  it("also when that log out was never finished, because there was no network", async () => {
    const { service } = await opened();
    await rest();
    phone.flag.isSilent = true;
    expect(await service.logOut(password)).toEqual({ kind: "empty", isOwed: true });
    await rest();
    phone.flag.isSilent = false;
    await service.create(fresh);
    await rest();
    phone.secrets.items.clear();
    expect((await start()).door).toBe("keyGone");
  });

  it("the account hears of the log out after it heard of the wallet, however slow it was to take that", async () => {
    const { raise } = phone.flag, gate = new Gate();
    phone.flag.raise = async () => (await gate.wait(), raise.call(phone.flag));
    const { service } = app();
    await service.create(password);
    await gate.arrival;
    const going = service.logOut(password);
    await rest();
    gate.open();
    expect(await going).toEqual({ kind: "empty" });
    await rest();
    expect(left()).toEqual(nothing);
  });

  it("a wallet that is made meanwhile keeps its own flag and its own face", async () => {
    const { service } = await opened();
    await rest();
    phone.flag.isSilent = true;
    await service.logOut(password);
    phone.flag.isSilent = false;
    const next = await start();
    await next.service.create(fresh);
    await rest();
    expect(phone.flag.isRaised).toBe(true);
    const last = await start();
    expect([last.door, phone.notes.items.has("ryme.left")]).toEqual(["locked", false]);
    await last.service.unlock(face);
  });
});

/** Picked up from a table, unlocked. Whoever holds it passes neither Face ID nor the passcode, and does not know the password. */
describe("somebody else with the unlocked phone", () => {
  const on = async (client: IPhone) => {
    const page = await openPage(client, everywhere), made = app(page.phone);
    return { ...made, door: (await made.service.open()).kind };
  };

  it("can't log out with the password alone where Face ID opens the wallet, nor without it, and nothing is different after the try", async () => {
    const { service } = await opened();
    const before = [[...phone.secrets.items], [...phone.notes.items], phone.face.token, service.lastSnapshot()];
    phone.face.saysYes = false;
    expect(await problem(service.logOut(password))).toEqual({ kind: "faceRefused" });
    // The passcode page of the phone shows these words, so they say what a yes does.
    expect(phone.face.reasons.at(-1)).toBe("Log out of your wallet");
    expect([[...phone.secrets.items], [...phone.notes.items], phone.face.token, service.lastSnapshot()]).toEqual(before);
    phone.face.saysYes = true;
    expect(await problem(service.logOut("wrong horse"))).toEqual({ kind: "wrongPassword" });
    expect([[...phone.secrets.items], phone.face.token]).toEqual([before[0], before[2]]);
    await service.unlock(face);
    expect(await service.logOut(password)).toEqual({ kind: "empty" });
    expect(left()).toEqual(nothing);
  });

  /** The app died halfway through a log out in another copy of it. The wallet is here, whole, with the note of that beside it. */
  it("nor where a log out was begun once and never came to the key", async () => {
    const { service } = await opened();
    phone.notes.items.set("ryme.left", "leaving");
    phone.face.saysYes = false;
    expect(await problem(service.logOut(password))).toEqual({ kind: "faceRefused" });
    expect(left().safe).toEqual(["ryme.key.a"]);
  });

  it.each([["the face of its owner", "face", { kind: "empty" }], ["the passcode", "passcode", { kind: "empty" }]] as const)("%s passes, so nobody is shut out", async (_, by, door) => {
    const client = new IPhone(), { service } = await on(client);
    await service.create(password);
    client.passesWith = null;
    expect(await problem(service.logOut(password))).toEqual({ kind: "faceRefused" });
    client.passesWith = by;
    expect(await service.logOut(password)).toEqual(door);
    expect(client.keychain.size).toBe(0);
  });

  it("and where Face ID opens nothing the password alone is enough", async () => {
    phone.face.isThere = false;
    const { service } = app();
    await service.open();
    await service.create(password);
    expect(await service.logOut(password)).toEqual({ kind: "empty" });
    expect(phone.face.reasons).toEqual([]);
  });

  /** Ported from the iPhone's aLogOutThatWasCalledOffErasesNothing: "Keep my wallet", tapped while the face is being read. */
  it("and a log out that was called off erases nothing", async () => {
    const { service } = await opened(), before = [...phone.secrets.items], gate = (phone.face.gate = new Gate()), stop = new AbortController();
    const going = service.logOut(password, stop.signal).then(() => "gone", (error: Error) => error.name);
    await gate.arrival;
    stop.abort();
    gate.open();
    phone.face.gate = null;
    expect([await going, [...phone.secrets.items]]).toEqual(["AbortError", before]);
    await service.unlock(face);
  });

  /** Ported from theWordsAreCheckedWithoutChangingAnything and theWordsOpenAWalletWhosePasswordAndFaceAreGone. */
  it("the 12 words are checked without changing anything, and then set a new password with the wallet still here", async () => {
    const { service } = await opened(), before = [...phone.secrets.items];
    const others = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
    await service.checkWords(phraseWords);
    expect(await problem(service.checkWords(others))).toEqual({ kind: "otherWallet" });
    expect(await problem(service.checkWords([...phraseWords.slice(1), "ankor"]))).toEqual({ kind: "unknownWord", word: "ankor" });
    expect([...phone.secrets.items]).toEqual(before);
    phone.face.saysYes = false;
    await service.restore(phraseWords, "a brand new one");
    await service.unlock(byPassword("a brand new one"));
    expect(phone.secrets.items.size).toBe(1);
  });

  it("can't put a wallet of their own here that opens with the owner's face, though Telegram was allowed Face ID long ago", async () => {
    const client = new IPhone(), first = await on(client);
    await first.service.create(password);
    await first.service.logOut(password);
    client.passesWith = null;
    await first.service.restore(others, fresh);
    // The wallet is made all the same, and only its password opens it. No secret is left behind that opens nothing.
    expect([first.service.hasFace(), client.hasSecret]).toEqual([false, false]);
    client.passesWith = "face";
    expect((await problem(first.service.unlock(face))).kind).toBe("faceRefused");
    const next = await on(client);
    expect([next.door, next.service.hasFace()]).toEqual(["locked", false]);
    expect((await problem(next.service.unlock(face))).kind).toBe("faceRefused");
    await next.service.unlock(byPassword(fresh));
    // Its owner turns it on when they want to, with the password and the face.
    await next.service.turnOnFace(fresh);
    await next.service.unlock(face);
  });
});

/** A copy that can be killed: right before a call or right after it. From then on nothing it asks for happens, and nothing it waits for comes. */
function mortal(on: PretendPhone) {
  const life = { calls: 0, isOver: false, kill: null as { before?: number; after?: number } | null }, never = new Promise<never>(() => {});
  const wrap = <T extends object>(part: T): T =>
    new Proxy(part, {
      get(target, key) {
        const real = (target as Record<string | symbol, unknown>)[key];
        if (typeof real !== "function") return real;
        return async (...given: unknown[]) => {
          const mine = life.kill ? (life.calls += 1) : 0;
          if (life.isOver || (life.kill && mine === life.kill.before)) return (life.isOver = true), never;
          const answer = await (real as (...given: unknown[]) => Promise<unknown>).apply(target, given);
          if (life.isOver || (life.kill && mine === life.kill.after)) return (life.isOver = true), never;
          return answer;
        };
      },
    });
  const dying = { losesSecrets: on.losesSecrets, showsWords: on.showsWords, secrets: wrap(on.secrets), notes: wrap(on.notes), flag: wrap(on.flag), face: wrap(on.face) } as unknown as Phone;
  return { life, dying };
}

describe("the app dies in the middle of a log out", () => {
  const steps = Array.from({ length: 48 }, (_, count) => count + 1);
  test.each([["iPhone", false, false], ["iPhone with an older copy in the other slot", false, true], ["Android", true, false]] as const)("at every call in turn, %s: the next start finds the whole wallet or none", async (_, losesSecrets, hasBoth) => {
    const seen = { locked: 0, empty: 0, unharmed: 0 };
    for (const kill of [...steps.map((count) => ({ before: count })), ...steps.map((count) => ({ after: count }))]) {
      const what = JSON.stringify(kill);
      phone = new PretendPhone();
      phone.losesSecrets = losesSecrets;
      const owner = await opened();
      await owner.service.markBackedUp();
      await sendIntoSilence(owner.service);
      if (hasBoth) {
        const older = phone.secrets.items.get("ryme.key.a")!;
        await owner.service.changePassword(fresh, byPassword());
        phone.secrets.items.set("ryme.key.a", older);
      }
      await rest();

      const { life, dying } = mortal(phone), doomed = app(dying);
      await doomed.service.open();
      await rest();
      life.kill = kill;
      let isDone = false;
      void doomed.service.logOut(hasBoth ? fresh : password).then(() => (isDone = true), () => undefined);
      for (const until = performance.now() + 20_000; !isDone && !life.isOver && performance.now() < until; ) await tick();
      expect(isDone || life.isOver, what).toBe(true);
      if (isDone) seen.unharmed += 1;

      const next = await start();
      expect(next.door, what).toBeOneOf(["locked", "empty"]);
      await rest();
      if (next.door === "locked") {
        seen.locked += 1;
        // Whole: both ways in, with the password it had last, the saved mark, the warning, the flag.
        await next.service.unlock(byPassword(hasBoth ? fresh : password));
        await next.service.unlock(face);
        await next.service.snapshot();
        expect([next.service.isBackedUp(), phone.flag.isRaised, phone.notes.items.has("ryme.left")], what).toEqual([true, true, false]);
        expect(await problem(send(next.service)), what).toEqual({ kind: "lastMayHaveGone" });
        expect(await next.service.logOut(hasBoth ? fresh : password), what).toEqual({ kind: "empty" });
      } else seen.empty += 1;
      expect(left(), what).toEqual(nothing);
      const after = await start();
      expect(after.door, what).toBe("empty");
      await after.service.create(fresh);
      net.now += hours(1);
    }
    // Every call had its turn, on both sides of the one that counts.
    expect(Math.min(seen.locked, seen.empty - seen.unharmed, seen.unharmed)).toBeGreaterThan(3);
  }, 120_000);
});

describe("over the two Telegram clients as they are", () => {
  const open = async (client: IPhone | Android) => {
    const page = await openPage(client, everywhere), made = app(page.phone);
    return { ...made, page, door: (await made.service.open()).kind };
  };
  const restoreItem = (page: Awaited<ReturnType<typeof openPage>>, key: string): Promise<string> =>
    new Promise((resolve) => page.telegram.SecureStorage.restoreItem(key, (error, value) => resolve(error ?? (value ? "restored" : "nothing"))));
  const restart = (client: IPhone | Android) => client instanceof Android && client.restart();
  /** What the safe place still has a name for. Telegram offers a name to the next login, whatever is behind it. */
  const names = (client: IPhone | Android): string[] => {
    if (client instanceof IPhone) return [...client.keychain.keys()];
    const [, file] = [...client.files].find(([name]) => name.endsWith("_s"))!;
    return Object.keys(JSON.parse(Buffer.from(file, "base64").toString()) as object);
  };

  it.each([["iPhone", () => new IPhone()], ["Android", () => new Android()]] as const)("%s: Welcome at the next start, the flag is down, and Telegram has nothing to hand over", async (_, make) => {
    const client = make(), first = await open(client);
    await first.service.create(password);
    await rest();
    expect([...client.cloud.keys()]).toEqual(["ryme_wallet"]);
    expect(names(client).filter((name) => name.includes("ryme.key"))).toHaveLength(1);
    expect(await first.service.logOut(password)).toEqual({ kind: "empty" });
    expect([[...client.cloud.keys()], names(client).filter((name) => name.includes("ryme.key"))]).toEqual([[], []]);
    restart(client);
    const next = await open(client);
    expect(next.door).toBe("empty");
    if (client instanceof IPhone) for (const slot of ["ryme.key.a", "ryme.key.b"]) expect(await restoreItem(next.page, slot)).toBe("RESTORE_UNAVAILABLE");
    await next.service.create(fresh);
    restart(client);
    expect((await open(client)).door).toBe("locked");
  });

  it("iPhone: nothing of it is in the Keychain, also not for the next login of Telegram", async () => {
    const client = new IPhone(), { service } = await open(client);
    await service.create(password);
    await service.changePassword(fresh, byPassword());
    await service.logOut(fresh);
    expect([...client.keychain]).toEqual([]);
    (client.logout(), client.login());
    expect((await open(client)).door).toBe("empty");
  });

  it("iPhone: the Face ID secret goes too when Face ID was switched off since", async () => {
    const client = new IPhone(), { service } = await open(client);
    await service.create(password);
    expect(client.hasSecret).toBe(true);
    client.hasFace = false;
    const later = await open(client);
    expect(later.door).toBe("locked");
    expect(await later.service.logOut(password)).toEqual({ kind: "empty" });
    expect(client.hasSecret).toBe(false);
  });

  it("iPhone: an answer of the account that can't be read is no word that the flag is gone", async () => {
    const client = new IPhone(), { service } = await open(client);
    await service.create(password);
    await rest();
    client.cloud.trouble = "unreadable";
    expect(await service.logOut(password)).toEqual({ kind: "empty", isOwed: true });
    client.cloud.trouble = null;
    expect((await open(client)).door).toBe("empty");
    await rest();
    expect([...client.cloud.keys()]).toEqual([]);
  });

  it("iPhone: a key that an earlier login left is no part of this one. It is said, and Telegram still hands it over", async () => {
    const client = new IPhone(), first = await open(client);
    await first.service.create(password);
    const { id } = first.wallet.account;
    (client.logout(), client.login());
    const second = await open(client);
    await second.service.restore(others, fresh, true);
    expect(await second.service.logOut(fresh)).toEqual({ kind: "leftBehind" });
    expect(await second.service.bringBack()).toEqual({ kind: "locked" });
    expect(second.wallet.account.id).toBe(id);
    // And that one can be logged out of in turn.
    expect(await second.service.logOut(password)).toEqual({ kind: "empty" });
    expect(client.keychain.size).toBe(0);
  });

  it("another phone of the same account keeps its wallet, puts the flag back up, and this one still starts at Welcome", async () => {
    const cloud = new Cloud(), mine = new IPhone(cloud), theirs = new IPhone(cloud);
    const here = await open(mine);
    await here.service.restore([...phraseWords], password);
    await (await open(theirs)).service.restore([...phraseWords], password);
    await rest();
    await here.service.logOut(password);
    expect([...cloud.keys()]).toEqual([]);
    expect((await open(theirs)).door).toBe("locked");
    await rest();
    expect([...cloud.keys()]).toEqual(["ryme_wallet"]);
    const next = await open(mine);
    expect(next.door).toBe("empty");
    await next.service.create(fresh);
    // A phone nobody logged out on still hears of it.
    expect((await open(new IPhone(cloud))).door).toBe("keyGone");
  });
});

describe("what comes late", () => {
  it("a balance that was asked for before the log out never shows in the next wallet", async () => {
    const { service, wallet } = await opened(), gate = new Gate();
    net.slow.set("walletInformation", gate);
    const late = service.snapshot().then(() => "shown", () => "dropped");
    await gate.arrival;
    await service.logOut(password);
    await service.create(fresh);
    gate.open();
    expect(await late).toBe("dropped");
    expect([service.lastSnapshot(), wallet.lastBalances(), phone.notes.items.has("ryme.balances")]).toEqual([null, null, false]);
    net.holdings.clear();
    expect((await service.snapshot()).coins.every(({ balance }) => balance.units === 0n)).toBe(true);
    const restarted = await start();
    expect(restarted.service.lastSnapshot()!.coins.every(({ balance }) => balance.units === 0n)).toBe(true);
  });

  it("nor a balance on TON, which stands for ten minutes when its service is silent, nor NEAR that waited outside", async () => {
    const { service, wallet } = await opened();
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    const gate = new Gate(), near = new Gate(), { waitingNear } = wallet;
    net.slow.set("walletInformation", gate);
    const gram = service.snapshot().catch(() => undefined);
    await gate.arrival;
    await service.logOut(password);
    await service.create(fresh);
    gate.open();
    await gram;
    net.silent.add("toncenter.com");
    net.holdings.clear();
    expect((await service.snapshot()).coins.find(({ id }) => id === "GRAM")!.balance.units).toBe(0n);
    net.silent.clear();
    wallet.waitingNear = async () => (await near.wait(), some("3", 24));
    const late = service.snapshot().then(() => "shown", () => "dropped");
    await near.arrival;
    await rest();
    await service.logOut(fresh);
    await service.create(fresh);
    wallet.waitingNear = waitingNear;
    near.open();
    expect([await late, service.lastSnapshot()]).toEqual(["dropped", null]);
    expect(says((await service.snapshot()).waitingNear)).toBe("0");
  });

  /** It was approved a moment before the log out, and had not got as far as the face. */
  it("a payment that was approved in the first wallet is never made by the next one", async () => {
    const { service, wallet } = await opened(), to = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", gate = new Gate(), { get } = phone.notes;
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    net.now += minutes(1);
    await service.snapshot();
    const quote = await service.sendQuote({ coin: "GRAM", network: tonNetwork, address: to, amount: some("1", 9) }), prompts = phone.face.reasons.length;
    phone.notes.get = async (key) => {
      if (key !== "ryme.moves") return get.call(phone.notes, key);
      phone.notes.get = get;
      await gate.wait();
      return get.call(phone.notes, key);
    };
    const late = service.send(quote, face).then(() => "paid", () => "stopped");
    await gate.arrival;
    await service.logOut(password);
    await service.restore(others, fresh);
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    gate.open();
    expect([await late, net.tonPayments.length, phone.face.reasons.slice(prompts)]).toEqual(["stopped", 0, ["Log out of your wallet", firstLook]]);
  });

  /** The other way round: a payment of the first wallet is judged by the first wallet's own address, or somebody pays twice. */
  it("and an answer about a payment of the first one is never read from the next one's address", async () => {
    const { service, store, wallet } = await opened();
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    net.now += minutes(1);
    await service.snapshot();
    const { id } = await service.swap(await service.swapQuote({ from: "GRAM", to: "USDC", pay: some("1", 9), slippage: 0.005 }), face), gate = new Gate();
    const moves = () => store.all(sampleKeys().near.hex), kept = async () => (await moves()).find((move) => move.id === id)!.legs[0]!;
    // It left, and 1Click has not noticed yet.
    expect(net.tonPayments).toHaveLength(1);
    net.report((await kept()).address, "PENDING_DEPOSIT");
    net.slow.set("status", gate);
    const asked = wallet.refresh();
    await gate.arrival;
    await service.logOut(password);
    await service.create(fresh);
    net.now += minutes(10);
    gate.open();
    await asked.catch(() => undefined);
    await rest();
    expect((await kept()).state).toBe("moving");
  });

  it("and moves, followers and prices of the first one are not the next one's", async () => {
    const { service } = await opened();
    const sent = await send(service), heard: string[][] = [], followed: string[] = [];
    const stop = service.moves((moves) => void heard.push(moves.map(({ id }) => id)));
    const unfollow = service.follow(sent, ({ status }) => void followed.push(status.kind));
    await rest();
    const quote = await service.sendQuote({ coin: "USDC", network: base, address: friend, amount: some("5", 6) }), gate = new Gate();
    net.slow.set("quote", gate);
    const late = service.sendQuote({ coin: "USDC", network: base, address: friend, amount: some("7", 6) }).then(() => "kept", () => "dropped");
    await gate.arrival;
    await service.logOut(password);
    await service.create(fresh);
    gate.open();
    net.settle();
    net.now += minutes(1);
    await rest(200);
    expect(await late).toBe("dropped");
    expect(heard.at(-1)).toEqual([]);
    expect(await problem(service.send(quote, face))).toEqual({ kind: "quoteExpired" });
    expect([net.submitted.length, followed.includes("done")]).toEqual([1, false]);
    stop();
    unfollow();
  });
});

/** Three questions or one. Only what is surely nothing gets away with one. */
describe("whether a wallet was used", () => {
  const made = async () => {
    net.holdings.clear();
    const { service, ...more } = app();
    await service.open();
    await service.create(password);
    return { service, ...more };
  };

  it("no, for one that was made here, showed no address and has nothing anywhere, also after a restart", async () => {
    const { service } = await made();
    expect(await service.wasUsed()).toBe(false);
    await service.snapshot();
    expect(await service.wasUsed()).toBe(false);
    const next = await start();
    expect(await next.service.wasUsed()).toBe(false);
  });

  it.each([["its own NEAR address", "NEAR", nearNetwork], ["its own TON address", "GRAM", tonNetwork], ["a one-time address", "USDC", base]] as const)("yes, once %s was shown, also after a restart", async (_, coin, network) => {
    const { service } = await made();
    await service.deposit(coin, network);
    expect(await service.wasUsed()).toBe(true);
    expect(await (await start()).service.wasUsed()).toBe(true);
  });

  /** Nothing anywhere says that a coin was here and is spent. What this phone wrote down is all there is. */
  it("yes, for one that was paid and spent it all, though NEAR Intents knows nothing of that any more", async () => {
    const { service, wallet } = await made();
    await service.deposit("USDC", base);
    net.holdings.set(usdcNear, 5_000_000n);
    await service.snapshot();
    net.holdings.set(usdcNear, 0n);
    expect((await service.snapshot()).coins.every(({ balance }) => balance.units === 0n)).toBe(true);
    expect((await wallet.balances()).rows.every(({ parts }) => parts.length === 0)).toBe(true);
    phone.notes.items.delete("ryme.moves");
    expect(await (await start()).service.wasUsed()).toBe(true);
  });

  it("yes, once its 12 words were looked at: whoever has them can have used it somewhere else, and spent it all there", async () => {
    const { service } = await made();
    expect((await problem(service.backupWords("wrong horse"))).kind).toBe("wrongPassword");
    expect(await service.wasUsed()).toBe(false);
    await service.backupWords(password);
    expect([await service.wasUsed(), await (await start()).service.wasUsed(), service.isBackedUp()]).toEqual([true, true, false]);
  });

  /** The book of moves has it too. That book can be lost, and then nobody would know of the address. */
  it.each([["can't be read any more", () => phone.notes.items.set("ryme.moves", "{")], ["is gone", () => phone.notes.items.delete("ryme.moves")]])("yes, once a one-time address was shown, also when the book of moves %s", async (_, lose) => {
    const { service } = await made();
    await service.deposit("USDC", base);
    lose();
    const next = await start();
    expect([next.door, await next.service.wasUsed()]).toEqual(["locked", true]);
  });

  it("and an address that can't be noted is not shown", async () => {
    const { service } = await made();
    await rest();
    phone.notes.failWrite = 0;
    expect((await problem(service.deposit("GRAM", tonNetwork))).kind).toBe("notSaved");
    phone.notes.failWrite = null;
    await service.deposit("GRAM", tonNetwork);
    expect(await service.wasUsed()).toBe(true);
  });

  it.each([
    ["a coin it knows", () => net.holdings.set(usdcNear, 1n)],
    ["a coin nobody has a name for", () => net.holdings.set("nep141:nobody.knows", 5n)],
    ["GRAM on TON", (ton: string) => net.payTon(ton, 1n)],
    ["an account on TON that has paid all of it out", (ton: string) => (net.payTon(ton, 0n), (net.ton.get(readTon(ton)!.raw)!.seqno = 1))],
    ["NEAR at its own address, however little", (_: string, id: string) => net.accounts.set(id, 1n)],
  ])("yes, with %s", async (_, put) => {
    const { service, wallet } = await made();
    await service.snapshot();
    put(wallet.account.ton.address, wallet.account.id);
    expect(await service.wasUsed()).toBe(true);
  });

  it.each(["free.rpc.fastnear.com+near.drpc.org", "toncenter.com"])("yes, when %s does not answer, however empty it was a moment ago", async (hosts) => {
    const { service } = await made();
    await service.snapshot();
    net.silent = new Set(hosts.split("+"));
    expect(await service.wasUsed()).toBe(true);
    net.silent.clear();
    net.now += minutes(1);
    expect(await service.wasUsed()).toBe(false);
  });

  it("yes, for one that came from its words, one from before this was kept, and one whose notes were lost", async () => {
    net.holdings.clear();
    const { service } = app();
    await service.restore([...phraseWords], password);
    expect(await service.wasUsed()).toBe(true);
    for (const forget of [() => phone.notes.items.clear(), () => phone.notes.items.set("ryme.mark", JSON.stringify({ account: JSON.parse(phone.notes.items.get("ryme.mark")!).account, backedUp: true, isFlagged: true }))]) {
      phone = new PretendPhone();
      await made();
      forget();
      const next = await start();
      expect([next.door, await next.service.wasUsed()]).toEqual(["locked", true]);
    }
  });

  it("yes, with a move on record and nothing in it any more", async () => {
    const { service } = await opened({ [usdcNear]: 10_000_000n });
    net.depositAddresses = [...freshAddresses];
    await send(service);
    net.settle();
    await service.snapshot();
    expect(await service.wasUsed()).toBe(true);
  });
});

describe("whether the 12 words are saved", () => {
  it("only who typed them all or passed the check, and a tap from before does not count", async () => {
    const { service } = app();
    await service.create(password);
    expect(service.isBackedUp()).toBe(false);
    await service.markBackedUp();
    expect((await start()).service.isBackedUp()).toBe(true);
    const mark = JSON.parse(phone.notes.items.get("ryme.mark")!) as { account: string };
    phone.notes.items.set("ryme.mark", JSON.stringify({ account: mark.account, backedUp: true, isFlagged: true }));
    const next = await start();
    expect([next.door, next.service.isBackedUp()]).toEqual(["locked", false]);
  });
});
