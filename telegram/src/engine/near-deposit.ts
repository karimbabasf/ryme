import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import type { NearProof } from "./activity";
import type { State } from "./activity";
import { Unreadable } from "./http";
import { at, isEmpty, type Json, text, tryParse, units } from "./json";
import type { NearRpc } from "./near-rpc";
import { larger } from "./units";

/**
 * Plain NEAR sent to the wallet's own address, and the one transaction that turns it into balance. One-time deposit
 * addresses do not take plain NEAR.
 */
export const wrapper = "wrap.near";
export const nearAsset = "nep141:wrap.near";
/**
 * Stays behind for fees. A deposit burns about 0.001 NEAR, but all 120 Tgas it may use are paid up front at 0.001 NEAR each or more
 * (`min_gas_purchase_price`, read from the chain on 2026-12-20), and the rest comes back seconds later. With less than that here NEAR takes
 * no transaction at all.
 */
export const reserve = 150_000_000_000_000_000_000_000n;
/** What the gas costs up front. An account with less can sign nothing, also when all it brings in is wrapped already. */
const upFront = 125_000_000_000_000_000_000_000n;
/** Less than this is not worth a Face ID. */
const smallest = 10_000_000_000_000_000_000_000n;
/** What wrap.near asks once for keeping an account's balance. */
export const registration = 1_250_000_000_000_000_000_000n;
/** What somebody has to send to an empty address for any of it to reach the balance, rounded up to say it simply. */
export const leastNear = 170_000_000_000_000_000_000_000n;
/** How many blocks NEAR will still take a transaction for. */
export const validBlocks = 86_400;

/** What sits on the wallet's own NEAR address. */
export interface Waiting {
  /** To be wrapped now. */
  readonly plain: bigint;
  /** Already wrapped: what an earlier attempt left behind, or wNEAR somebody sent here. */
  readonly wrapped: bigint;
  readonly needsRegistration: boolean;
}

/** Null when there is nothing there worth bringing in. */
export async function waitingAt(rpc: NearRpc, account: string): Promise<Waiting | null> {
  const balance = await rpc.account(account);
  if (balance === null || balance < upFront) return null;
  const here = await lookAt(rpc, account, balance);
  return here.plain + here.wrapped >= smallest ? here : null;
}

/** Whether this much is still there, so that it can't have been brought in. Fees somebody paid since don't count as gone. */
export async function stillHolds(units: bigint, rpc: NearRpc, account: string): Promise<boolean> {
  const balance = await rpc.account(account);
  if (balance === null) return false;
  const { plain, wrapped } = await lookAt(rpc, account, balance);
  return plain + wrapped + smallest / 2n >= units;
}

async function lookAt(rpc: NearRpc, account: string, balance: bigint): Promise<Waiting> {
  const [held, storage] = await Promise.all([
    rpc.view(wrapper, "ft_balance_of", { account_id: account }),
    rpc.view(wrapper, "storage_balance_of", { account_id: account }),
  ]);
  const wrapped = units(held), needsRegistration = storage === null;
  if (wrapped === null) throw new Unreadable();
  return { plain: larger(balance - reserve - (needsRegistration ? registration : 0n), 0n), wrapped, needsRegistration };
}

/** What a finished transaction did. Null while it is not final, which decides nothing. */
export function outcomeOf(result: Json, brought: bigint): State | null {
  const status = at(result, "status");
  // All of it or none: NEAR undoes the wrap when a later step of the same transaction fails.
  if (!isEmpty(at(status, "Failure"))) return "returned";
  const value = text(at(status, "SuccessValue"));
  let used: Json | undefined;
  try {
    used = value === null ? undefined : tryParse(base64.decode(value));
  } catch {
    return null;
  }
  if (used === undefined) return null;
  // The last step says how much the balance took. Anything it gave back is still on the NEAR address.
  return units(used) === brought ? "done" : "returned";
}

/** NEAR writes the transaction, a byte for the kind of key, and the 64 bytes that key made of the transaction's hash. An account here is its own public key. */
export function isSignedBy(account: string, sent: NearProof | undefined): boolean {
  try {
    const bytes = base64.decode(sent?.bytes ?? "");
    return bytes.length > 65 && ed25519.verify(bytes.slice(-64), sha256(bytes.slice(0, -65)), hex.decode(account));
  } catch {
    return false;
  }
}
