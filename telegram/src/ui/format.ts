import { type Amount, compare, exactText, floorTo, isZero, parseAmount, toNumber } from "../amount";
import type { Coin } from "../wallet";
import { intl } from "./i18n/locale";
import { t } from "./i18n/t";

/**
 * Numbers, money and dates are written the way of the language the screens are in. An amount of a coin never goes through a float: its
 * exact digits are grouped and given the local decimal mark (`digitsIn`). Dollars and shares are estimates already, so Intl writes them.
 */
const made = new Map<string, Intl.NumberFormat>();
const numbers = (tag: string, options: Intl.NumberFormatOptions = {}): Intl.NumberFormat => {
  const key = `${tag} ${JSON.stringify(options)}`;
  let found = made.get(key);
  if (!found) made.set(key, (found = new Intl.NumberFormat(tag, options)));
  return found;
};
const dollar: Intl.NumberFormatOptions = { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol" };
const plain = { format: (value: number) => numbers(intl(), dollar).format(value) };
const small = { format: (value: number) => numbers(intl(), { ...dollar, minimumSignificantDigits: 2, maximumSignificantDigits: 4 }).format(value) };
const share = { format: (value: number) => numbers(intl(), { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value) };

export const minus = "\u2212";
const signed = (value: number, text: string, plus = "+") => (value > 0 ? plus : value < 0 ? minus : "") + text;

/** $1,204.08, and enough digits to mean something below a dollar: $0.1432, $0.00001234. */
export function dollars(value: number): string {
  const size = Math.abs(value);
  return size > 0 && size < 1 ? small.format(value) : plain.format(value);
}

/** Always two decimals, for money you own. Cut off, never rounded up. */
export function dollarsAndCents(value: number): string {
  const shown = floorCents(value);
  return shown === 0 && value > 0 ? t("Under {amount}", { amount: plain.format(0.01) }) : plain.format(shown);
}
export const floorCents = (value: number): number => Math.floor(value * 100 + 1e-6) / 100;

export const signedDollars = (value: number): string => {
  const size = Math.abs(value);
  return signed(size < 0.005 && size > 0 ? 0 : value, size < 1 && size >= 0.005 ? small.format(size) : plain.format(size));
};
export const percent = (value: number): string => share.format(Math.abs(value));
export const signedPercent = (value: number): string => {
  const text = percent(value);
  return text === share.format(0) ? text : signed(value, text);
};
/** 0.25%, and 0.3% where that is all of it. */
export const ratePercent = (value: number): string => numbers(intl(), { style: "percent", maximumFractionDigits: 2 }).format(Math.round(value * 10_000) / 10_000);
/** 3.1%, for a share of the money that would be lost. */
export const lossPercent = (value: number): string => numbers(intl(), { style: "percent", maximumFractionDigits: 1 }).format(Math.round(value * 1000) / 1000);

/** An exact decimal, such as "-1234.5", written the local way: 1,234.5 here, 1.234,5 in German, 1 234,5 in French, 1,234.5 in Hindi's own grouping too. */
export function digitsIn(tag: string, text: string): string {
  const isNegative = text.startsWith("-");
  const [whole = "", part] = (isNegative ? text.slice(1) : text).split(".");
  return (isNegative ? "-" : "") + numbers(tag).format(BigInt(whole || "0")) + (part === undefined ? "" : `${pointOf(tag)}${part}`);
}
const pointOf = (tag: string): string => numbers(tag).formatToParts(1.5).find((one) => one.type === "decimal")?.value ?? ".";
/** The same in the language of now. */
export const digits = (text: string): string => digitsIn(intl(), text);

const thousand: Amount = { units: 1000n, scale: 0 };
const one: Amount = { units: 1n, scale: 0 };
const thousandth: Amount = { units: 1n, scale: 3 };

/** Cut off, so the app never shows more of a coin than there is. */
function cut(value: Amount): string {
  const size = value.units < 0n ? { ...value, units: -value.units } : value;
  const places = compare(size, thousand) >= 0 ? 2 : compare(size, one) >= 0 ? 4 : compare(size, thousandth) >= 0 ? 6 : 10;
  return exactText(floorTo(value, Math.min(places, value.scale)));
}
export const coins = (value: Amount): string => digits(cut(value));

/**
 * For the agent's own words, which the model reads and answers from, and which money rules compare: always the English way, whatever
 * language the screens are in, so "1.234" can never come back as a thousand.
 */
export const coinsEn = (value: Amount): string => digitsIn("en-US", cut(value));
export const dollarsEn = (value: number): string => {
  const size = Math.abs(value);
  return numbers("en-US", size > 0 && size < 1 ? { ...dollar, minimumSignificantDigits: 2, maximumSignificantDigits: 4 } : dollar).format(value);
};

/** Capitals, accents and the room around it make no difference, as in every search on a phone. */
export const searched = (text: string): string => text.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** By its ticker, its name, or what it was called before. `wanted` comes from `searched`. */
export const isCalled = ({ symbol, name, alsoCalled = [] }: Pick<Coin, "symbol" | "name" | "alsoCalled">, wanted: string): boolean =>
  [symbol, name, ...alsoCalled].some((one) => searched(one).includes(wanted));

const isDollar = (coin: Pick<Coin, "symbol">) => /^USD/.test(coin.symbol);

/** For the bot, which writes in the language of whoever it tells. `tag` as Intl takes it. */
export function amountIn(tag: string, coin: Pick<Coin, "symbol">, value: Amount): string {
  const text = cut(value);
  if (!isDollar(coin)) return `${digitsIn(tag, text)} ${coin.symbol}`;
  const [whole, part = ""] = text.split(".");
  return `${digitsIn(tag, `${whole}.${part.padEnd(2, "0")}`)} ${coin.symbol}`;
}
export const amountOf = (coin: Pick<Coin, "symbol">, value: Amount): string => amountIn(intl(), coin, value);

/** Every digit, grouped. Where the number is money about to move, the review uses `exactText` itself. */
export const exactOf = (coin: Pick<Coin, "symbol">, value: Amount): string => `${digits(exactText(value))} ${coin.symbol}`;

/** "1 ETH = 2,490 USDC". Turned around where it would be a number nobody can read, such as 0.0004. */
export function rate(from: Pick<Coin, "symbol">, pay: Amount, to: Pick<Coin, "symbol">, get: Amount): string {
  const [paid, got] = [toNumber(pay), toNumber(get)], of = (value: number) => parseAmount(value.toFixed(12))!;
  if (paid <= 0 || got <= 0) return "0";
  return got / paid < 0.01 ? `1 ${to.symbol} = ${amountOf(from, of(paid / got))}` : `1 ${from.symbol} = ${amountOf(to, of(got / paid))}`;
}

export const worth = (coin: Pick<Coin, "price">, value: Amount): number | null => (coin.price === null ? null : coin.price * toNumber(value));
export const valueOf = (coin: Coin): number | null => worth(coin, coin.balance);

/** How much one price moved in dollars, from today's price and its change. */
export const movedBy = (price: number, change: number): number => price - price / (1 + change);

export const shortAddress = (text: string): string => (text.length > 14 ? `${text.slice(0, 6)}...${text.slice(-4)}` : text);
/** Both ends of a transaction or a one-time address. */
export const shortHash = (text: string): string => (text.length > 26 ? `${text.slice(0, 12)}...${text.slice(-10)}` : text);
/** The whole address, in fours, the way people compare it. The 0x stays with the first four. */
export const inFours = (text: string): string[] => text.match(/^0x.{1,4}|.{1,4}/gsu) ?? [];

const dates = new Map<string, Intl.DateTimeFormat>();
/** A date format in the language of now. */
export const dateFormat = (options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => {
  const key = `${intl()} ${JSON.stringify(options)}`;
  let found = dates.get(key);
  if (!found) dates.set(key, (found = new Intl.DateTimeFormat(intl(), options)));
  return found;
};

/** "Dec 19, 2026, 6:02:11 PM": exact enough to find a payment by. */
export const moment = (date: Date): string => dateFormat({ dateStyle: "medium", timeStyle: "medium" }).format(date);

export const time = (date: Date): string => dateFormat({ hour: "numeric", minute: "2-digit" }).format(date);
/** "Sunday 1:57 AM", for an end up to a day away. The time alone would read as today. */
export const dayAndTime = (date: Date): string => {
  const text = dateFormat({ weekday: "long", hour: "numeric", minute: "2-digit" }).format(date);
  return intl() === "en-US" ? text.replace(",", "").replace(" at ", " ") : text;
};

const relative = new Map<string, Intl.RelativeTimeFormat>();
export function ago(date: Date, now = Date.now()): string {
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return t("just now");
  let words = relative.get(intl());
  if (!words) relative.set(intl(), (words = new Intl.RelativeTimeFormat(intl(), { numeric: "always" })));
  if (minutes < 60) return words.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return words.format(-hours, "hour");
  return words.format(-Math.floor(hours / 24), "day");
}

/**
 * Why a text that was put into an amount field changed nothing. `either`: "1.234" is a thousand to one half of the world and a little more than
 * one to the other, so the person says which. `none`: it is no amount. Read in the same way by the iPhone app: RymeTests/Fixtures/amounts.json.
 */
export type Unread = { readonly kind: "either"; readonly small: string; readonly big: string } | { readonly kind: "none" };
export interface Typing {
  /** What the field holds now, with a dot for the decimals. */
  readonly text: string;
  readonly unread: Unread | null;
}

/**
 * What an amount field holds after an edit. `raw` is all of the field as the person sees it, in the language of now, and `before` what was kept.
 * A mark that is typed is the point, whichever of the two the keyboard has. Pasted text is read as the number it is, whichever country wrote it,
 * with its coin's own name beside it or not. Anything else changes nothing: taking letters or marks out of it is how 1.5 becomes 15.
 */
export function typeAmount(raw: string, before: string, decimals: number, unit: string): Typing {
  const text = plainDigits(raw), isKey = text.length <= 1 || isOneOff(text, fieldShown(before));
  const mark = pointOf(intl()), own = mark === "," ? /^\d*,?\d*$/ : /^\d*\.?\d*$/;
  // Its own way of writing comes first, or taking the last digit out of 1,2345 would leave a thousand.
  const isOwn = own.test(text), isTyped = isKey && /^\d*[.,]?\d*$/.test(text) && !isEither(text, mark);
  const number = isOwn || isTyped ? text.replace(",", ".") : readNumber(text, unit, mark);
  if (typeof number !== "string") {
    // One letter on a keyboard that has some is a slip, and nobody has to be told.
    return { text: before, unread: isKey && number.kind === "none" ? null : number };
  }
  const [whole = "", part] = number.split(".");
  const start = whole.replace(/^0+(?=\d)/, "");
  return { text: (part === undefined || decimals === 0 ? start : `${start || "0"}.${part.slice(0, decimals)}`).slice(0, 40), unread: null };
}

/** Whether one of them is the other with one letter more. That is what a key does, and hardly ever a paste. */
function isOneOff(a: string, b: string): boolean {
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  if (long.length !== short.length + 1) return false;
  let at = 0;
  while (at < short.length && long[at] === short[at]) at += 1;
  return long.slice(at + 1) === short.slice(at);
}

/**
 * A lone "1.234" where the app writes 1,5 could be either. So could a lone "1,234" where it writes 1.5 on a phone that does not: read as a thousand it
 * would be the bigger one, and nobody may send a thousand times what was meant.
 */
const isEither = (text: string, mark: string): boolean => (mark === "," ? /^[1-9]\d{0,2}\.\d{3}$/.test(text) : /^[1-9]\d{0,2},\d{3}$/.test(text) && phoneMark() === ",");
const phoneMark = (): string => pointOf(globalThis.navigator?.language ?? intl());

/** "1,234.56", "1.234,56", "1 234,56", India's "12,34,567.8" and "1,5" as they were meant. A lone "1,234" is what the language of now makes of it. */
function readNumber(text: string, unit: string, mark: string): string | Unread {
  const name = unit.replace(/\W/g, "\\$&");
  let body = text.trim().replace(new RegExp(`^${name}\\s*|\\s*${name}$`, "i"), "");
  // Dollars are an amount only of a coin that is one.
  if (isDollar({ symbol: unit })) body = body.replace(/^\$\s*|\s*\$$/, "");
  if (mark === "," && /^\d+,\d+$/.test(body)) return body.replace(",", ".");
  if (isEither(body, mark)) return { kind: "either", small: body.replace(",", "."), big: body.replace(/[.,]/, "") };
  const grouped = /^[1-9]\d{0,2}([\s,.'\u2019])\d{3}(?:\1\d{3})*(?:([.,])\d+)?$/.exec(body) ?? /^[1-9]\d?(,)\d{2}(?:,\d{2})*,\d{3}(?:(\.)\d+)?$/.exec(body);
  const isPoint = grouped?.[1] === "." && grouped[2] === undefined && body.indexOf(".") === body.lastIndexOf(".");
  if (grouped && !isPoint) {
    const [, between, point] = grouped;
    if (between === point) return { kind: "none" };
    const digits = body.split(between!).join("");
    return point ? digits.replace(point, ".") : digits;
  }
  return /^(?:\d+[.,]?\d*|[.,]\d+)$/.test(body) ? body.replace(",", ".") : { kind: "none" };
}

/** Every script's digits and marks as the ones of this keyboard, without the signs nobody sees that come along with a copy. */
const plainDigits = (text: string): string =>
  text.replace(/\p{Cf}/gu, "").replace(/[\u066b\uff0e]/g, ".").replace(/[\u066c\uff0c]/g, ",").replace(/(?!\d)\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    let zero = code;
    // Every script has its ten in one row.
    while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
    return String((code - zero) % 10);
  });

/** How a chosen share of a balance looks in the field: at most eight decimals, as on iPhone. The amount itself stays exact. */
export const fieldText = (value: Amount): string => (isZero(value) ? "" : exactText(floorTo(value, Math.min(value.scale, 8))));

/** An amount field in the language of now: the local decimal mark, and no grouping, so a comma in it is always the mark. */
export const fieldShown = (text: string): string => text.replace(".", pointOf(intl()));
export const readAmount = (text: string): Amount => parseAmount(text) ?? { units: 0n, scale: 0 };

/** The colour of a change, as a class. Always beside a sign, so colour is never the only cue. */
export const tint = (change: number): string => (Math.abs(change) < 0.00005 ? "flat" : change > 0 ? "rise" : "fall");
