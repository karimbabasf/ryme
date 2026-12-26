import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { base32, base58, base58xrp, base64urlnopad, bech32, bech32m, createBase58check, hex } from "@scure/base";
import type { NetworkId } from "./networks";

/**
 * The forms this app pays, and every checksum they carry. 1Click gives a normal quote for some mistyped addresses, so
 * this is the only check there is. Forms that lose money are left out: Bitcoin versions anyone can spend from, the old
 * Bitcoin Cash form that is a Bitcoin address too, Cardano staking keys, a lone 0x1.
 */
export function readAddress(network: NetworkId, typed: string): string | null {
  let text = typed.trim();
  // Printable ASCII and nothing else, so no letter can stand in for another.
  if (!/^[\x21-\x7e]{1,128}$/.test(text)) return null;
  // QR codes carry these in capitals, which mean the same.
  if (["btc", "ltc", "bch", "cardano"].includes(network) && text === text.toUpperCase()) text = text.toLowerCase();
  if (nobody.has(text.toLowerCase())) return null;
  try {
    return checks[network](text) ? text : null;
  } catch {
    return null;
  }
}

/** Good addresses with nobody behind them, and the contract that holds everybody's money. What is sent there is gone. */
const nobody = new Set([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
  "11111111111111111111111111111111",
  "intents.near",
]);

const check58 = createBase58check(sha256);

/** A 20 byte hash behind one of these version bytes. */
const hash58 = (text: string, ...versions: number[]): boolean => {
  const bytes = check58.decode(text);
  return bytes.length === 21 && versions.includes(bytes[0]!);
};

/** Version 0 with 20 or 32 bytes, or version 1 with exactly 32. */
function segwit(text: string, prefix: string): boolean {
  const version = text[prefix.length + 1] === "q" ? 0 : 1;
  const read = (version === 0 ? bech32 : bech32m).decode(text as `${string}1${string}`);
  const program = bech32.fromWords(read.words.slice(1));
  return read.prefix === prefix && read.words[0] === version && (program.length === 32 || (version === 0 && program.length === 20));
}

const cashLetters = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** CashAddr: a 40 bit checksum over the prefix and the payload. Type 0 or 1 with a 20 byte hash. */
function cash(text: string): boolean {
  const body = text.startsWith("bitcoincash:") ? text.slice(12) : text;
  if (!/^[qp][a-z0-9]{41}$/.test(body)) return false;
  const words = [...body].map((letter) => cashLetters.indexOf(letter));
  if (words.includes(-1)) return false;
  let sum = 1n;
  for (const value of [...[..."bitcoincash"].map((letter) => letter.charCodeAt(0) & 31), 0, ...words]) {
    const top = sum >> 35n;
    sum = ((sum & 0x07ffffffffn) << 5n) ^ BigInt(value);
    for (const [bit, factor] of [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n].entries()) {
      if ((top >> BigInt(bit)) & 1n) sum ^= factor;
    }
  }
  const payload = bech32.fromWords(words.slice(0, -8));
  return sum === 1n && payload.length === 21 && (payload[0] === 0x00 || payload[0] === 0x08);
}

/** A payment key on mainnet: with a staking part, 57 bytes, or alone, 29. */
function cardano(text: string): boolean {
  if (!/^addr1[qzyxvw]/.test(text)) return false;
  const read = bech32.decode(text as `${string}1${string}`, 128);
  const bytes = bech32.fromWords(read.words);
  const kind = bytes[0]! >> 4;
  return read.prefix === "addr" && (bytes[0]! & 15) === 1 && bytes.length === (kind <= 3 ? 57 : kind === 6 || kind === 7 ? 29 : 0);
}

/** Any capital in an EVM address means it carries a checksum. */
function evm(text: string): boolean {
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) return false;
  const lower = text.slice(2).toLowerCase();
  if (text.slice(2) === lower) return true;
  const hash = hex.encode(keccak_256(new TextEncoder().encode(lower)));
  return [...text.slice(2)].every((letter, index) => letter === (parseInt(hash[index]!, 16) >= 8 ? letter.toUpperCase() : letter.toLowerCase()));
}

export function crc16(bytes: Uint8Array): number {
  let sum = 0;
  for (const byte of bytes) {
    sum ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) sum = sum & 0x8000 ? ((sum << 1) ^ 0x1021) & 0xffff : (sum << 1) & 0xffff;
  }
  return sum;
}

export interface TonAddress {
  /** The address itself, however it was spelled: the same place for EQ and UQ. */
  readonly raw: string;
  readonly bounceable: boolean;
}

/** A mainnet address in the everyday chain. A testnet one has another flag, and nothing on mainnet answers there. */
export function readTon(text: string): TonAddress | null {
  if (!/^[A-Za-z0-9_-]{48}$/.test(text)) return null;
  const bytes = base64urlnopad.decode(text);
  const [tag, chain] = bytes;
  if (crc16(bytes.subarray(0, 34)) !== ((bytes[34]! << 8) | bytes[35]!)) return null;
  if ((tag !== 0x11 && tag !== 0x51) || chain !== 0) return null;
  const hash = hex.encode(bytes.subarray(2, 34));
  return /^0+$/.test(hash) ? null : { raw: `0:${hash}`, bounceable: tag === 0x11 };
}

/** The friendly form for showing: what is sent there stays, also before the address was ever used. */
export function writeTon(raw: string): string {
  const bytes = new Uint8Array(36);
  bytes.set([0x51, 0]);
  bytes.set(hex.decode(raw.slice(2)), 2);
  const sum = crc16(bytes.subarray(0, 34));
  bytes.set([sum >> 8, sum & 255], 34);
  return base64urlnopad.encode(bytes);
}

function stellar(text: string): boolean {
  if (!/^G[A-Z2-7]{55}$/.test(text)) return false;
  const bytes = base32.decode(text);
  return bytes.length === 35 && bytes[0] === 0x30 && crc16(bytes.subarray(0, 33)) === (bytes[33]! | (bytes[34]! << 8));
}

const checks: Record<NetworkId, (text: string) => boolean> = {
  eth: evm,
  base: evm,
  arb: evm,
  op: evm,
  pol: evm,
  avax: evm,
  bsc: evm,
  // A wallet is a key, and a key is a point on the curve. The account that holds its USDC never is, stands beside it in every explorer,
  // and 1Click would open another one that belongs to it, where nobody signs for anything.
  sol: (text) => text.length <= 44 && ed25519.Point.fromBytes(base58.decode(text)) !== null,
  // The 64 hex characters of a key, or a named mainnet account. Not the 0x form NEAR would also allow.
  near: (text) => /^(?:[0-9a-f]{64}|(?=.{1,64}$)[a-z0-9]+(?:[-_.][a-z0-9]+)*\.(?:near|tg))$/.test(text),
  btc: (text) => (/^[13]/.test(text) ? hash58(text, 0x00, 0x05) : /^bc1(?:q|p.{58}$)/.test(text) && segwit(text, "bc")),
  ltc: (text) => (/^[LM]/.test(text) ? hash58(text, 0x30, 0x32) : /^ltc1(?:q|p.{58}$)/.test(text) && segwit(text, "ltc")),
  doge: (text) => hash58(text, 0x1e, 0x16),
  bch: cash,
  zec(text) {
    const bytes = check58.decode(text);
    return bytes.length === 22 && bytes[0] === 0x1c && (bytes[1] === 0xb8 || bytes[1] === 0xbd);
  },
  tron: (text) => hash58(text, 0x41),
  cardano,
  // These two carry no checksum, so their form is all there is to check.
  sui: (text) => /^0x[0-9a-fA-F]{64}$/.test(text),
  aptos: (text) => /^0x[0-9a-fA-F]{64}$/.test(text),
  xrp(text) {
    const bytes = base58xrp.decode(text);
    const sum = sha256(sha256(bytes.subarray(0, 21)));
    return bytes.length === 25 && bytes[0] === 0x00 && bytes.subarray(21).every((byte, index) => byte === sum[index]);
  },
  ton: (text) => readTon(text) !== null,
  stellar,
};
