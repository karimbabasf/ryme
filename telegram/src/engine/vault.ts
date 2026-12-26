import { scryptAsync } from "@noble/hashes/scrypt.js";
import { base64, hex } from "@scure/base";
import type { Phone, Secrets, Store } from "../telegram/phone";
import { sheetName } from "./balances";
import { called } from "./http";
import { type Clock, hours, minutes, seconds } from "./clock";
import { type Keys, keysFrom, openKeys, readWords, showWords, signingSecrets, wipe } from "./keys";
import { Busy, type Locks } from "./locks";
import { passwordRule } from "./passwords";
import { type WordList, wordList } from "./word-list";
import type { KeptPass, PointsPass } from "./points-key";

export interface Account {
  /** The NEAR Intents account, which is also the wallet's own NEAR address. */
  readonly id: string;
  /** The wallet's own address on TON, and the key behind it. */
  readonly ton: { readonly address: string; readonly key: string };
  readonly usesFace: boolean;
}

export type VaultState =
  /** Nobody who uses this Telegram account ever had a wallet here, as far as the phone and the account can say. */
  | { kind: "empty" }
  /** An earlier login of Telegram left a key in this phone, and Telegram gives it back when the person says so. */
  | { kind: "leftBehind" }
  /** There was a wallet, and its key is not in this phone. */
  | { kind: "keyGone" }
  /** `isMarked` is false when the notes know nothing of this wallet: they were lost, or it was made a moment ago. */
  | { kind: "ready"; account: Account; isMarked: boolean };

export type Unlock = { kind: "face"; reason: string } | { kind: "password"; password: string };

export type VaultTrouble =
  /** The wallet this was asked for is not in this phone: there is none, or another one. */
  | { kind: "noWallet" }
  | { kind: "walletExists" }
  /** A new wallet would close the way back to an older one. */
  | { kind: "oldWallet" }
  | { kind: "wrongPassword" }
  /** No try counts before then. */
  | { kind: "wait"; until: number }
  | { kind: "weakPassword" }
  /** This device never shows the 12 words, so it can neither make a wallet nor read them out. */
  | { kind: "wordsStayHidden" }
  | { kind: "words"; problem: "count" | "checksum" }
  | { kind: "unknownWord"; word: string }
  /** The person said no, or this phone has no Face ID for the wallet. The password still works. */
  | { kind: "faceRefused" }
  /** The secret the face gave back is not the one that opens this wallet. */
  | { kind: "faceChanged" }
  /** What opened is not what this wallet was made with. */
  | { kind: "damaged" }
  /** The phone's storage failed or did not answer, so nothing can be said about the wallet. */
  | { kind: "unreadable" }
  /** Telegram did not say whether this account ever had a wallet. */
  | { kind: "noAnswer" };

export class VaultError extends Error {
  readonly trouble: VaultTrouble;
  constructor(trouble: VaultTrouble) {
    super(trouble.kind);
    this.name = "VaultError";
    this.trouble = trouble;
  }
}

const trouble = (kind: Exclude<VaultTrouble["kind"], "wait" | "words" | "unknownWord">): VaultError => new VaultError({ kind });
const unreadable = (): Promise<never> => Promise.reject(trouble("unreadable"));

interface Sealed {
  readonly iv: string;
  readonly box: string;
}

interface PasswordCopy extends Sealed {
  readonly N: number;
  readonly r: number;
  readonly p: number;
  readonly salt: string;
}

/** All of the wallet in one item, so a single write moves it from one whole state to the next. */
interface WalletRecord {
  readonly v: 2;
  /** The higher one counts when both slots are full. */
  readonly turn: number;
  readonly account: string;
  readonly ton: { readonly address: string; readonly key: string };
  /** The 12 words, behind the password. */
  readonly password: PasswordCopy;
  /**
   * The two signing keys and never the words. The phone's passcode opens this as well as a face, and anybody with the phone,
   * its passcode and a cable can open it without this app: Telegram lets Safari look into every Mini App.
   */
  readonly face: Sealed | null;
  /**
   * The points key, which opens without a face because it moves nothing, and nobody gets from it to the words. In the safe place all the same, because the
   * chats are locked with what comes of it. Missing in a wallet from before the app counted points, until its words are open once more.
   */
  readonly points?: KeptPass;
}

type Slot = "ryme.key.a" | "ryme.key.b";
const slots: readonly Slot[] = ["ryme.key.a", "ryme.key.b"];
const other = (slot: Slot): Slot => (slot === "ryme.key.a" ? "ryme.key.b" : "ryme.key.a");

/**
 * Where the phone can lose all its secrets at once, the wallet is kept a second time among the notes: the 12 words behind the
 * password, no Face ID copy and no points key. The price: whoever gets at this app's private files can guess the password at home.
 */
const spareName = "ryme.spare";

/**
 * The owner logged out here. `leaving` until everything of that wallet is gone, then `left` for good, because the account can still
 * say that there is a wallet: on another phone. No key is ever removed for this note. One that is still here makes it a note about nothing.
 */
const leftName = "ryme.left";
/** The yes to points and their last numbers, as the screens wrote them, and the moves that the points server has a last word on. */
export const pointsName = "ryme.points", toldName = "ryme.told";

/** Comes when a wallet is made, or with the first password, and not with the app: most starts never need it. */
const loadPass = () => import("./points-key");

/** The rule for a new password. What opens a wallet is never held against it. */
const isWeak = async (password: string): Promise<boolean> => (await passwordRule().catch(() => Promise.reject(trouble("noAnswer"))))(password);

/** Before anything is asked, tried or counted: without the word list no phrase can be read and no key be made of one. */
const loadList = async (): Promise<WordList> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A network that hangs says neither yes nor no, and somebody stands at the door.
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("late")), 10_000)));
  return Promise.race([wordList(), late]).catch(() => Promise.reject(trouble("noAnswer"))).finally(() => clearTimeout(timer));
};

/**
 * Measured 2026-12-19: 0.15 to 0.24 s in JavaScriptCore on an M5, so about half a second on an iPhone 12. It takes 128 MB,
 * and twice that could have iOS close the page. Kept in the copy, so a later version can ask for more.
 */
export const hardness = { N: 2 ** 17, r: 8, p: 1 };

/** How long to wait after this many wrong passwords in a row. */
const waits = [0, 0, 0, seconds(30), minutes(1), minutes(5), minutes(15), hours(1)];
export const waitAfter = (misses: number): number => waits[Math.min(misses, waits.length - 1)]!;

interface Mark {
  readonly account: string;
  /** Its owner typed all 12 words, or found three of them on the paper. An older mark has `backedUp` from one tap, and that says nothing. */
  readonly isChecked: boolean;
  /** Made here, and neither an address of it nor its words were ever shown. Only `true` says so: whatever is lost or older counts as shown. */
  readonly isUnseen: boolean;
}

interface Tries {
  readonly misses: number;
  readonly at: number;
}

export interface VaultParts {
  readonly phone: Phone;
  readonly secrets: Secrets;
  readonly clock: Clock;
  readonly locks: Locks;
  readonly tonAddress: (key: Uint8Array) => Promise<string>;
  /** What time it is on the chain, which nobody can set in Settings. Rejects when nobody answered. */
  readonly time: () => Promise<number>;
  readonly hardness?: { readonly N: number; readonly r: number; readonly p: number };
}

/** The wallet on this phone, sealed twice: the 12 words behind the password, and the two signing keys behind Face ID. */
export class Vault {
  private readonly parts: VaultParts;
  private known: Mark | null = null;
  /** What the Telegram account is told, one after the other, so that what was meant last is what stays. */
  private word: Promise<unknown> = Promise.resolve();
  /** Something of an earlier login is in this phone. Telegram is asked once, because it may ask the person in turn. */
  private hasOld = false;
  /** The points key under way to its place. */
  private making: Promise<unknown> = Promise.resolve();
  /** The wrong passwords as this copy last wrote them, for a note that goes back or goes missing. */
  private tries: Tries = { misses: 0, at: 0 };

  constructor(parts: VaultParts) {
    this.parts = parts;
  }

  async state(): Promise<VaultState> {
    void wordList().catch(() => undefined);
    const { notes } = this.parts.phone, found = await this.look(), note = await this.read(notes, leftName);
    if (found === "leftBehind" || !found) {
      if (note === "leaving") void this.finish();
      return { kind: found ?? ((await this.wasHere()) ? "keyGone" : "empty") };
    }
    // That log out never got as far as the key.
    if (note !== null) await notes.remove(leftName).catch(unreadable);
    if (this.parts.phone.losesSecrets) await this.alone(() => this.evenOut()).catch(() => undefined);
    const { account } = found.record, isMarked = (await this.readMark())?.account === account;
    if (isMarked) this.raiseFlag();
    return { kind: "ready", account: asAccount(found.record), isMarked };
  }

  /** From now on the notes know this wallet. Whoever calls it has first made sure that nothing else was lost with them. */
  async mark(account: string): Promise<void> {
    const write = async () => {
      await this.its(account);
      this.raiseFlag();
      await this.writeMark({ account, isChecked: false, isUnseen: false });
    };
    await this.alone(write).catch(() => undefined);
  }

  /**
   * Whether that wallet is in this phone right now. Another copy of the app may have logged out since, and let the next one in. This waits for
   * a log out that is under way. One that stopped halfway is a no as well, and then a fresh look says what is here.
   */
  isHere(account: string): Promise<boolean> {
    return this.alone(async () => (await this.find())?.record.account === account && (await this.read(this.parts.phone.notes, leftName)) !== "leaving");
  }

  /** Telegram asks the person, and hands over what an earlier login left here. What came of it is in the state. */
  async bringBack(): Promise<void> {
    if (await this.find()) return;
    for (const slot of slots) if ((await this.handedBack(slot)) !== "nothing") return;
    this.hasOld = false;
  }

  /** `isOldLost`: the owner says that an older wallet is lost for good. Without that word nothing closes the way back to one. */
  async create(password: string, isOldLost = false): Promise<Account> {
    // Its owner could never write the words down.
    if (!this.parts.phone.showsWords) throw trouble("wordsStayHidden");
    if (await isWeak(password)) throw trouble("weakPassword");
    const list = await loadList(), entropy = crypto.getRandomValues(new Uint8Array(16));
    return this.save(entropy, list, password, { isMade: true, isOldLost });
  }

  /**
   * Whoever has the words has that wallet. They still close off a key that an earlier login left in this phone: Telegram
   * hands nothing back into a place that is taken, and it never says whose that key is. So there its owner is asked first.
   */
  async restore(words: readonly string[], password: string, isOldLost = false): Promise<Account> {
    const list = await loadList(), read = typed(words, list);
    try {
      if (await isWeak(password)) throw trouble("weakPassword");
    } catch (error) {
      wipe(read);
      throw error;
    }
    return this.save(read, list, password, { isMade: false, isOldLost });
  }

  /** Whether these are the 12 words of that wallet. Says what is wrong with them when they are not, and changes nothing. */
  async checkWords(account: string, words: readonly string[]): Promise<void> {
    await this.its(account);
    const list = await loadList(), entropy = typed(words, list);
    try {
      const { near, ton } = openKeys(entropy, list);
      near.close();
      ton.close();
      if (near.hex !== account) throw trouble("walletExists");
    } finally {
      wipe(entropy);
    }
  }

  /** Whether they are a seed phrase at all: every one a word of the list, and in an order that adds up. */
  async checkPhrase(words: readonly string[]): Promise<void> {
    wipe(typed(words, await loadList()));
  }

  /** Shows that the person can open the wallet, and keeps nothing. */
  async check(account: string, unlock: Unlock): Promise<void> {
    await this.withKeys(account, unlock, () => Promise.resolve());
  }

  /** Runs `body` with the keys of that wallet and wipes them when it is over. The only way to sign. */
  async withKeys<T>(account: string, unlock: Unlock, body: (keys: Keys) => Promise<T>): Promise<T> {
    const { keys, record } = unlock.kind === "face" ? await this.openWithFace(account, unlock.reason) : await this.keysBehind(account, unlock.password);
    try {
      if (keys.near.hex !== account || keys.ton.hex !== record.ton.key) throw trouble("damaged");
      return await body(keys);
    } finally {
      keys.near.close();
      keys.ton.close();
    }
  }

  /**
   * The 12 words, for the password, and where Face ID opens this wallet for that as well. What a face opens does not have them in it, and
   * a password that somebody saw or guessed does not get them alone: the words are what sets a new one.
   */
  async words(account: string, password: string): Promise<string[]> {
    if (!this.parts.phone.showsWords) throw trouble("wordsStayHidden");
    const list = await loadList(), { entropy, record } = await this.alone(() => this.openWithPassword(account, password));
    try {
      await this.faceToo(account, record, "Show your seed phrase");
      // Whoever has them can use the wallet anywhere, so from now on nobody can say that it was never used.
      await this.noteSeen(account).catch(() => undefined);
      this.keepPass(record, entropy);
      return showWords(entropy, list);
    } finally {
      wipe(entropy);
    }
  }

  /** The old password is not enough by itself where Face ID opens this wallet. Without either, the 12 words set a new one (`restore`). */
  async setPassword(account: string, next: string, current: string): Promise<void> {
    if (await isWeak(next)) throw trouble("weakPassword");
    await this.changing(account, current, async (entropy, record) => {
      await this.faceToo(account, record, "Change your password");
      return { ...record, password: await this.passwordCopy(entropy, next, record) };
    });
  }

  /** Goes by the wallet, and not by whether Face ID works right now: whoever holds the unlocked phone can make it fail, or switch it off. */
  private async faceToo(account: string, record: WalletRecord, reason: string): Promise<void> {
    if (!record.face) return;
    try {
      const { keys } = await this.openWithFace(account, reason);
      keys.near.close();
      keys.ton.close();
    } catch (error) {
      // The face said yes, and what it guards is of another time. It is the yes that counts here.
      if (!(error instanceof VaultError && error.trouble.kind === "faceChanged")) throw error;
    }
  }

  /** A new Face ID copy, for a phone that had none when the wallet was made or whose faces changed. Never by itself. */
  async enrolFace(account: string, password: string): Promise<Account> {
    const list = await loadList(), record = await this.changing(account, password, async (entropy, record) => {
      const face = await this.faceCopy(entropy, record, list);
      if (!face) throw trouble("faceRefused");
      return { ...record, face };
    });
    return asAccount(record);
  }

  /**
   * The owner logs out, and nobody else: whoever only holds the phone must not be able to put a wallet of their own in its place. The password
   * opens it first, and where Face ID opens this wallet the face as well. Whoever tapped "Keep my wallet" meanwhile meant it (`signal`).
   * `onProven` comes right before the first thing goes. Every copy of the key goes, and the one in use goes last: until that one step the wallet is here, whole, and after
   * it there is none. What has no key in it goes then, and what can't go now goes at the next start. False when something is left for that.
   * Rejects when the phone did not do it, and then only `state` can say what is here. `noWallet`: that one was not here, and nothing was touched.
   */
  async erase(account: string, password: string, signal?: AbortSignal, onProven: () => void = () => undefined): Promise<boolean> {
    const { phone, secrets } = this.parts;
    await this.alone(async () => {
      const { entropy, record, slot: last } = await this.openWithPassword(account, password);
      wipe(entropy);
      called(signal);
      // Where Face ID was switched off since, the password is enough: nobody may be kept from leaving.
      if (await this.parts.phone.face.isKept().catch(() => true)) await this.faceToo(account, record, "Log out of your wallet");
      called(signal);
      onProven();
      await phone.notes.set(leftName, "leaving");
      if (phone.losesSecrets) await phone.notes.remove(spareName);
      for (const slot of [other(last), last]) await secrets.remove(slot);
      await secrets.clear();
    });
    this.hasOld = false;
    return this.finish();
  }

  /** What is left of a wallet whose key is gone. None of it opens anything. */
  private async finish(): Promise<boolean> {
    const { notes, face, flag } = this.parts.phone;
    this.known = null;
    const isLow = this.word.then(() => flag.lower());
    this.word = isLow.catch(() => undefined);
    const isGone = face.forget().then((isDone) => isDone || unreadable());
    const work = await Promise.allSettled([isGone, isLow, ...["ryme.mark", "ryme.tries", sheetName, pointsName, toldName].map((name) => notes.remove(name))]);
    if (work.some(({ status }) => status === "rejected")) return false;
    return notes.set(leftName, "left").then(() => true, () => false);
  }

  isBackedUp(account: string): boolean {
    return this.known?.account === account && this.known.isChecked;
  }

  markBackedUp(account: string): Promise<void> {
    return this.changeMark(account, (mark) => ({ ...mark, isChecked: true }));
  }

  /** Whether it is sure that nobody was ever shown an address of this wallet, or its words. */
  async isUnseen(account: string): Promise<boolean> {
    const mark = await this.readMark();
    return mark?.account === account && mark.isUnseen;
  }

  /**
   * The last thing before an address of this wallet is shown. Rejects when the wallet is not in this phone, when the phone did not say, and when
   * it could not be written down. Then none may be.
   */
  noteSeen(account: string): Promise<void> {
    return this.changeMark(account, (mark) => (mark.isUnseen ? { ...mark, isUnseen: false } : mark));
  }

  // Points

  /** The points key of that wallet, without a face. Null until it was opened with its words once since the app learned to count points. */
  async points(account: string): Promise<PointsPass | null> {
    await this.making;
    const { record } = await this.its(account);
    return record.points ? (await loadPass()).readPass(record.points, account) : null;
  }

  /**
   * For a wallet from before, right after its words were opened for something else, and never in the way of that: nobody waits for it, and if it doesn't work
   * now, it does the next time. A face can't make it. What a face opens here are the two signing keys and nothing more, and that stays so.
   */
  private keepPass(record: WalletRecord, entropy: Uint8Array): void {
    if (record.points) return;
    const mine = entropy.slice(), { account } = record;
    const make = async () => {
      const pass = await passIn(record, mine).finally(() => wipe(mine));
      await this.alone(async () => {
        // As it is now: its owner may have logged out meanwhile or changed the password, here or in another copy of the app.
        const { record: now, slot } = await this.its(account);
        if (now.points || !pass.points) return;
        await this.write(other(slot), { ...now, turn: now.turn + 1, ...pass });
        await this.parts.secrets.remove(slot).catch(() => undefined);
      });
    };
    this.making = make().catch(() => undefined);
  }

  // The stored record

  private read(store: Store, key: string): Promise<string | null> {
    return store.get(key).catch(unreadable);
  }

  private async alone<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await this.parts.locks.run("ryme.key", work);
    } catch (error) {
      throw error instanceof Busy ? trouble("unreadable") : error;
    }
  }

  /** The wallet that was asked for, as it is in the phone now. Nothing is ever done with another one, and nothing without one. */
  private async its(account: string): Promise<{ record: WalletRecord; slot: Slot }> {
    const found = await this.find();
    if (found?.record.account !== account) throw trouble("noWallet");
    return found;
  }

  private async find(): Promise<{ record: WalletRecord; slot: Slot } | null> {
    const kept = await this.inSlots(), spare = await this.spare();
    return spare && (!kept || spare.turn > kept.record.turn) ? { record: spare, slot: "ryme.key.a" } : kept;
  }

  private async spare(): Promise<WalletRecord | null> {
    return this.parts.phone.losesSecrets ? asRecord((await this.read(this.parts.phone.notes, spareName)) ?? "") : null;
  }

  private keepSpare(record: WalletRecord): Promise<void> {
    return this.parts.phone.notes.set(spareName, JSON.stringify({ ...record, face: null, points: undefined }));
  }

  /** Whichever of the two places lost the wallet, or was not reached by the last change, gets it from the other one. */
  private async evenOut(): Promise<void> {
    const kept = await this.inSlots(), spare = await this.spare();
    if (spare && !kept) await this.write("ryme.key.a", spare);
    else if (kept && spare?.turn !== kept.record.turn) await this.keepSpare(kept.record);
  }

  private async inSlots(): Promise<{ record: WalletRecord; slot: Slot } | null> {
    const texts = await Promise.all(slots.map((slot) => this.read(this.parts.secrets, slot)));
    const found = texts.flatMap((text, index) => {
      const record = text === null ? null : asRecord(text);
      return record ? [{ record, slot: slots[index]! }] : [];
    });
    if (found.length === 0 && texts.some((text) => text !== null)) throw trouble("damaged");
    return found.sort((a, b) => b.record.turn - a.record.turn)[0] ?? null;
  }

  /**
   * The key, or null only when it is sure that this login has none. Telegram for iPhone answers a read that failed exactly like
   * one that found nothing, so before "nothing" is believed the storage has to give back what it was just given.
   */
  private async look(): Promise<{ record: WalletRecord; slot: Slot } | "leftBehind" | null> {
    const found = await this.find();
    if (found) return found;
    const old = await this.askForOld();
    if (old === "refused") return "leftBehind";
    if (old === "nothing") await this.prove();
    return this.find();
  }

  /**
   * Both slots are asked for, and only two times "there is none" counts as nothing. Telegram brings things back into an empty
   * place alone, so this comes before anything is written, and after what a stop inside `prove` may have left was taken away.
   */
  private async askForOld(): Promise<"back" | "nothing" | "refused"> {
    const { secrets } = this.parts;
    if (this.hasOld) return "refused";
    await secrets.remove("ryme.check").catch(() => undefined);
    const isThere = await Promise.all(slots.map((slot) => secrets.isLeftBehind(slot))).catch(unreadable);
    let answer: "back" | "nothing" | "refused" = isThere.includes(true) ? "refused" : "nothing";
    for (const slot of slots) if (answer === "nothing") answer = await this.handedBack(slot);
    this.hasOld = answer === "refused";
    return answer;
  }

  /**
   * A key that comes back is of an earlier login, and Telegram took the face key along when it logged out. One that is here now was written
   * since, for a wallet that never got its key into place, and would be taken for this one's.
   */
  private async handedBack(slot: Slot): Promise<"back" | "nothing" | "refused"> {
    const answer = await this.parts.secrets.bringBack(slot).catch(unreadable);
    if (answer === "back") await this.parts.phone.face.forget().catch(() => undefined);
    return answer;
  }

  /** Whether this phone or this Telegram account remembers a wallet that nobody logged out of. Asked only where there is no key. */
  private async wasHere(): Promise<boolean> {
    const { notes, flag } = this.parts.phone, note = await this.read(notes, leftName), mark = await this.read(notes, "ryme.mark");
    // Once all of it is gone, a mark is that of a wallet which came after.
    if (note === "leaving" || (note !== null && mark === null)) return false;
    return mark !== null || flag.isUp().catch(() => Promise.reject(trouble("noAnswer")));
  }

  /** It counts as kept once the phone has given it back. */
  private async put(key: string, text: string): Promise<void> {
    const { secrets } = this.parts;
    const kept = await secrets.set(key, text).then(() => secrets.get(key)).catch(unreadable);
    if (kept !== text) throw trouble("unreadable");
  }

  /** Never called when there is a key to put at risk. */
  private async prove(): Promise<void> {
    await this.put("ryme.check", hex.encode(crypto.getRandomValues(new Uint8Array(8))));
    await this.parts.secrets.remove("ryme.check").catch(() => undefined);
  }

  /**
   * Never writes over another wallet's key. The wallet's own 12 words are the one way to give it a password when the old
   * one is forgotten. Its Face ID copy then stays what it was: a face that was added since gets nothing by it.
   */
  private save(entropy: Uint8Array, list: WordList, password: string, { isMade, isOldLost }: { isMade: boolean; isOldLost: boolean }): Promise<Account> {
    return this.alone(async () => {
      try {
        const { near, ton } = openKeys(entropy, list);
        // Only who they are is needed here.
        near.close();
        ton.close();
        const account = near.hex, found = await this.look(), there = found === "leftBehind" ? null : found;
        if (there && there.record.account !== account) throw trouble("walletExists");
        // A wallet whose key is nowhere in this phone has nothing to lose by words that bring one.
        if (!there && !isOldLost && (found === "leftBehind" || (isMade && (await this.wasHere())))) throw trouble("oldWallet");
        const who = { account, ton: { address: await this.parts.tonAddress(ton.publicKey), key: ton.hex } };
        const copy = await this.passwordCopy(entropy, password, who);
        const face = there ? there.record.face : await this.faceCopy(entropy, who, list);
        const record: WalletRecord = { v: 2, turn: (there?.record.turn ?? 0) + 1, ...who, password: copy, face, ...(await passIn(there?.record, entropy)) };
        await this.write(there ? other(there.slot) : "ryme.key.a", record);
        if (there) await this.parts.secrets.remove(there.slot).catch(() => undefined);
        await this.writeMark({ account, isChecked: !isMade, isUnseen: isMade }).catch(() => undefined);
        this.raiseFlag();
        for (const name of ["ryme.tries", leftName]) await this.parts.phone.notes.remove(name).catch(() => undefined);
        return asAccount(record);
      } finally {
        wipe(entropy);
      }
    });
  }

  /** The new state goes beside the old one, is read back, and only then is the old one removed. */
  private changing(account: string, password: string, change: (entropy: Uint8Array, record: WalletRecord) => Promise<WalletRecord>): Promise<WalletRecord> {
    return this.alone(async () => {
      const { entropy, record, slot } = await this.openWithPassword(account, password);
      try {
        const next = { ...(await change(entropy, record)), turn: record.turn + 1, ...(await passIn(record, entropy)) };
        await this.write(other(slot), next);
        // A copy that stays behind loses to the newer one, and is cleared the next time the wallet opens.
        await this.parts.secrets.remove(slot).catch(() => undefined);
        return next;
      } finally {
        wipe(entropy);
      }
    });
  }

  private async write(slot: Slot, record: WalletRecord): Promise<void> {
    await this.put(slot, JSON.stringify(record));
    // Second, never at the same moment: a stop can spoil the place that is being written, and that one alone.
    if (this.parts.phone.losesSecrets) await this.keepSpare(record).catch(() => undefined);
  }

  // Opening

  private async openWithFace(account: string, reason: string): Promise<{ keys: Keys; record: WalletRecord }> {
    const { record } = await this.its(account);
    if (!record.face) throw trouble("faceRefused");
    const token = await this.parts.phone.face.read(reason.slice(0, 128)).catch(() => null);
    if (token === null) throw trouble("faceRefused");
    const key = asBytes(token);
    if (key?.length !== 32) throw trouble("faceChanged");
    const secrets = await unseal(record.face, key, label("face", record)).finally(() => wipe(key));
    if (!secrets) throw trouble("faceChanged");
    try {
      return { keys: keysFrom(secrets), record };
    } finally {
      wipe(secrets);
    }
  }

  private async keysBehind(account: string, password: string): Promise<{ keys: Keys; record: WalletRecord }> {
    const list = await loadList(), { entropy, record } = await this.alone(() => this.openWithPassword(account, password));
    try {
      this.keepPass(record, entropy);
      return { keys: openKeys(entropy, list), record };
    } finally {
      wipe(entropy);
    }
  }

  private async openWithPassword(account: string, password: string): Promise<{ entropy: Uint8Array; record: WalletRecord; slot: Slot }> {
    const { phone, secrets } = this.parts;
    // Before the count of wrong passwords, which is the next wallet's by then.
    const found = await this.its(account);
    let tries = moreOf(asTries(await this.read(phone.notes, "ryme.tries")), this.tries);
    const now = await this.timeFor(tries.misses);
    if (tries.at > now) {
      // That was written by a clock that ran ahead. The wait starts over, once, and does not last until that time comes round again.
      tries = { ...tries, at: now };
      await this.noteTries(tries);
    }
    const until = tries.at + waitAfter(tries.misses);
    if (now < until) throw new VaultError({ kind: "wait", until });

    // Counted as wrong before it is tried, so closing the app takes no try back, and a try that can't be written down is not made at all.
    const misses = tries.misses + 1;
    await this.noteTries({ misses, at: waitAfter(tries.misses) > 0 ? now : await this.timeFor(misses).catch(() => now) });
    const { record, slot } = found, { N, r, p, salt } = record.password;
    const key = await stretch(password, base64.decode(salt), { N, r, p });
    let entropy: Uint8Array | null;
    try {
      entropy = await unseal(record.password, key, label("password", record));
    } finally {
      wipe(key);
    }
    if (!entropy) throw trouble("wrongPassword");
    this.tries = { misses: 0, at: 0 };
    await phone.notes.remove("ryme.tries").catch(() => undefined);
    // What a kill between two steps left behind, which still opens with the older password. Never one that is newer.
    const left = asRecord((await secrets.get(other(slot)).catch(() => null)) ?? "");
    if (left && left.turn < record.turn) await secrets.remove(other(slot)).catch(() => undefined);
    return { entropy, record, slot };
  }

  /** Whoever holds the phone can set its clock. As soon as a wait hangs on the time, the chain says what time it is. */
  private timeFor(misses: number): Promise<number> {
    return waitAfter(misses) === 0 ? Promise.resolve(this.parts.clock.now()) : this.parts.time();
  }

  private async noteTries(tries: Tries): Promise<void> {
    await this.parts.phone.notes.set("ryme.tries", JSON.stringify(tries)).catch(unreadable);
    this.tries = moreOf(tries, this.tries);
  }

  // The two copies

  private async passwordCopy(entropy: Uint8Array, password: string, who: Pick<WalletRecord, "account" | "ton">): Promise<PasswordCopy> {
    const hard = this.parts.hardness ?? hardness, salt = crypto.getRandomValues(new Uint8Array(16));
    const key = await stretch(password, salt, hard);
    try {
      return { ...hard, salt: base64.encode(salt), ...(await seal(entropy, key, label("password", who))) };
    } finally {
      wipe(key);
    }
  }

  /**
   * Null when this phone has no Face ID for the app or the person said no. The key to it is kept by the phone alone, which takes it from anybody
   * once Telegram may use Face ID. So the copy counts only after a face has given that key back: otherwise whoever holds the unlocked phone could
   * make a wallet of their own that opens for its owner.
   */
  private async faceCopy(entropy: Uint8Array, who: Pick<WalletRecord, "account" | "ton">, list: WordList): Promise<Sealed | null> {
    const { face } = this.parts.phone, key = crypto.getRandomValues(new Uint8Array(32));
    try {
      if (!(await face.isAvailable())) return null;
      const secrets = signingSecrets(entropy, list), copy = await seal(secrets, key, label("face", who)).finally(() => wipe(secrets)), token = base64.encode(key);
      if (!(await face.write(token, "Open your wallet and approve moves without the password"))) return null;
      // Right after the person allowed it, so this is the moment they expect it.
      if ((await face.read(`Turn on ${face.name} for your wallet`)) === token) return copy;
      await face.forget();
      return null;
    } catch {
      return null;
    } finally {
      wipe(key);
    }
  }

  // The mark in the notes

  private async readMark(): Promise<Mark | null> {
    const mark = asMark(await this.read(this.parts.phone.notes, "ryme.mark"));
    if (mark) this.known = mark;
    return mark;
  }

  /** One change at a time, to the mark as it is now: another copy of the app may have written since. */
  private changeMark(account: string, change: (mark: Mark) => Mark): Promise<void> {
    return this.alone(async () => {
      await this.its(account);
      const mark = await this.readMark();
      if (mark?.account !== account) return;
      const next = change(mark);
      if (next !== mark) await this.writeMark(next);
    });
  }

  /** Tells the Telegram account that there is a wallet. At every start, because somebody who logs out on another phone takes the word away. */
  private raiseFlag(): void {
    this.word = this.word.then(() => this.parts.phone.flag.raise()).catch(() => undefined);
  }

  private async writeMark(mark: Mark): Promise<void> {
    await this.parts.phone.notes.set("ryme.mark", JSON.stringify(mark));
    this.known = mark;
  }
}

/** The points key to keep in a record: the one it has, or the one its words make. None when that part of the app could not be fetched. */
const passIn = async (record: WalletRecord | undefined, entropy: Uint8Array): Promise<Pick<WalletRecord, "points">> => {
  if (record?.points) return { points: record.points };
  const found = await Promise.all([loadPass(), wordList()]).catch(() => null);
  return found ? { points: found[0].keptPass(entropy, found[1]) } : {};
};

const asAccount = (record: WalletRecord): Account => ({ id: record.account, ton: record.ton, usesFace: record.face !== null });

/** What a copy is for and whose it is. Moved anywhere else, it does not open. */
const label = (use: "password" | "face", who: Pick<WalletRecord, "account" | "ton">): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(["ryme", 2, use, who.account, who.ton.address, who.ton.key].join("|"));

async function stretch(password: string, salt: Uint8Array, hard: { N: number; r: number; p: number }): Promise<Uint8Array> {
  // One spelling per password: an accented letter typed on another keyboard is the same letter.
  const bytes = new TextEncoder().encode(password.normalize("NFC"));
  try {
    return await scryptAsync(bytes, salt, { N: hard.N, r: hard.r, p: hard.p, dkLen: 32 });
  } finally {
    wipe(bytes);
  }
}

const importKey = (key: Uint8Array): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", key as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt", "decrypt"]);

async function seal(secret: Uint8Array, key: Uint8Array, additionalData: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await importKey(key), secret as Uint8Array<ArrayBuffer>);
  return { iv: base64.encode(iv), box: base64.encode(new Uint8Array(box)) };
}

/** Null when the key is not the right one, or a single bit was changed. */
async function unseal(copy: Sealed, key: Uint8Array, additionalData: Uint8Array<ArrayBuffer>): Promise<Uint8Array | null> {
  const iv = base64.decode(copy.iv) as Uint8Array<ArrayBuffer>, box = base64.decode(copy.box) as Uint8Array<ArrayBuffer>;
  const opening = await importKey(key);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData }, opening, box));
  } catch {
    return null;
  }
}

function asBytes(text: string): Uint8Array | null {
  try {
    return base64.decode(text);
  } catch {
    return null;
  }
}

type Loose = { [key: string]: unknown };
const isLoose = (value: unknown): value is Loose => typeof value === "object" && value !== null;

function fromJson(text: string | null): Loose | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isLoose(value) ? value : null;
  } catch {
    return null;
  }
}

const isKey = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

const isSealed = (value: unknown): value is Sealed & Loose =>
  isLoose(value) && typeof value.iv === "string" && asBytes(value.iv)?.length === 12 && typeof value.box === "string" && asBytes(value.box) !== null;

/** Two keys and the 16 bytes AES-GCM adds. A copy of any other size holds something else, the words for one. */
const faceBox = 64 + 16;

/** The 12 words as somebody typed them. Whoever asks wipes what comes back. */
function typed(words: readonly string[], list: WordList): Uint8Array {
  const read = readWords(words, list);
  if (read instanceof Uint8Array) return read;
  throw new VaultError(read.kind === "unknown" ? { kind: "unknownWord", word: read.word } : { kind: "words", problem: read.kind });
}

/** Null for anything that is not a whole record of this form, and for work factors nobody here ever wrote. */
function asRecord(text: string): WalletRecord | null {
  const value = fromJson(text);
  if (value?.v !== 2 || !Number.isSafeInteger(value.turn) || !isKey(value.account)) return null;
  const { ton, password, face } = value;
  if (!isLoose(ton) || typeof ton.address !== "string" || !isKey(ton.key)) return null;
  if (!isSealed(password) || typeof password.salt !== "string" || asBytes(password.salt) === null) return null;
  const { N, r, p } = password;
  if (typeof N !== "number" || Math.log2(N) % 1 !== 0 || N < 2 || N > 2 ** 20 || r !== 8 || typeof p !== "number" || p < 1 || p > 8) return null;
  if (face !== null && (!isSealed(face) || asBytes(face.box)!.length !== faceBox)) return null;
  return value as unknown as WalletRecord;
}

function asMark(text: string | null): Mark | null {
  const value = fromJson(text);
  return typeof value?.account === "string" ? { account: value.account, isChecked: value.isChecked === true, isUnseen: value.isUnseen === true } : null;
}

/** The count with more wrong passwords in it. */
const moreOf = (one: Tries, other: Tries): Tries => (other.misses > one.misses ? other : one);

function asTries(text: string | null): Tries {
  const value = fromJson(text);
  return Number.isSafeInteger(value?.misses) && Number.isFinite(value?.at) ? (value as unknown as Tries) : { misses: 0, at: 0 };
}
