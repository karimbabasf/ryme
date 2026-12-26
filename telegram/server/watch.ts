import { amount, type Amount } from "../src/amount";
import { readAddress, readTon } from "../src/engine/addresses";
import { type Clock, days, hours, minutes, seconds } from "../src/engine/clock";
import { type Asset, coins, gram, gramDecimals } from "../src/engine/coins";
import { get, type Http, NoAnswer, retrying, Unreadable } from "../src/engine/http";
import { at, flag, type Json, list, text, tryParse, units } from "../src/engine/json";
import { reserve } from "../src/engine/near-deposit";
import { NearRpc } from "../src/engine/near-rpc";
import { readStatus, type SwapStatus } from "../src/engine/one-click";
import { larger, total } from "../src/engine/units";
import { say, type Talk } from "./i18n/say";
import * as words from "./words";

/** A one-time address of 1Click's, which knows what came of it. */
interface Place {
  readonly address: string;
  readonly memo?: string;
}

type What =
  /** Money coming in through a one-time address. */
  | { readonly kind: "deposit"; readonly places: readonly Place[] }
  /** One send, in as many payments as it took. */
  | { readonly kind: "send"; readonly places: readonly Place[] }
  /** One swap, in as many payments as it took: into the balance, or GRAM to the wallet's own address on TON. */
  | { readonly kind: "swap"; readonly places: readonly Place[] }
  /** GRAM sent from the wallet's own address, by the hash of the signed message. The address is not needed. */
  | { readonly kind: "gramOut"; readonly body: string }
  /** The wallet's own address on TON, and the last transaction that was looked at. */
  | { readonly kind: "gramIn"; readonly address: string; readonly after?: string }
  /** The wallet's own address on NEAR, and what was there at the last look. */
  | { readonly kind: "nearIn"; readonly account: string; readonly had?: string };

/**
 * One thing somebody waits for. It lives in a queued message, from one look to the next, and in no other place: the last look leaves nothing
 * behind that is read again.
 */
export interface Watch {
  readonly chat: number;
  readonly what: What;
  readonly began: number;
  /** Nobody looks after this. */
  readonly ends: number;
  /** When something last changed. What moves is looked at more often than what does not. */
  readonly moved: number;
  readonly looks: number;
  /** What was last seen of it. */
  readonly seen?: string;
  /** It was said that this one takes long. */
  readonly isLate?: true;
  /** The language their Telegram is in, for every message of it. A watch from before it was kept speaks English. */
  readonly lang?: string;
}

export interface Say {
  /** Names the event and not the look, so that two looks at one payment make one message. */
  readonly key: string;
  readonly text: string;
}

export interface Look {
  readonly says: readonly Say[];
  /** Null when there is nothing left to find out, or it has been long enough. */
  readonly next: Watch | null;
}

export interface Reads {
  readonly http: Http;
  readonly clock: Clock;
}

/** As long as 1Click keeps a one-time address open. A payment on TON is in a block within two minutes, or never. */
const lifeOf: Record<"deposit" | "send" | "swap" | "gramOut", number> = { deposit: days(4), send: days(4), swap: days(4), gramOut: hours(1) };
/** 1Click knows an address the moment it gives it out. After this long it never will. */
const unknownFor = minutes(10);
/** A send or a swap signed for NEAR Intents is dead after minutes, so one that nobody has seen by now is not coming. */
const lateAfter = hours(1);
/** Less than this is an advertisement with a coin in it. */
const leastGram = 10_000_000n, leastNear = 10_000_000_000_000_000_000_000n;
/** A send or a swap is at most a few assets of one coin. */
const mostPlaces = 10;
/** Money with no message, with a comment, and with a sealed one. Everything else is a contract talking, and its change. */
const payments: readonly (string | null)[] = [null, "0x00000000", "0x2167da4b"];

export const isOwn = (what: What): boolean => what.kind === "gramIn" || what.kind === "nearIn";

/**
 * How long until the next look, in whole seconds because the queue takes no others: an eighth of the time that nothing happened. Most money comes within minutes, and an address can stay unpaid
 * for days. Every look costs four of the queue's operations, and a month has a million of them.
 */
export function pause({ what, moved, ends }: Pick<Watch, "what" | "moved" | "ends">, now: number): number {
  const wait = Math.min(Math.max((now - moved) / 8, seconds(20)), isOwn(what) ? minutes(30) : hours(2));
  // The last look is at the very end, where the next day's watch of the same address takes over.
  return Math.ceil((now < ends ? Math.min(wait, ends - now) : wait) / seconds(1));
}

/** A watch that begins now. One of the wallet's own address ends with the day, so that there are never two of them: see `desk.ts`. */
export const begin = (chat: number, what: What, now: number, moved = now, lang?: string): Watch => ({
  chat, what, began: now, moved, looks: 0,
  ends: what.kind === "gramIn" || what.kind === "nearIn" ? (dayOf(now) + 1) * days(1) : now + lifeOf[what.kind],
  ...(lang === undefined ? {} : { lang }),
});
/** Whether a watch from another version is one that `begin` could have made. */
export const isSound = ({ began, ends }: Watch, now: number): boolean => began <= now + minutes(1) && ends > began && ends - began <= days(4);
export const dayOf = (time: number): number => Math.floor(time / days(1));

/** What the phone asked for, or null. Only its form is checked: whatever it names, the words come from the chain and go to whoever asked. */
export function readWhat(json: Json | undefined): What | null {
  const kind = text(at(json, "kind")), address = text(at(json, "address"));
  switch (kind) {
    case "deposit":
    case "send":
    case "swap": {
      const rows = list(at(json, "places")) ?? [];
      const places = rows.flatMap((row): Place[] => {
        const to = text(at(row, "address")), memo = text(at(row, "memo"));
        return to !== null && /^[\w.:-]{2,128}$/.test(to) && (memo === null || /^[\w-]{1,64}$/.test(memo)) ? [{ address: to, ...(memo === null ? {} : { memo }) }] : [];
      });
      return places.length === rows.length && places.length > 0 && places.length <= (kind === "deposit" ? 1 : mostPlaces) ? { kind, places } : null;
    }
    case "gramOut": {
      const body = text(at(json, "body"));
      return body !== null && /^[A-Za-z0-9+/]{43}=$/.test(body) ? { kind, body } : null;
    }
    case "gramIn":
      return address !== null && readTon(address) ? { kind, address } : null;
    case "nearIn":
      return address !== null && /^[0-9a-f]{64}$/.test(address) && readAddress("near", address) ? { kind, account: address } : null;
    default:
      return null;
  }
}

/** Looks once. A service that does not answer is no news, and the next look asks again. */
export async function look(watch: Watch, reads: Reads): Promise<Look> {
  const now = reads.clock.now();
  let found: Found;
  try {
    found = await lookAt(watch, reads);
  } catch (error) {
    found = error instanceof Unknown && now - watch.began > unknownFor ? unknown(watch, now) : {};
  }
  const { says = [], seen = watch.seen, what = watch.what, isOver = false, isLate = watch.isLate } = found;
  // What TON has not made final by the end of the day is looked at once more, a little later.
  const grace = what.kind === "gramIn" ? minutes(2) : 0;
  if (isOver || now >= watch.ends + grace) return { says, next: null };
  const moved = seen === watch.seen ? watch.moved : now;
  return { says, next: { ...watch, what, looks: watch.looks + 1, moved, ...(seen === undefined ? {} : { seen }), ...(isLate ? { isLate } : {}) } };
}

/**
 * 1Click doesn't know it. Whoever sent money is told once, after as long as for any other that is late, and until then it is looked for. Neither the
 * coin nor the place is named: only 1Click could say them, and the phone tells the bot nothing but the address.
 */
function unknown({ what, began, lang }: Watch, now: number): Found {
  if (what.kind !== "send") return { isOver: true };
  if (now - began < lateAfter) return {};
  return { says: [{ key: `${what.places.map(({ address }) => address).join()}:late`, text: words.lost(say(lang)) }], isOver: true };
}

interface Found {
  readonly says?: readonly Say[];
  readonly seen?: string;
  readonly what?: What;
  readonly isOver?: boolean;
  readonly isLate?: true;
}

function lookAt(watch: Watch, reads: Reads): Promise<Found> {
  const { what } = watch, t = say(watch.lang);
  switch (what.kind) {
    case "deposit":
      return lookAtDeposit(t, what.places[0]!, watch.seen, reads);
    case "send":
      return lookAtSend(t, what.places, watch, reads);
    case "swap":
      return lookAtSwap(t, what.places, watch, reads);
    case "gramOut":
      return lookAtGramOut(t, what.body, reads);
    case "gramIn":
      return lookAtGramIn(t, what, watch, reads);
    case "nearIn":
      return lookAtNearIn(t, what, reads);
  }
}

// Through 1Click

const base = "https://1click.chaindefuser.com/v0/status?";

interface Order extends SwapStatus {
  readonly request: Json | undefined;
  readonly quote: Json | undefined;
}

async function order({ address, memo }: Place, { http, clock }: Reads): Promise<Order> {
  const answer = await read(http, clock, base + new URLSearchParams({ depositAddress: address, ...(memo === undefined ? {} : { depositMemo: memo }) }));
  return { ...readStatus(answer), request: at(answer, "quoteResponse", "quoteRequest"), quote: at(answer, "quoteResponse", "quote") };
}

/** Nobody there knows this address. */
class Unknown extends Error {}

async function read(http: Http, clock: Clock, url: string): Promise<Json> {
  const answer = await retrying(clock, async () => {
    const said = await get(http, url);
    if ([429, 502, 503, 504].includes(said.status)) throw new NoAnswer();
    return said;
  });
  const json = tryParse(answer.body);
  if (answer.status === 404) throw new Unknown();
  if (answer.status !== 200 || json === undefined) throw new Unreadable();
  return json;
}

const assets = new Map<string, { symbol: string; asset: Asset }>(
  coins.flatMap(({ symbol, assets: own }) => own.flatMap((asset) => [asset.id, asset.arrives ?? asset.id].map((id) => [id, { symbol, asset }] as const))),
);
const assetIn = (request: Json | undefined, side: "originAsset" | "destinationAsset") => assets.get(text(at(request, side)) ?? "");

/** An amount 1Click names, in the coin it counts it in. */
function sumOf(found: bigint | null, held: { symbol: string; asset: Asset } | undefined): words.Sum | null {
  return found === null || found <= 0n || !held ? null : { symbol: held.symbol, amount: amount(found, held.asset.decimals) };
}

async function lookAtDeposit(t: Talk, place: Place, seen: string | undefined, reads: Reads): Promise<Found> {
  const now = await order(place, reads), { stage, request } = now, from = assetIn(request, "originAsset"), into = assetIn(request, "destinationAsset");
  if (text(at(request, "depositType")) !== "ORIGIN_CHAIN" || text(at(request, "recipientType")) !== "INTENTS" || !from || !into) return { isOver: true };
  const say = (what: string, text: string): Say[] => [{ key: `${place.address}:${place.memo ?? ""}:${what}`, text }];
  switch (stage) {
    case "done":
    case "refunded": {
      // A refund of a deposit lands in the balance too, so to its owner it is the same.
      const came = stage === "done" ? (sumOf(now.unitsOut, into) ?? sumOf(now.deposited, from)) : sumOf(now.refunded, from);
      return came ? { says: say("over", words.received(t, came)), isOver: true } : { seen: stage };
    }
    case "short": {
      const came = sumOf(now.deposited, from), news = `short ${came?.amount.units ?? ""}`;
      return { seen: news, says: seen !== news && came ? say(news, words.tooLittle(t, came)) : [] };
    }
    case "failed":
      return { says: say("over", words.troubleComing(t, from.symbol)), isOver: true };
    default:
      return { seen: stage ?? seen };
  }
}

async function lookAtSend(t: Talk, places: readonly Place[], { began, isLate }: Watch, reads: Reads): Promise<Found> {
  const orders = await Promise.all(places.map((place) => order(place, reads)));
  const arrived: Amount[] = [], back: Amount[] = [];
  let isWrong = false, open = 0, isGoing = false;
  const first = assetIn(orders[0]!.request, "destinationAsset"), to = text(at(orders[0]!.request, "recipient"));
  for (const { stage, request, quote, unitsOut, refunded, payout } of orders) {
    const from = assetIn(request, "originAsset"), into = assetIn(request, "destinationAsset");
    if (text(at(request, "recipientType")) !== "DESTINATION_CHAIN" || text(at(request, "recipient")) !== to || !from || into !== first) return { isOver: true };
    const came = stage === "done" ? sumOf(unitsOut, into) : null, returned = stage === "refunded" ? sumOf(refunded, from) : null;
    // Paid out on another chain it has arrived once there is a payment there, which can come after 1Click's "success".
    if (came && (payout !== null || into!.asset.network === "near")) {
      const least = units(at(quote, "minAmountOut"));
      if (least !== null && came.amount.units < least) isWrong = true;
      else arrived.push(came.amount);
    } else if (returned) back.push(returned.amount);
    else if (stage === "failed") isWrong = true;
    else {
      open += 1;
      isGoing ||= stage !== "waiting";
    }
  }
  const seen = orders.map(({ stage }) => stage ?? "").join();
  if (!first || to === null) return { isOver: true };
  const { symbol, asset: { network } } = first, name = places.map(({ address }) => address).join();
  if (open > 0) {
    if (reads.clock.now() - began < lateAfter) return { seen };
    // What is still moving is told when it arrives. What nobody has seen by now never left, and only the phone can prove that.
    return { seen, says: isLate ? [] : [{ key: `${name}:late`, text: words.late(t, symbol, to, network) }], isLate: true, isOver: !isGoing };
  }
  const scale = Math.max(...[...arrived, ...back].map((one) => one.scale), 0);
  const sum = (some: Amount[]): words.Sum => ({ symbol, amount: total(some, scale)! });
  const said = isWrong
    ? words.troubleGoing(t, symbol, to, network)
    : back.length === 0
      ? words.arrived(t, sum(arrived), to, network)
      : arrived.length === 0
        ? words.cameBack(t, sum(back), to, network)
        : words.arrivedInPart(t, sum(arrived), sum(back), to, network);
  return { says: [{ key: `${name}:over`, text: said }], isOver: true };
}

/**
 * A swap ends in seconds, with the app open, and it is told all the same. Every amount is 1Click's: what it took in, what it paid out and
 * what it gave back.
 */
async function lookAtSwap(t: Talk, places: readonly Place[], { began }: Watch, reads: Reads): Promise<Found> {
  const orders = await Promise.all(places.map((place) => order(place, reads)));
  const from = assetIn(orders[0]!.request, "originAsset"), into = assetIn(orders[0]!.request, "destinationAsset"), to = text(at(orders[0]!.request, "recipient"));
  if (!from || !into || from.symbol === into.symbol || to === null) return { isOver: true };
  const paid: Amount[] = [], got: Amount[] = [], back: Amount[] = [];
  let isWrong = false, open = 0, isGoing = false;
  for (const { stage, request, quote, unitsOut, deposited, refunded, payout } of orders) {
    const kind = text(at(request, "recipientType"));
    // Into the balance, or GRAM paid out at the wallet's own address. 1Click talking about anything else is no swap of this app's.
    if (assetIn(request, "originAsset")?.symbol !== from.symbol || assetIn(request, "destinationAsset") !== into || text(at(request, "recipient")) !== to) return { isOver: true };
    if (kind !== "INTENTS" && !(kind === "DESTINATION_CHAIN" && into.symbol === gram.symbol)) return { isOver: true };
    const came = stage === "done" ? sumOf(unitsOut, into) : null, returned = stage === "refunded" ? sumOf(refunded, from) : null;
    const took = sumOf(deposited ?? units(at(quote, "amountIn")), assetIn(request, "originAsset"));
    // GRAM on TON is there once there is a payment there, which can come after 1Click's "success". The balance has it at once.
    if (came && took && (kind === "INTENTS" || payout !== null)) {
      const least = units(at(quote, "minAmountOut"));
      if (least !== null && came.amount.units < least) isWrong = true;
      else {
        got.push(came.amount);
        paid.push(took.amount);
      }
    } else if (returned) back.push(returned.amount);
    else if (stage === "failed") isWrong = true;
    else {
      open += 1;
      isGoing ||= stage !== "waiting";
    }
  }
  const seen = orders.map(({ stage }) => stage ?? "").join();
  // What is still moving is told when it is over. What nobody has seen after an hour never left, and the app says so.
  if (open > 0) return reads.clock.now() - began < lateAfter ? { seen } : { seen, isOver: !isGoing };
  const sum = (some: Amount[], { symbol }: { symbol: string }): words.Sum => ({ symbol, amount: total(some, Math.max(...some.map((one) => one.scale)))! });
  const said = isWrong
    ? words.troubleSwapping(t, from.symbol, into.symbol)
    : back.length === 0
      ? words.swapped(t, sum(paid, from), sum(got, into))
      : got.length === 0
        ? words.swapCameBack(t, sum(back, from), into.symbol)
        : words.swappedInPart(t, sum(paid, from), sum(got, into), sum(back, from));
  return { says: [{ key: `${places.map(({ address }) => address).join()}:over`, text: said }], isOver: true };
}

// On TON

const center = "https://toncenter.com/api/v3/";
const isFinal = (row: Json): boolean => text(at(row, "finality")) === "finalized" && flag(at(row, "emulated")) !== true;
const isSentBack = (row: Json): boolean => (list(at(row, "out_msgs")) ?? []).some((message) => flag(at(message, "bounced")) === true);
const gramSum = (found: bigint): words.Sum => ({ symbol: "GRAM", amount: amount(found, gramDecimals) });

async function rows({ http, clock }: Reads, route: string): Promise<Json[]> {
  const found = list(at(await read(http, clock, center + route), "transactions"));
  if (!found) throw new Unreadable();
  return found;
}

async function lookAtGramOut(t: Talk, body: string, reads: Reads): Promise<Found> {
  const [left] = await rows(reads, `transactionsByMessage?body_hash=${encodeURIComponent(body)}&direction=in`);
  if (left === undefined || !isFinal(left)) return {};
  const payment = list(at(left, "out_msgs"))?.[0], hash = text(at(payment, "hash")), value = units(at(payment, "value"));
  // It ran and paid nobody. The app says so, with the money still there.
  if (hash === null || value === null) return { isOver: true };
  await reads.clock.pause(1_100);
  const [there] = await rows(reads, `transactionsByMessage?msg_hash=${encodeURIComponent(hash)}&direction=in`);
  if (there === undefined || !isFinal(there)) return { seen: "left" };
  return { says: [{ key: `${body}:over`, text: isSentBack(there) ? words.gramCameBack(t, gramSum(value)) : words.gramArrived(t, gramSum(value)) }], isOver: true };
}

async function lookAtGramIn(t: Talk, what: Extract<What, { kind: "gramIn" }>, { began, ends }: Watch, reads: Reads): Promise<Found> {
  const from = what.after === undefined ? `start_utime=${Math.ceil(began / 1000)}` : `start_lt=${BigInt(what.after) + 1n}`;
  const says: Say[] = [];
  let { after } = what;
  for (const row of await rows(reads, `transactions?account=${what.address}&${from}&end_utime=${ends / 1000 - 1}&limit=50&sort=asc`)) {
    const lt = units(at(row, "lt")), came = at(row, "in_msg"), value = units(at(came, "value")), hash = text(at(row, "hash"));
    // Everything after one that is not final yet waits for it.
    if (lt === null || hash === null || !isFinal(row)) break;
    after = String(lt);
    const isPayment = text(at(came, "source")) !== null && payments.includes(text(at(came, "opcode"))) && flag(at(came, "bounced")) !== true && !isSentBack(row);
    if (isPayment && value !== null && value >= leastGram) says.push({ key: hash, text: words.received(t, gramSum(value)) });
  }
  return after === undefined ? {} : { says, seen: after, what: { ...what, after } };
}

// On NEAR

async function lookAtNearIn(t: Talk, what: Extract<What, { kind: "nearIn" }>, { http, clock }: Reads): Promise<Found> {
  const has = (await new NearRpc(http, clock).account(what.account)) ?? 0n, had = what.had === undefined ? has : BigInt(what.had);
  // Counted as the app counts what can be brought in. The gas that comes back after that stays under what is kept for fees.
  const more = larger(has - reserve, 0n) - larger(had - reserve, 0n);
  const says = more >= leastNear ? [{ key: `${what.account}:${has}`, text: words.nearWaits(t, { symbol: "NEAR", amount: amount(has - had, 24) }) }] : [];
  return { says, seen: String(has), what: { ...what, had: String(has) } };
}
