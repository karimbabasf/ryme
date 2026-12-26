import { base64 } from "@scure/base";
import { units } from "../../engine/json";
import { dig, type Said } from "../chains/json";
import { joined } from "./wire";

/** A signature, a certificate or a paper that can't be read in the one way there is to write it. */
export class Unsound extends Error {
  constructor(what: string) {
    super(what);
    this.name = "Unsound";
  }
}

export interface Element {
  readonly tag: number;
  readonly body: Uint8Array;
  /** With its tag and its length, which is what a signature covers. */
  readonly whole: Uint8Array;
}

/** The little of X.509 that is needed here: one element after the other, each with its length in front. */
export class Der {
  private rest: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.rest = bytes;
  }

  /** What comes next, or undefined at the end. */
  get tag(): number | undefined {
    return this.rest[0];
  }

  next(wanted?: number): Element {
    const { rest } = this, tag = rest[0];
    if (rest.length < 2 || tag === undefined || (wanted !== undefined && tag !== wanted)) throw new Unsound("der");
    let length = rest[1]!, head = 2;
    if (length & 0x80) {
      const count = length & 0x7f;
      // The length in its shortest form, or the same paper could be written in more than one way.
      if (count < 1 || count > 4 || rest.length < 2 + count || rest[2] === 0) throw new Unsound("der");
      length = rest.subarray(2, 2 + count).reduce((sum, one) => sum * 256 + one, 0);
      if (length < 0x80) throw new Unsound("der");
      head += count;
    }
    if (rest.length < head + length) throw new Unsound("der");
    const whole = rest.subarray(0, head + length);
    this.rest = rest.subarray(head + length);
    return { tag, body: whole.subarray(head), whole };
  }
}

/** "261220103000Z" or "20261220103000Z", in milliseconds. A day that isn't in the calendar is no time: the 13th month is not next January. */
export function timeOf({ tag, body }: Element): number {
  const text = String.fromCharCode(...body.subarray(0, 20)), found = (tag === 0x17 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : tag === 0x18 ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : /^$/).exec(text);
  if (!found?.[1] || body.length !== text.length) throw new Unsound("time");
  const [year, month, day, hour, minute, second] = found.slice(1).map(Number) as [number, number, number, number, number, number], time = new Date(0);
  time.setUTCFullYear(tag === 0x17 ? (year < 50 ? 2000 : 1900) + year : year, month - 1, day);
  time.setUTCHours(hour, minute, second);
  const isReal = time.getUTCMonth() === month - 1 && time.getUTCDate() === day && time.getUTCHours() === hour && time.getUTCMinutes() === minute && time.getUTCSeconds() === second;
  if (!isReal) throw new Unsound("time");
  return time.getTime();
}

/** The certificates in a text with BEGIN and END lines. */
export function certificatesIn(pem: string): Uint8Array[] {
  return pem.split("-----BEGIN CERTIFICATE-----").slice(1).map((part) => {
    try {
      return base64.decode(part.split("-----END CERTIFICATE-----", 1)[0]!.replace(/\s/g, ""));
    } catch {
      throw new Unsound("certificates");
    }
  });
}

// Keys and signatures. The browser checks them: ECDSA over P-256 with SHA-256, and over P-384 with SHA-384.

export interface Key {
  readonly size: 32 | 48;
  /** X and Y, without the byte in front. */
  readonly raw: Uint8Array;
}
/** The names an EC key carries, as they stand in front of it. */
const named = new Map<string, 32 | 48>([["06072a8648ce3d020106082a8648ce3d030107", 32], ["06072a8648ce3d020106052b81040022", 48]]);
export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (one) => one.toString(16).padStart(2, "0")).join("");
export const isSame = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((one, index) => one === b[index]);
/** A whole number as the iPhone reads one in a signed paper or a log: plain digits, written as a number or as text. Not "0x1f" or "-1", another way to write the same. */
export const digitsAt = (json: Said, path: string): bigint | null => units(dig(json, path));
export const countAt = (json: Said, path: string): number | null => { const found = digitsAt(json, path); return found !== null && found <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(found) : null; };

/** A key as a certificate has it (SubjectPublicKeyInfo). */
export function keyIn(info: Uint8Array): Key {
  const parts = new Der(new Der(info).next(0x30).body), size = named.get(hexOf(parts.next(0x30).body)), bits = parts.next(0x03).body;
  // One byte of unused bits, and one that says that both halves are there.
  if (size === undefined || bits.length !== 2 + 2 * size || bits[0] !== 0 || bits[1] !== 4) throw new Unsound("key");
  return { size, raw: bits.slice(2) };
}

/** A signature in DER as the two numbers side by side. Each is above zero and written without a zero too many, as CryptoKit wants them. */
export function halves(der: Uint8Array, size: number): Uint8Array {
  const outer = new Der(der), parts = new Der(outer.next(0x30).body), raw = new Uint8Array(size * 2);
  for (const at of [0, size]) {
    const { body } = parts.next(0x02), number = body[0] === 0 ? body.subarray(1) : body;
    if (number.length > size || number.length === 0 || (number[0]! & 0x80) !== (body[0] === 0 ? 0x80 : 0)) throw new Unsound("signature");
    raw.set(number, at + size - number.length);
  }
  if (outer.tag !== undefined || parts.tag !== undefined) throw new Unsound("signature");
  return raw;
}

export async function isSigned(signature: Uint8Array, body: Uint8Array, { size, raw }: Key): Promise<boolean> {
  const curve = { name: "ECDSA", namedCurve: size === 32 ? "P-256" : "P-384" };
  try {
    const key = await crypto.subtle.importKey("raw", joined([4], raw), curve, false, ["verify"]);
    return await crypto.subtle.verify({ name: "ECDSA", hash: size === 32 ? "SHA-256" : "SHA-384" }, key, joined(signature), joined(body));
  } catch {
    return false;
  }
}
