import { describe, expect, it } from "vitest";
import { makeLocks } from "../../src/engine/locks";
import { showNetwork } from "../../src/engine/show";
import type { Phone } from "../../src/telegram/phone";
import { WalletError, type WalletService } from "../../src/wallet";
import { PretendNetwork } from "../../test/pretend-network";
import { PretendPhone, tick } from "../../test/pretend-phone";
import { byPassword, face, phraseWords } from "../../test/support";

/**
 * Random lives of one phone, one copy of the app at a time. Any call may be refused, or be done with its answer lost, and the app may
 * die before or after any of them. Beside it a plain record of what the owner really asked for, which never asks the app.
 */
const others = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const passwords = ["a first password", "a second password", "a third password"];
const dice = (seed: number) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0), ((seed ^ (seed >>> 14)) >>> 0) / 4294967296);
const keyNames = ["ryme.key.a", "ryme.key.b"];
const accountIn = (text: string) => (JSON.parse(text) as { account: string }).account;

interface Life {
  isOver: boolean;
  faults: number;
}
/** `rate`: how often a call goes wrong. A refused one is not done, a lost one is. Both look the same from here. */
function fragile(on: PretendPhone, roll: () => number, rate: { trouble: number; death: number }): { phone: Phone; life: Life } {
  const life: Life = { isOver: false, faults: 0 }, never = new Promise<never>(() => {});
  const wrap = <T extends object>(part: T, saysNo: readonly string[], silent: readonly string[]): T =>
    new Proxy(part, {
      get(target, key) {
        const real = (target as Record<string | symbol, unknown>)[key];
        if (typeof real !== "function") return real;
        return async (...given: unknown[]) => {
          const die = roll() < rate.death, isBefore = roll() < 0.5, isTrouble = roll() < rate.trouble, isDone = roll() < 0.5;
          if (life.isOver || (die && isBefore)) return (life.isOver = true), never;
          const run = () => (real as (...given: unknown[]) => Promise<unknown>).apply(target, given);
          if (isTrouble) {
            life.faults += 1;
            if (isDone) await run();
            // An iPhone never says that emptying the safe place failed, and Face ID answers no.
            if (silent.includes(String(key))) return undefined;
            if (saysNo.includes(String(key))) return false;
            throw new Error("SILENT");
          }
          const answer = await run();
          if (life.isOver || die) return (life.isOver = true), never;
          return answer;
        };
      },
    });
  return { life, phone: { losesSecrets: false, showsWords: true, secrets: wrap(on.secrets, [], ["clear"]), notes: wrap(on.notes, [], []), flag: wrap(on.flag, [], []), face: wrap(on.face, ["write", "forget", "isKept", "isAvailable"], []), messages: on.messages } as unknown as Phone };
}

describe("Sound", () => {
  it("1,500 random lives: no key goes that nobody logged out of, and every word about a log out is true", async () => {
    const wrong: string[] = [], seen = { starts: 0, outs: 0, owed: 0, refused: 0, unknown: 0, deaths: 0, oneQuestion: 0 };
    for (let seed = 1; seed <= 1_500 && wrong.length < 5; seed += 1) {
      const roll = dice(seed * 7919), phone = new PretendPhone(), net = new PretendNetwork(), story: string[] = [];
      const kept = () => [...phone.secrets.items].filter(([name]) => keyNames.includes(name)).map(([, text]) => accountIn(text));
      const old = () => [...phone.secrets.old].filter(([name]) => keyNames.includes(name)).map(([, text]) => accountIn(text));
      /** Wallets whose owner never asked to log out, and whose key the phone did not lose. */
      const owned = new Map<string, { passwords: Set<string>; isSaved: boolean; isShown: boolean }>();
      /** This phone keeps one earlier login, an iPhone keeps each under its own name. What falls out of the model is still in the phone. */
      const buried = new Set<string>();
      const fail = (what: string) => void wrong.push(`${seed}: ${what} after ${story.join(", ")}`);
      const settle = async <T>(life: Life, work: Promise<T>): Promise<{ value: T } | { error: unknown } | null> => {
        let end = null as { value: T } | { error: unknown } | null;
        work.then((value) => (end = { value }), (error: unknown) => (end = { error }));
        for (let turn = 0; turn < 900 && !end && !life.isOver; turn += 1) await tick();
        return end;
      };
      // Changed with the rule of 2026-12-19: only who can open a wallet logs out of it.
      const leave = async (service: WalletService, known: Set<string> = new Set(passwords)) => {
        let last: unknown;
        for (const one of known) {
          try {
            return await service.logOut(one);
          } catch (error) {
            last = error;
            if (!(error instanceof WalletError) || error.problem.kind !== "wrongPassword") throw error;
          }
        }
        throw last;
      };
      for (let turn = 0; turn < 7; turn += 1) {
        const luck = roll();
        if (luck < 0.1) {
          story.push("Telegram out and in");
          if (kept().length > 0) {
            old().forEach((account) => buried.add(account));
            phone.secrets.old.clear();
          }
          phone.secrets.logout();
          phone.notes.items.clear();
          phone.face.token = null;
        } else if (luck < 0.14) {
          story.push("passcode off");
          phone.secrets.items.clear();
          phone.secrets.old.clear();
          owned.clear();
        }
        const isCalm = roll() < 0.5, { phone: shaky, life } = fragile(phone, roll, isCalm ? { trouble: 0, death: 0 } : { trouble: 0.05, death: 0.02 });
        const { service, wallet } = net.app(shaky as PretendPhone, { locks: makeLocks(undefined) });
        const opened = await settle(life, service.open()), door = opened && "value" in opened ? opened.value.kind : "dead";
        seen.starts += 1;
        story.push(`${isCalm ? "" : "shaky "}${door}`);
        if (door === "empty" && kept().length + old().length > 0) fail("empty with a key here");
        if (door === "empty" && [...owned.keys()].some((account) => !buried.has(account))) fail("empty with a wallet nobody left");
        if (door === "locked" && !kept().includes(wallet.account.id)) fail("locked without its key");
        if (door === "unreadable" && isCalm) fail("unreadable on a calm phone");
        if (door === "keyGone" && isCalm && kept().length + old().length > 0) fail("key gone with a key here");

        for (let step = 0; step < 3 && !life.isOver; step += 1) {
          const now = roll(), here = door === "locked" ? wallet.account.id : undefined;
          if (here && kept().includes(here)) {
            const mine = owned.get(here);
            if (now < 0.15) {
              const done = await settle(life, service.deposit("GRAM", showNetwork("ton")));
              if (done && "value" in done && mine) mine.isShown = true;
              story.push("address");
            } else if (now < 0.3) {
              const done = await settle(life, service.markBackedUp());
              if (mine && (!done || "value" in done || !isCalm)) mine.isSaved = true;
              story.push("checked");
            } else if (now < 0.4 && mine) {
              const next = passwords[Math.floor(roll() * 3)]!, from = [...mine.passwords][0]!;
              if (mine.passwords.size > 1) continue;
              const done = await settle(life, service.changePassword(next, byPassword(from)));
              if (done && "value" in done) mine.passwords = new Set([next]);
              else mine.passwords.add(next);
              story.push("new password");
            } else if (now < 0.85) {
              if (mine && service.isBackedUp() && !mine.isSaved) fail("says that the words are saved");
              const wasUsed = await settle(life, service.wasUsed());
              if (wasUsed && "value" in wasUsed && !wasUsed.value) {
                seen.oneQuestion += 1;
                if (!mine || mine.isShown) fail("one question for a wallet whose address was shown");
              }
              if (life.isOver) break;
              const left = owned.get(here);
              owned.delete(here);
              const done = await settle(life, leave(service, mine?.passwords));
              story.push(done ? ("value" in done ? `out: ${done.value.kind}` : "out: refused") : "died logging out");
              if (!done) {
                // The next start says which it was. Until then the key may be here or not.
                if (kept().includes(here) && left) owned.set(here, left);
                break;
              }
              if ("error" in done) {
                seen.refused += 1;
                if (!(done.error instanceof WalletError) || !["keyTrouble", "faceRefused"].includes(done.error.problem.kind)) fail(`refused with ${String(done.error)}`);
                if (!kept().includes(here)) fail("says that the wallet is still here");
                if (left) owned.set(here, left);
                continue;
              }
              if (done.value.kind === "unreadable") {
                seen.unknown += 1;
                if (kept().includes(here) && left) owned.set(here, left);
                break;
              }
              seen.outs += 1;
              if (kept().length > 0) fail("logged out, with a key here");
              if (done.value.kind === "leftBehind" && old().length === 0) fail("an older key that is not there");
              if (done.value.kind === "empty" && old().length > 0) fail("does not say that an older key is here");
              if (done.value.kind === "empty" && done.value.isOwed) seen.owed += 1;
              else if (done.value.kind === "empty") {
                const rest = [...phone.notes.items.keys()].filter((name) => !["ryme.moves", "ryme.left"].includes(name));
                if (rest.length > 0 || phone.face.token !== null || phone.flag.isRaised) fail(`done, and still here: ${rest.join()} ${phone.face.token ? "face" : ""} ${phone.flag.isRaised ? "flag" : ""}`);
              }
              if (service.lastSnapshot() || service.hasFace() || service.isBackedUp()) fail("remembers the wallet");
              break;
            } else if (mine) {
              // Whoever owns it gets in, whatever happened before.
              if (!isCalm) continue;
              const tries = await Promise.all([...mine.passwords].map((one) => settle(life, service.unlock(byPassword(one)))));
              if (!tries.some((one) => one && "value" in one)) fail("no password opens it");
              if (service.hasFace() && !("value" in ((await settle(life, service.unlock(face))) ?? {}))) fail("Face ID does not open it");
              story.push("opened");
            }
          } else if (["empty", "keyGone", "leftBehind"].includes(door) && step === 0) {
            if (door === "leftBehind" && now < 0.5) {
              await settle(life, service.bringBack());
              story.push("brought back");
              break;
            }
            const password = passwords[Math.floor(roll() * 3)]!, isMade = roll() < 0.5, isSure = door !== "empty";
            const done = await settle(life, isMade ? service.create(password, isSure) : service.restore(roll() < 0.5 ? [...phraseWords] : others, password, isSure));
            story.push(isMade ? "made" : "restored");
            const [account] = kept();
            if (account && !owned.has(account)) owned.set(account, { passwords: new Set([password]), isSaved: !isMade, isShown: !isMade });
            else if (account) owned.get(account)!.passwords.add(password);
            if (done && "error" in done && isCalm && done.error instanceof WalletError && done.error.problem.kind === "oldWallet") fail("refused as if there were an older one");
            break;
          }
        }
        if (life.isOver) (seen.deaths += 1), story.push("died");
        // Whatever is still on its way in a copy that lives on ends before the next start.
        for (let wait = 0; wait < 60; wait += 1) await tick();
        for (const account of owned.keys()) if (![...kept(), ...old(), ...buried].includes(account)) fail(`the key of ${account.slice(0, 6)} is gone`);
        if (wrong.length > 0) break;
        net.now += 3_600_000;
      }
    }
    expect(wrong).toEqual([]);
    expect(Math.min(seen.outs, seen.refused, seen.owed, seen.deaths, seen.oneQuestion)).toBeGreaterThan(20);
    console.log(JSON.stringify(seen));
  }, 600_000);
});
