import { base64 } from "@scure/base";
import { bytesOf } from "../../src/agent/chains/evm";
import { joined } from "../../src/agent/sealed/wire";

/** Writes what `src/agent/sealed/der.ts` reads: certificates, revocation lists and signatures, with keys made on the spot. So a test can hold every kind of false paper. */
export type Bytes = Uint8Array | readonly number[];

/** One element: its tag, its length in the shortest form there is, and what is inside. */
export function der(tag: number, ...inside: readonly Bytes[]): Uint8Array {
  const body = joined(...inside), { length } = body;
  return joined([tag], length < 0x80 ? [length] : length < 0x100 ? [0x81, length] : [0x82, length >> 8, length & 0xff], body);
}
export const row = (...inside: readonly Bytes[]): Uint8Array => der(0x30, ...inside);
export const octets = (...inside: readonly Bytes[]): Uint8Array => der(0x04, ...inside);
export const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
export const fromHex = (text: string): Uint8Array => bytesOf(text)!;
export const oid = (name: string): Uint8Array => der(0x06, fromHex(name));
/** A number that is not below zero: no zeros in front, but for the one that keeps its sign. */
export function whole(number: Bytes): Uint8Array {
  const bytes = Array.from(number), first = bytes.findIndex((one) => one !== 0), short = first < 0 ? [0] : bytes.slice(first);
  return der(0x02, short[0]! & 0x80 ? [0] : [], short);
}
/** "2026-12-20T10:00:00Z" in the short form until 2049, and in the long one after it. */
export function time(iso: string): Uint8Array {
  const digits = iso.replace(/\D/g, "");
  return iso < "2050" ? der(0x17, utf8(`${digits.slice(2)}Z`)) : der(0x18, utf8(`${digits}Z`));
}
/** Who somebody is, as Intel writes it. */
export const title = (name: string): Uint8Array => row(der(0x31, row(oid("550403"), der(0x0c, utf8(name)))), der(0x31, row(oid("55040a"), der(0x0c, utf8("Intel Corporation")))));

// Keys

export interface Pair {
  readonly secret: CryptoKey;
  /** X and Y. */
  readonly raw: Uint8Array;
  /** The same as a certificate has it. */
  readonly info: Uint8Array;
}
export async function newPair(curve: "P-256" | "P-384" = "P-256"): Promise<Pair> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: curve }, true, ["sign", "verify"]), info = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
  return { secret: privateKey, raw: info.slice(curve === "P-256" ? -64 : -96), info };
}
/** The two numbers side by side, as a quote and Intel's papers carry them. */
export const signed = async ({ secret, raw }: Pair, body: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: raw.length === 64 ? "SHA-256" : "SHA-384" }, secret, joined(body)));
/** The same two numbers as certificates carry them. */
export const asDer = (raw: Uint8Array): Uint8Array => row(whole(raw.subarray(0, raw.length / 2)), whole(raw.subarray(raw.length / 2)));

// Certificates

export const ecdsa = (pair: Pair): Uint8Array => row(oid(pair.raw.length === 64 ? "2a8648ce3d040302" : "2a8648ce3d040303"));
export const extension = (name: string, value: Uint8Array, isCritical = false): Uint8Array => row(oid(name), isCritical ? der(0x01, [0xff]) : [], octets(value));
/** May sign for others, with at most so many more of its kind below it. */
export const authority = (most?: number): Uint8Array => extension("551d13", row(der(0x01, [0xff]), most === undefined ? [] : whole([most])), true);
export const noAuthority = extension("551d13", row(), true);
/** What a key is for, in one byte: 0x04 signs certificates, 0x02 signs revocation lists, 0xc0 signs anything else. */
export const uses = (bits: number): Uint8Array => extension("551d0f", der(0x03, [bits === 0 ? 0 : 31 - Math.clz32(bits & -bits)], [bits]), true);

export interface Wish {
  readonly subject: string;
  readonly of: Pair;
  readonly issuer: string;
  readonly by: Pair;
  readonly serial?: Bytes;
  readonly from?: string;
  readonly until?: string;
  readonly extensions?: readonly Uint8Array[];
  /** Changes the parts before they are signed: version, number, algorithm, issuer, life, subject, key and extensions, in this order. */
  readonly bend?: (parts: Uint8Array[]) => readonly Uint8Array[];
}
export async function certificate({ subject, of, issuer, by, serial = [1], from = "2018-05-21T10:50:10Z", until = "2033-05-21T10:50:10Z", extensions = [], bend = (parts) => parts }: Wish): Promise<Uint8Array> {
  const body = row(...bend([der(0xa0, whole([2])), whole(serial), ecdsa(by), title(issuer), row(time(from), time(until)), title(subject), of.info, der(0xa3, row(...extensions))]));
  return row(body, ecdsa(by), der(0x03, [0], asDer(await signed(by, body))));
}
export const pem = (...certificates: readonly Uint8Array[]): string =>
  certificates.map((one) => `-----BEGIN CERTIFICATE-----\n${base64.encode(one).replace(/.{64}(?=.)/g, "$&\n")}\n-----END CERTIFICATE-----\n`).join("");

export interface Taken {
  readonly issuer: string;
  readonly by: Pair;
  readonly serials?: readonly Bytes[];
  readonly from?: string;
  readonly until?: string;
  /** Changes the parts before they are signed: version, algorithm, issuer, from, until, and the rows when there are any. */
  readonly bend?: (parts: Uint8Array[]) => readonly Uint8Array[];
}
/** A list of certificates that somebody took back. */
export async function revocationList({ issuer, by, serials = [], from = "2026-12-19T00:00:00Z", until = "2027-01-19T05:31:20Z", bend = (parts) => parts }: Taken): Promise<Uint8Array> {
  const rows = serials.map((serial) => row(whole(serial), time(from), row(row(oid("551d15"), octets(der(0x0a, [1]))))));
  const body = row(...bend([whole([1]), ecdsa(by), title(issuer), time(from), time(until), ...(rows.length === 0 ? [] : [row(...rows)])]));
  return row(body, ecdsa(by), der(0x03, [0], asDer(await signed(by, body))));
}

/** The same bytes with one bit turned. A place below zero counts from the end. */
export function bent(bytes: Uint8Array, at: number, bit = 1): Uint8Array {
  const out = bytes.slice(), place = at < 0 ? bytes.length + at : at;
  out[place]! ^= bit;
  return out;
}
