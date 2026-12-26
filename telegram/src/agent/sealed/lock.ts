import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { hex } from "@scure/base";
import { joined } from "./wire";

/**
 * NEAR AI's end-to-end encryption, version 4, with its Ed25519 suite. The whole question is locked on this phone to the key of the model's sealed hardware, and the whole answer comes back
 * locked to this one question. Whoever carries them sees sizes and times. Held to NEAR's own test vectors, the ones its four SDKs share.
 */

/** `badKey`: nothing can be locked to it. `broken`: it does not open with this question's key, or is not in the form or the order it has to be. */
export class LockTrouble extends Error {
  readonly kind: "badKey" | "broken";
  constructor(kind: LockTrouble["kind"]) {
    super(kind);
    this.name = "LockTrouble";
    this.kind = kind;
  }
}
export const broken = (): never => { throw new LockTrouble("broken"); };

const path = "/v1/chat/completions", suite = 2;
export const kinds = { whole: 1, event: 2, end: 3, abort: 4 } as const;
export type Kind = keyof typeof kinds;

/** A question on its way, with what it takes to open the answer. The secrets live as long as this does. */
export interface Question {
  /** In hex, for the body. */
  readonly locked: string;
  /** This question's own public key, in hex, for the header. */
  readonly replyKey: string;
  readonly secret: Uint8Array;
  readonly nonce: Uint8Array;
  readonly reply: Uint8Array;
  readonly isStream: boolean;
}
/** Every random part of a lock. Given only by the test vectors. */
export interface Dice {
  readonly reply: Uint8Array;
  readonly pair: Uint8Array;
  readonly nonce: Uint8Array;
  readonly seal: Uint8Array;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
export const random = (count: number): Uint8Array => crypto.getRandomValues(new Uint8Array(count));
const bigEndian = (value: bigint, count: number): Uint8Array => Uint8Array.from({ length: count }, (_, index) => Number((value >> BigInt(8 * (count - 1 - index))) & 255n));

/** Locks `body` to the model's key. A new pair of keys and a new nonce every time. `now` in milliseconds. */
export function lock(
  body: Uint8Array, modelKey: Uint8Array, model: string, isStream: boolean, now: number,
  dice: Dice = { reply: ed25519.getPublicKey(random(32)), pair: random(32), nonce: random(16), seal: random(24) },
): Question {
  if (body.length >= 4_000_000) return broken();
  const { reply, pair, nonce, seal } = dice, start = joined([4], bigEndian(BigInt(Math.floor(now / 1000)), 8), nonce, bigEndian(BigInt(body.length), 4), body), frame = new Uint8Array(padded(start.length, 256));
  frame.set(start);
  const secret = sharedSecret(pair, modelKey), key = hkdf(sha256, secret, undefined, bytes("ed25519_encryption"), 32);
  const box = xchacha20poly1305(key, seal, requestLabel(reply, model, isStream)).encrypt(frame);
  return { locked: hex.encode(joined(x25519.getPublicKey(pair), seal, box)), replyKey: hex.encode(reply), secret, nonce, reply, isStream };
}

export const requestLabel = (reply: Uint8Array, model: string, isStream: boolean): Uint8Array =>
  joined(bytes("nearai-e2ee-request-v4"), [suite], reply, [0], bytes(path), [0], bytes(model), [0, isStream ? 1 : 0]);

/** Opens the pieces of one answer, in order, each once. The salt of the first one holds for all of them. */
export class Opener {
  count = 0n;
  private readonly question: Question;
  private salt: Uint8Array | null = null;
  private key: Uint8Array = new Uint8Array();

  constructor(question: Question) {
    this.question = question;
  }

  /** The JSON inside. Anything out of its place does not open. */
  open(locked: string, kind: Kind): Uint8Array {
    const { question } = this;
    if (locked.length % 2 !== 0 || locked.length < 2 * (16 + 24 + 4 + 16) || !/^[0-9a-fA-F]+$/.test(locked)) return broken();
    const blob = hex.decode(locked.toLowerCase()), salt = blob.slice(0, 16);
    if (this.salt === null) {
      this.salt = salt;
      this.key = hkdf(sha256, question.secret, salt, joined(bytes("nearai-e2ee-response-key-v4"), [suite], question.reply, [0], question.nonce), 32);
    } else if (!this.salt.every((one, index) => one === salt[index])) return broken();
    let frame: Uint8Array;
    try {
      frame = xchacha20poly1305(this.key, blob.slice(16, 40), this.label(salt, kind)).decrypt(blob.slice(40));
    } catch {
      return broken();
    }
    const length = frame.length < 4 ? 0 : new DataView(frame.buffer, frame.byteOffset).getUint32(0), end = 4 + length;
    if (length === 0 || end > frame.length || frame.length !== padded(end, 64) || frame.subarray(end).some((one) => one !== 0)) return broken();
    if (kind === "event") this.count += 1n;
    return frame.slice(4, end);
  }

  private label(salt: Uint8Array, kind: Kind): Uint8Array {
    const { reply, nonce, isStream } = this.question;
    return joined(
      bytes("nearai-e2ee-response-v4"), [suite], reply, [0], nonce, [0], salt, [0], bytes(path), [0, isStream ? 1 : 0, 0, kinds[kind], 0], bigEndian(this.count, 8), [kind === "event" ? 0 : 1],
    );
  }
}

/** Padmé: the size says little more than how long it roughly is. */
export function padded(length: number, block: number): number {
  let size = length;
  if (length > 1) {
    const e = 31 - Math.clz32(length), z = e - (32 - Math.clz32(e));
    if (z > 0) size = Math.ceil(length / 2 ** z) * 2 ** z;
  }
  return Math.ceil(Math.max(size, block) / block) * block;
}

/** The model signs with an Ed25519 key and agrees on secrets with the same one in its other form. A key that makes the same secret with everybody is no key. */
export function sharedSecret(pair: Uint8Array, modelKey: Uint8Array): Uint8Array {
  try {
    const secret = x25519.getSharedSecret(pair, ed25519.utils.toMontgomery(modelKey));
    if (secret.some((one) => one !== 0)) return secret;
  } catch {
    // Not a point, or one of the few that have no secret to share.
  }
  throw new LockTrouble("badKey");
}
