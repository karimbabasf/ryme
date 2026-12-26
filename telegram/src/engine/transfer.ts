import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64, hex } from "@scure/base";
import { days, fromIso, iso, minutes } from "./clock";
import { at, isObject, type JsonObject, list, stableText, text, tryParse } from "./json";
import { nearText, type SigningKey } from "./keys";
import { contract } from "./ledger";

const head = [0x56, 0x28, 0xf6, 0xc6, 0x00];

/** The 32 bytes that let intents.near run a transfer once: magic, version, its salt, an end date, then randomness. */
export class Nonce {
  readonly bytes: Uint8Array;
  private constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  static make(salt: Uint8Array, deadline: number, random: Uint8Array): Nonce {
    if (salt.length !== 4 || random.length !== 15) throw new Error("A nonce has 4 bytes of salt and 15 of chance");
    const bytes = new Uint8Array(32);
    bytes.set(head);
    bytes.set(salt, 5);
    new DataView(bytes.buffer).setBigUint64(9, BigInt(deadline) * 1_000_000n, true);
    bytes.set(random, 17);
    return new Nonce(bytes);
  }

  static fresh = (salt: Uint8Array, deadline: number): Nonce => Nonce.make(salt, deadline, crypto.getRandomValues(new Uint8Array(15)));

  static read(written: string | null | undefined): Nonce | null {
    try {
      const bytes = base64.decode(written ?? "");
      return bytes.length === 32 && head.every((byte, index) => bytes[index] === byte) ? new Nonce(bytes) : null;
    } catch {
      return null;
    }
  }

  get text(): string {
    return base64.encode(this.bytes);
  }

  get salt(): Uint8Array {
    return this.bytes.slice(5, 9);
  }

  get deadline(): number {
    return Number(new DataView(this.bytes.buffer, this.bytes.byteOffset).getBigUint64(9, true) / 1_000_000n);
  }
}

export type TransferProblem =
  | "unreadable" | "wrongContract" | "wrongSigner" | "wrongNonce" | "deadline" | "notOneTransfer" | "wrongReceiver" | "wrongAsset" | "wrongAmount"
  /** Something is in there that this app never writes. */
  | "stranger";

export class TransferError extends Error {
  readonly problem: TransferProblem;
  constructor(problem: TransferProblem) {
    super(problem);
    this.name = "TransferError";
    this.problem = problem;
  }
}

/**
 * How long a signature may stay good. The transfer runs in seconds or not at all, and the shorter this is the sooner
 * "it never left" can be proven.
 */
export const longestLife = minutes(3);
/** How far past a deadline both clocks must be before a transfer is called dead. */
export const deadlineMargin = 30_000;
/**
 * How long the nonce outlives the transfer. intents.near may forget a nonce once its own date has passed, and until then
 * an unused nonce proves the transfer never ran.
 */
const nonceLife = days(30);

/** The one thing this app ever signs for intents.near: one asset, one exact amount, to one receiver, for minutes. */
export interface Transfer {
  readonly signer: string;
  readonly receiver: string;
  readonly asset: string;
  readonly units: bigint;
}

export interface SignedTransfer {
  readonly receiver: string;
  readonly nonce: Nonce;
  readonly deadline: number;
  /** The name intents.near will know it by, whether or not anybody answers. */
  readonly hash: string;
  readonly body: JsonObject;
}

export const payloadOf = ({ signer, receiver, asset, units }: Transfer, nonce: Nonce, deadline: number): string =>
  stableText({
    signer_id: signer,
    verifying_contract: contract,
    deadline: iso(deadline),
    nonce: nonce.text,
    intents: [{ intent: "transfer", receiver_id: receiver, tokens: { [asset]: String(units) } }],
  });

export const payloadHash = (payload: string): string => base58.encode(sha256(new TextEncoder().encode(payload)));

const hasOnly = (json: JsonObject, ...names: string[]): boolean => Object.keys(json).sort().join() === names.sort().join();

/** Reads a payload back the way a stranger would and throws unless it says exactly this transfer. Nothing gets a signature without passing here. */
export function checkPayload(transfer: Transfer, payload: string, salt: Uint8Array, now: number): void {
  const refuse = (problem: TransferProblem): never => {
    throw new TransferError(problem);
  };
  const body = tryParse(payload);
  if (!isObject(body)) return refuse("unreadable");
  if (!hasOnly(body, "signer_id", "verifying_contract", "deadline", "nonce", "intents")) refuse("stranger");
  if (body.verifying_contract !== contract) refuse("wrongContract");
  if (body.signer_id !== transfer.signer) refuse("wrongSigner");
  const deadline = fromIso(text(body.deadline));
  if (deadline === null || deadline <= now || deadline - now > longestLife) return refuse("deadline");
  const nonce = Nonce.read(text(body.nonce));
  if (nonce === null || hex.encode(nonce.salt) !== hex.encode(salt) || nonce.deadline < deadline) refuse("wrongNonce");
  const intents = list(body.intents), intent = intents?.[0];
  if (intents?.length !== 1 || at(intent, "intent") !== "transfer") refuse("notOneTransfer");
  if (!isObject(intent) || !hasOnly(intent, "intent", "receiver_id", "tokens")) return refuse("stranger");
  if (intent.receiver_id !== transfer.receiver) refuse("wrongReceiver");
  const tokens = intent.tokens;
  if (!isObject(tokens) || !hasOnly(tokens, transfer.asset)) return refuse("wrongAsset");
  if (transfer.units <= 0n || tokens[transfer.asset] !== String(transfer.units)) refuse("wrongAmount");
}

/** Writes the payload, checks it, and signs those same bytes. `now` is 1Click's clock, not the phone's. */
export function signTransfer(transfer: Transfer, key: SigningKey, salt: Uint8Array, now: number): SignedTransfer {
  if (key.hex !== transfer.signer) throw new TransferError("wrongSigner");
  const deadline = Math.floor((now + longestLife) / 1000) * 1000;
  const nonce = Nonce.fresh(salt, deadline + nonceLife);
  const payload = payloadOf(transfer, nonce, deadline);
  checkPayload(transfer, payload, salt, now);
  return {
    receiver: transfer.receiver,
    nonce,
    deadline,
    hash: payloadHash(payload),
    body: {
      standard: "raw_ed25519",
      payload,
      public_key: nearText(key.publicKey),
      signature: nearText(key.sign(new TextEncoder().encode(payload))),
    },
  };
}
