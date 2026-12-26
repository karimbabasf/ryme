import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import type { Amount } from "../amount";
import { type Leg, type Money, type Move, type News, settle, type State } from "./activity";
import { minutes, type Moment, moment, seconds, since } from "./clock";
import { at, digits, type Json, type JsonObject, list, stableText, text, tryParse } from "./json";
import { isNetwork } from "./networks";
import type { PointsKey } from "./points-key";
import type { ServiceParts } from "./service";

/**
 * The book of moves: every device of one wallet writes its own moves to Ryme's server, sealed, and reads what the others wrote, so that the iPhone and the
 * Telegram app show the same activity and neither pays what the other may have paid already. The server sees a key it can't tie to the wallet, sealed records
 * and their sizes, and how often they change. docs/book-sync.md is the spec the iPhone app follows.
 */

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

export interface BookKeys {
  /** What the server files the book under: the public half of the key that signs for it, in hex. Its name and its proof in one. */
  readonly id: string;
  /** AES-256-GCM. */
  readonly seal: CryptoKey;
  /** The Ed25519 key that signs every request. */
  readonly sign: Uint8Array;
}

export async function bookKeys(key: PointsKey): Promise<BookKeys> {
  const { seal, sign } = key.bookSecrets();
  try {
    return { id: hex.encode(ed25519.getPublicKey(sign)), seal: await crypto.subtle.importKey("raw", seal as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt", "decrypt"]), sign };
  } finally {
    seal.fill(0);
  }
}

/** The first byte of a sealed record. A record of another form is left alone: a later version of the app may read it. */
const form = 1;
/** Ties a sealed record to the move it is about, so that no record can stand in for another. */
const boundTo = (id: string) => bytes(`ryme book record 1\n${id}`) as Uint8Array<ArrayBuffer>;

/** Base64 of the form, a random nonce, and the record sealed under it. */
export async function seal(key: CryptoKey, id: string, plain: string, nonce: Uint8Array = crypto.getRandomValues(new Uint8Array(12))): Promise<string> {
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as Uint8Array<ArrayBuffer>, additionalData: boundTo(id) }, key, bytes(plain) as Uint8Array<ArrayBuffer>));
  const all = new Uint8Array(13 + box.length);
  all[0] = form;
  all.set(nonce, 1);
  all.set(box, 13);
  return base64.encode(all);
}

/** The record's text. Null for anything this key did not seal for this move: another book's, another move's, or one changed on the way. */
export async function open(key: CryptoKey, id: string, blob: string): Promise<string | null> {
  try {
    const all = base64.decode(blob);
    if (all[0] !== form || all.length < 29) return null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(1, 13), additionalData: boundTo(id) }, key, all.slice(13));
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch {
    return null;
  }
}

/** What only this device needs to know about a move. */
const ownOnly = new Set(["elsewhere", "inBook"]);

/** The move as the book keeps it: as this phone writes it down, base units as text, with its `rev`. */
export const recordOf = (move: Move): string =>
  JSON.stringify({ ...move, rev: move.rev ?? 0 }, (key, value: unknown) => (ownOnly.has(key) ? undefined : key === "units" ? String(value) : value));

class Bad extends Error {}
const bad = (): never => {
  throw new Bad();
};
type Plain = Record<string, unknown>;
const record = (value: unknown): Plain => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Plain) : bad());
const words = (value: unknown, most = 256): string => (typeof value === "string" && value.length <= most ? value : bad());
const whole = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : bad());
const yesNo = (value: unknown): boolean => (typeof value === "boolean" ? value : bad());
const oneOf = <T extends string>(all: readonly T[], value: unknown): T => (all.includes(value as T) ? (value as T) : bad());
const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined => (value === undefined ? undefined : read(value));
const texts = (value: unknown): string[] => (Array.isArray(value) && value.length <= 20 ? value.map((one) => words(one)) : bad());
const amountIn = (value: unknown): Amount => {
  const { units, scale } = record(value), found = digits(words(units, 80));
  return found === null ? bad() : { units: found, scale: whole(scale) <= 64 ? (scale as number) : bad() };
};
const moneyIn = (value: unknown): Money => {
  const money = record(value), asset = optional(money.asset, (one) => words(one));
  return { symbol: words(money.symbol, 40), amount: amountIn(money.amount), ...(asset === undefined ? {} : { asset }) };
};
/** Without the fields that are not there, so that what is kept is what was written. */
const kept = <T extends object>(fields: T): T => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;

const states: readonly State[] = ["waiting", "short", "checking", "moving", "done", "returned", "held", "neverLeft", "expired"];
const news: readonly News[] = ["underWay", "short", "held", "over"];

function legIn(value: unknown): Leg {
  const leg = record(value);
  return kept({
    address: words(leg.address),
    memo: optional(leg.memo, (one) => words(one)),
    out: amountIn(leg.out),
    into: optional(leg.into, amountIn),
    atLeast: optional(leg.atLeast, amountIn),
    nonce: optional(leg.nonce, (one) => words(one)),
    ton: optional(leg.ton, (one) => {
      const ton = record(one);
      return { boc: words(ton.boc, 8_192), body: words(ton.body), seqno: whole(ton.seqno), until: whole(ton.until) };
    }),
    deadline: whole(leg.deadline),
    closes: optional(leg.closes, whole),
    state: oneOf(states, leg.state),
    isConfirmed: optional(leg.isConfirmed, yesNo),
    isFailed: optional(leg.isFailed, yesNo),
    received: optional(leg.received, amountIn),
    landed: optional(leg.landed, whole),
    refunded: optional(leg.refunded, amountIn),
    cameAs: optional(leg.cameAs, texts),
    settledAs: optional(leg.settledAs, texts),
    paidOutAs: optional(leg.paidOutAs, texts),
    receipt: optional(leg.receipt, (one) => words(one, 8_192)),
  });
}

/**
 * The move in a record of this wallet's book, or null for one that is not whole, is about another move than its id says, or belongs to another wallet.
 * Fields this app does not know are left out: only the device that wrote them ever writes that move again.
 */
export function readRecord(plain: string, id: string, account: string): Move | null {
  try {
    const move = record(JSON.parse(plain));
    if (move.id !== id || move.account !== account) return null;
    const legs = Array.isArray(move.legs) && move.legs.length > 0 && move.legs.length <= 12 ? move.legs.map(legIn) : bad();
    return kept<Move>({
      id,
      account,
      kind: oneOf(["swap", "send", "deposit", "nearDeposit"], move.kind),
      date: whole(move.date),
      out: moneyIn(move.out),
      into: moneyIn(move.into),
      atLeast: optional(move.atLeast, amountIn),
      network: optional(move.network, (one) => (isNetwork(words(one, 20)) ? (one as Move["network"]) : bad())),
      recipient: optional(move.recipient, (one) => words(one)),
      comment: optional(move.comment, (one) => words(one)),
      legs,
      transaction: optional(move.transaction, (one) => {
        const sent = record(one), nonce = words(sent.nonce, 30);
        return { hash: words(sent.hash, 100), bytes: words(sent.bytes, 8_192), nonce: digits(nonce) === null ? bad() : nonce, lastBlock: whole(sent.lastBlock) };
      }),
      isUntold: optional(move.isUntold, yesNo),
      isWarned: optional(move.isWarned, yesNo),
      seen: optional(move.seen, (one) => oneOf(news, one)),
      card: optional(move.card, (one) => words(one, 100)),
      instead: optional(move.instead, texts),
      rev: whole(move.rev),
    });
  } catch {
    return null;
  }
}

/** An end of a leg, which nothing undoes. */
const ends: ReadonlySet<State> = new Set(["done", "returned", "neverLeft"]);
/** How far a leg has come. Every step the app takes goes up, or stays: held and moving go back and forth, and count the same. */
const reached: Readonly<Record<State, number>> = { waiting: 0, checking: 0, expired: 1, short: 2, moving: 3, held: 3, done: 4, returned: 4, neverLeft: 4 };
const later: Readonly<Record<News, number>> = { underWay: 1, short: 2, held: 2, over: 3 };

/** One leg as two devices know it: an end once either saw one, never back from it, and otherwise the one further on. A tie goes to the device that made it. */
const pick = (mine: Leg, theirs: Leg): Leg => ({
  ...(ends.has(mine.state) || reached[mine.state] > reached[theirs.state] ? mine : theirs),
  // Its maker never puts an end off, and here it may have been cut (`Wallet.bounded`).
  deadline: Math.min(mine.deadline, theirs.deadline),
});

/**
 * What the device that made a move wrote about it, put together with what this device knows. Null when nothing changes here: a move this device made (only it
 * writes that one), an older or the same word of its maker, or legs that are not the same move's.
 */
export function mergeMove(mine: Move | undefined, theirs: Move): Move | null {
  if (!mine) return { ...theirs, elsewhere: true };
  if (!mine.elsewhere || (theirs.rev ?? 0) <= (mine.rev ?? 0) || theirs.legs.length !== mine.legs.length) return null;
  const merged: Move = { ...theirs, legs: theirs.legs.map((leg, index) => pick(mine.legs[index]!, leg)), elsewhere: true };
  // Told is told, here or there, and the person has seen what either device showed.
  if (!(mine.isUntold && theirs.isUntold)) delete merged.isUntold;
  if (mine.isWarned || theirs.isWarned) merged.isWarned = true;
  const seen = [mine.seen, theirs.seen].reduce<News | undefined>((best, one) => (one && (!best || later[one] > later[best]) ? one : best), undefined);
  if (seen) merged.seen = seen;
  else delete merged.seen;
  settle(merged);
  return merged;
}

/** A no from the book's server, in its own word, or no answer at all. */
export class BookError extends Error {
  readonly word: string;
  constructor(word: string) {
    super(word);
    this.name = "BookError";
    this.word = word;
  }
}

/** Twenty records a write, each at most what one text at the server's door may be. */
const most = 20, biggest = 16_384, codeLife = minutes(4), pages = 50;
/** The longest answer read: a page is never more than the whole book, a megabyte of records and their names. A longer one is no answer. */
const longest = 2_097_152;
/** How often the book is read while Home or Activity is in sight. */
const inSightTurn = seconds(30);
const moveId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * One wallet's book, as this device reads and writes it. The service makes it the first time it is asked for and loads this file only then, so the first
 * page carries nothing of it. Nothing here is ever in the way of money.
 */
export class BookSync {
  private readonly parts: ServiceParts;
  private readonly account: string;
  private keys: BookKeys | null = null;
  /** The code the last answer brought, so the next request needs no extra trip. */
  private code: { text: string; came: Moment } | null = null;
  private turn: Promise<unknown> = Promise.resolve();
  private soon: object | null = null;
  private isOver = false;
  private lastRead: Moment | null = null;

  constructor(parts: ServiceParts, account: string) {
    this.parts = parts;
    this.account = account;
    parts.store.onWrite = (isNew) => this.wrote(isNew);
  }

  /** Brings in what the other devices wrote and sends what this one did. Once in 30 seconds, unless it is due now. True when a move came in. Never throws. */
  async catchUp(isDue = false): Promise<boolean> {
    const { clock } = this.parts;
    if (!isDue && this.lastRead && since(this.lastRead, clock) < inSightTurn) return false;
    this.lastRead = moment(clock);
    try {
      const isNew = await this.pull();
      // What came in is there, also when this device's own can't go out right now.
      await this.push().catch(() => undefined);
      return isNew;
    } catch {
      // A book that can't be reached is no answer about anything, and the wallet goes on without it.
      return false;
    }
  }

  /** A move was written down here (`isNew`) or changed. A new one goes at once, beside its money: the other devices have to know of it even when this app is closed right after. */
  private wrote(isNew: boolean): void {
    if (isNew) void this.push().catch(() => undefined);
    else this.later();
  }

  /** What the other devices wrote since the last look, brought into the moves here. True when one came in or changed. */
  pull(): Promise<boolean> {
    return this.alone(() => this.read());
  }

  /** What this device wrote that the book does not have yet. */
  push(): Promise<void> {
    return this.alone(() => this.write());
  }

  /** Something was written here. The book hears of it a moment later, together with whatever comes right after. */
  private later(): void {
    const mine = (this.soon = {});
    void this.parts.clock
      .pause(300)
      .then(() => (this.soon === mine ? this.push() : undefined))
      .catch(() => undefined);
  }

  /** The wallet was logged out of, or another one opened. What comes back late is kept nowhere. */
  stop(): void {
    this.isOver = true;
    this.soon = null;
  }

  private alone<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => undefined);
    return next;
  }

  /** The keys, once the wallet has a points key. Without a server, or before that, there is no book, and asking costs nothing. */
  private async ready(): Promise<BookKeys | null> {
    if (this.keys) return this.keys;
    const { server, wallet } = this.parts;
    // A wallet from before points has its points key once its password is typed again.
    const pass = server === null ? null : await wallet.vault.points(this.account);
    return pass && !this.isOver ? (this.keys ??= await bookKeys(pass.key)) : null;
  }

  private async read(): Promise<boolean> {
    const keys = await this.ready();
    if (!keys) return false;
    const { store } = this.parts, { account } = this;
    let cursor = await store.sync(({ cursors }) => cursors[account] ?? 0), changed = 0;
    for (let page = 0; page < pages; page++) {
      const said = await this.ask(keys, "since", { cursor: String(cursor) }), next = Number(digits(text(at(said, "cursor")) ?? "") ?? Number.NaN), found = list(at(said, "records"));
      // The server takes 15 digits. One it would refuse is not kept, or this device never reads its book again.
      if (!(next <= 999_999_999_999_999) || !found) throw new BookError("unreadable");
      const theirs: Move[] = [];
      for (const one of found) {
        const id = text(at(one, "id")), blob = text(at(one, "blob"));
        // A record that does not open is not this wallet's, or not what its device sealed. It is passed over, never shown.
        const plain = id !== null && blob !== null ? await open(keys.seal, id, blob) : null, move = plain === null ? null : readRecord(plain, id!, account);
        if (move) theirs.push(move);
      }
      if (this.isOver) break;
      changed += await store.sync(({ moves, cursors }) => {
        cursors[account] = next;
        let count = 0;
        for (const move of theirs) {
          const index = moves.findIndex((one) => one.id === move.id), merged = mergeMove(moves[index], move);
          if (!merged) continue;
          count += 1;
          if (index >= 0) moves[index] = merged;
          else {
            // Newest first, as everything here is, and nothing that was here moves.
            const after = moves.findIndex((one) => one.date < merged.date);
            moves.splice(after < 0 ? moves.length : after, 0, merged);
          }
        }
        return count;
      });
      cursor = next;
      if (at(said, "more") !== true) break;
    }
    return changed > 0;
  }

  private async write(): Promise<void> {
    const keys = await this.ready();
    if (!keys) return;
    const { store } = this.parts, { account } = this;
    const waiting = (await store.all(account)).filter((move) => !move.elsewhere && moveId.test(move.id) && move.inBook !== (move.rev ?? 0));
    for (let from = 0; from < waiting.length && !this.isOver; from += most) {
      const batch = waiting.slice(from, from + most), records: JsonObject[] = [];
      for (const move of batch) {
        const blob = await seal(keys.seal, move.id, recordOf(move));
        // One too big for the book never goes, and is not tried again until it changes.
        if (blob.length <= biggest) records.push({ id: move.id, blob });
      }
      if (records.length > 0) await this.ask(keys, "put", { records });
      if (this.isOver) return;
      await store.sync(({ moves }) => {
        for (const sent of batch) {
          // A move that changed meanwhile goes with the next write.
          const now = moves.find((one) => one.id === sent.id);
          if (now && (now.rev ?? 0) === (sent.rev ?? 0)) now.inBook = sent.rev ?? 0;
        }
      });
    }
  }

  /** One signed request. A code that got too old on the way gets one more try. */
  private async ask(keys: BookKeys, action: "since" | "put", more: JsonObject): Promise<Json> {
    const { server: url, http, clock } = this.parts, path = `/book/${action}`;
    for (const isLast of [false, true]) {
      const body = stableText({ book: keys.id, code: await this.freshCode(), ...more });
      const signature = base64.encode(ed25519.sign(bytes(`Ryme book request\n${path}\n${hex.encode(sha256(bytes(body)))}`), keys.sign));
      const answer = await http({ url: url + path, method: "POST", body, timeout: 15_000, headers: { "X-Ryme-Signature": signature }, most: longest });
      const said = tryParse(answer.body), code = text(at(said, "code"));
      this.code = code === null ? null : { text: code, came: moment(clock) };
      if (answer.status === 200 && said !== undefined) return said;
      const word = text(at(said, "error")) ?? "trouble";
      if (word !== "code" || isLast) throw new BookError(word);
    }
    throw new BookError("code");
  }

  private async freshCode(): Promise<string> {
    const { server: url, http, clock } = this.parts, kept = this.code;
    this.code = null;
    if (kept && since(kept.came, clock) < codeLife) return kept.text;
    const answer = await http({ url: `${url}/book/code`, method: "POST", body: "{}", timeout: 10_000, most: 1024 });
    const fresh = answer.status === 200 ? text(at(tryParse(answer.body), "code")) : null;
    if (fresh === null) throw new BookError("offline");
    return fresh;
  }
}
