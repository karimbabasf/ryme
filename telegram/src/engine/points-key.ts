import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import { fromSeed, openKeys, wipe } from "./keys";
import type { WordList } from "./word-list";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * Never change them: every wallet would get a new key, and the server takes only the first. The second one locks the chats on this phone, the last two seal
 * and sign the book of moves, the same on every device of the wallet (docs/book-sync.md).
 */
const label = bytes("ryme points 1"), chats = bytes("ryme chats 1"), book = { seal: bytes("ryme book 1"), sign: bytes("ryme book sign 1") };

/**
 * The key that counts points. It comes from the same seed phrase as the wallet key by a one-way road of its own, so the same words give the same points
 * in any app that does this. It moves no money. But the keys of the book of moves come from it, so whoever has it can read the moves and write records of
 * his own: nothing a record says may choose where money goes (docs/book-sync.md).
 */
export class PointsKey {
  /** What the server knows it by: its public half, in hex. */
  readonly name: string;
  private readonly secret: Uint8Array;

  constructor(secret: Uint8Array) {
    this.secret = secret;
    this.name = hex.encode(ed25519.getPublicKey(secret));
  }

  static from = (seed: Uint8Array): PointsKey => new PointsKey(hkdf(sha256, seed, undefined, label, 32));

  /** Good for this path and this body. The body holds a code that works once. */
  sign(path: string, body: Uint8Array): string {
    return base64.encode(ed25519.sign(bytes(`Ryme points request\n${path}\n${hex.encode(sha256(body))}`), this.secret));
  }

  /** What the chats on this phone are locked with. Nobody can read it back out of what this gives. */
  async chatKey(): Promise<CryptoKey> {
    const key = hkdf(sha256, this.secret, undefined, chats, 32) as Uint8Array<ArrayBuffer>;
    try {
      return await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
    } finally {
      wipe(key);
    }
  }

  /** What the book of moves is sealed and signed with. Nobody can read this key back out of them. Whoever asks wipes them. */
  bookSecrets(): { seal: Uint8Array; sign: Uint8Array } {
    return { seal: hkdf(sha256, this.secret, undefined, book.seal, 32), sign: hkdf(sha256, this.secret, undefined, book.sign, 32) };
  }

  get kept(): string {
    return base64.encode(this.secret);
  }
}

/**
 * What the phone keeps for points, made while the words are open anyway: the points key, and the one thing the wallet key ever signs for them. It opens
 * without a face, because it moves nothing.
 */
export interface PointsPass {
  readonly wallet: string;
  readonly key: PointsKey;
  readonly link: string;
}

export function makePass(entropy: Uint8Array, list: WordList): PointsPass {
  const { near, ton } = openKeys(entropy, list), key = fromSeed(entropy, list, PointsKey.from);
  try {
    return { wallet: near.hex, key, link: base64.encode(near.sign(bytes(linkText(near.hex, key.name)))) };
  } finally {
    near.close();
    ton.close();
  }
}

/**
 * "This points key speaks for this wallet." Everything this wallet key can move money with is JSON that starts with a brace, a hash of 32 bytes, or
 * something that ends in a hash. This starts with a word, is longer, and ends in words that are always the same, so it can't be taken for any of them,
 * whatever the two names in the middle are. The server writes the same text (server/supabase/functions/_shared/sign.ts).
 */
export const linkText = (wallet: string, key: string): string => `Ryme points

This key may count points for this wallet.
Wallet: ${wallet}
Points key: ${key}

It only counts points. This text can't move any money.
`;

/** How it lies in the wallet's record, which says whose it is. */
export interface KeptPass {
  readonly secret: string;
  readonly link: string;
}

export function keptPass(entropy: Uint8Array, list: WordList): KeptPass {
  const { key, link } = makePass(entropy, list);
  return { secret: key.kept, link };
}

/** Null for anything that is no key. Points are nothing to lose a wallet over, so nobody but this ever looks at it. */
export function readPass({ secret, link }: KeptPass, wallet: string): PointsPass | null {
  try {
    const raw = base64.decode(secret);
    return typeof link === "string" && raw.length === 32 ? { wallet, key: new PointsKey(raw), link } : null;
  } catch {
    return null;
  }
}
