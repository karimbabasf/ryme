import { ed25519 } from "@noble/curves/ed25519.js";
import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { base58, hex } from "@scure/base";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { HDKey } from "micro-key-producer/slip10.js";
import type { WordList } from "./word-list";

export const wipe = (...secrets: Uint8Array[]): void => secrets.forEach((bytes) => bytes.fill(0));

/** A key or a signature the way NEAR writes one. */
export const nearText = (bytes: Uint8Array): string => `ed25519:${base58.encode(bytes)}`;

/** One key, in memory only while something is being signed. */
export class SigningKey {
  readonly publicKey: Uint8Array;
  private readonly secret: Uint8Array;

  constructor(secret: Uint8Array) {
    this.secret = secret;
    this.publicKey = ed25519.getPublicKey(secret);
  }

  /** The NEAR Intents account, which is also the wallet's own NEAR address: the public key as 64 hex characters. */
  get hex(): string {
    return hex.encode(this.publicKey);
  }

  sign(message: Uint8Array): Uint8Array {
    if (this.secret.every((byte) => byte === 0)) throw new Error("This key is closed");
    return ed25519.sign(message, this.secret);
  }

  close(): void {
    wipe(this.secret);
  }
}

export interface Keys {
  readonly near: SigningKey;
  readonly ton: SigningKey;
}

/** The paths NEAR and TON wallets use, so the 12 words open the same accounts elsewhere. */
const paths = { near: [44, 397, 0], ton: [44, 607, 0] };

/**
 * The two signing keys by themselves, 32 bytes each. They sign for these two accounts and lead nowhere else: every step of a
 * path is hardened, so nobody gets from a key back to the words.
 */
export const signingSecrets = (entropy: Uint8Array, list: WordList): Uint8Array =>
  fromSeed(entropy, list, (seed) => {
    const near = derive(seed, paths.near), ton = derive(seed, paths.ton), both = new Uint8Array(64);
    both.set(near);
    both.set(ton, 32);
    wipe(near, ton);
    return both;
  });

/** What BIP39 makes of the words, where every key comes from. It is gone when `use` is done with it. */
export function fromSeed<Made>(entropy: Uint8Array, list: WordList, use: (seed: Uint8Array) => Made): Made {
  const phrase = phraseBytes(entropy, list);
  const seed = pbkdf2(sha512, phrase, new TextEncoder().encode("mnemonic"), { c: 2048, dkLen: 64 });
  try {
    return use(seed);
  } finally {
    wipe(phrase, seed);
  }
}

/** Keys of their own: what they were made from can be wiped. */
export const keysFrom = (secrets: Uint8Array): Keys => ({ near: new SigningKey(secrets.slice(0, 32)), ton: new SigningKey(secrets.slice(32, 64)) });

export function openKeys(entropy: Uint8Array, list: WordList): Keys {
  const secrets = signingSecrets(entropy, list);
  try {
    return keysFrom(secrets);
  } finally {
    wipe(secrets);
  }
}

function derive(seed: Uint8Array, path: number[]): Uint8Array {
  let key = HDKey.fromMasterSeed(seed);
  for (const index of path) {
    const next = key.deriveChild(0x80000000 + index);
    wipe(key.privateKey, key.chainCode);
    key = next;
  }
  wipe(key.chainCode);
  return key.privateKey;
}

/** The words as bytes. As text they would stay in memory until the browser felt like clearing them. */
export function phraseBytes(entropy: Uint8Array, list: WordList): Uint8Array {
  const bits = new Uint8Array(entropy.length + 1);
  bits.set(entropy);
  bits[entropy.length] = sha256(entropy)[0]!;
  const count = (entropy.length * 3) / 4;
  const letters = new Uint8Array(count * 9);
  let end = 0;
  for (let word = 0; word < count; word += 1) {
    let index = 0;
    for (let bit = word * 11; bit < word * 11 + 11; bit += 1) index = (index << 1) | ((bits[bit >> 3]! >> (7 - (bit & 7))) & 1);
    if (word > 0) letters[end++] = 0x20;
    const spelled = list[index]!;
    for (let letter = 0; letter < spelled.length; letter += 1) letters[end++] = spelled.charCodeAt(letter);
  }
  const phrase = letters.slice(0, end);
  wipe(bits, letters);
  return phrase;
}

export type WordsProblem = { kind: "count" } | { kind: "unknown"; word: string } | { kind: "checksum" };

/** The secret behind 12 to 24 typed words, or what is wrong with them. */
export function readWords(typed: readonly string[], list: WordList): Uint8Array | WordsProblem {
  const words = typed.flatMap((word) => word.toLowerCase().split(/\s+/)).filter(Boolean);
  if (![12, 15, 18, 21, 24].includes(words.length)) return { kind: "count" };
  const stranger = words.find((word) => !list.includes(word));
  if (stranger !== undefined) return { kind: "unknown", word: stranger };
  try {
    return mnemonicToEntropy(words.join(" "), list as string[]);
  } catch {
    return { kind: "checksum" };
  }
}

export const showWords = (entropy: Uint8Array, list: WordList): string[] => entropyToMnemonic(entropy, list as string[]).split(" ");
