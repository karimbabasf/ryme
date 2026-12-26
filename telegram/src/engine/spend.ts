import { type Amount, amount, floorTo, isZero } from "../amount";
import { readAddress, readTon } from "./addresses";
import type { Part } from "./balances";
import type { CoinEntry } from "./coins";
import { NoAnswer } from "./http";
import { digits } from "./json";
import { type NetworkId, paysOut } from "./networks";
import type { Refused, Token } from "./one-click";
import { part, smaller } from "./units";

export type Goal =
  | { kind: "swap"; into: CoinEntry }
  | { kind: "send"; to: string; network: NetworkId; comment: string };

/** What a person asks for: some of a coin, turned into another coin or sent to an address. */
export interface Spend {
  /** The balance row it comes from: a coin's symbol, or an asset id for one the app does not offer. */
  readonly from: string;
  /** Null spends everything. */
  readonly amount: Amount | null;
  readonly goal: Goal;
  /** In hundredths of a percent. */
  readonly slippage: number;
}

export type SpendTrouble =
  | { kind: "nothingToSpend" }
  | { kind: "notEnough" }
  /** GRAM pays its own way, and this would leave too little for that. */
  | { kind: "needsFee"; keep: Amount }
  /** Not an address on that network, or one with a mistake in it. */
  | { kind: "badAddress" }
  /** This wallet itself: its own addresses, or a deposit address, which takes one deposit and closes. */
  | { kind: "ownAddress" }
  /** The contract of a token, on this network or another. Coins sent to it are gone. */
  | { kind: "tokenContract" }
  /** Exchanges need a memo there and it cannot be sent. */
  | { kind: "networkNotSupported" }
  | { kind: "sameCoin" }
  /** Nobody will trade this right now, or at this size. */
  | { kind: "noPrice" }
  /** 1Click brings nothing to or from this network right now. `coin`: the one that lives there and can't be swapped for it. */
  | { kind: "paused"; network: NetworkId; coin?: string }
  /** Under what the network takes. In the coin's own units when 1Click names it. */
  | { kind: "tooSmall"; least: Amount | null }
  /** Gives up more than 3% of its value to fees and price. The fraction lost. */
  | { kind: "tooMuchLoss"; share: number }
  /** The price fell past the minimum that was on screen. Show a new one. */
  | { kind: "priceMoved" }
  /** The quote has waited too long. Ask again. */
  | { kind: "stale" }
  | { kind: "alreadySent" }
  /** The coin's last move has no answer yet and could still run until then. A second one could be the same money twice. */
  | { kind: "unsettled"; until: number }
  /** The coin's last move got no answer and may have gone after all. Said once, then the same ask goes through. */
  | { kind: "lastMayHaveGone" };

export class SpendError extends Error {
  readonly trouble: SpendTrouble;
  constructor(trouble: SpendTrouble) {
    super(trouble.kind);
    this.name = "SpendError";
    this.trouble = trouble;
  }
}

type Bare = Exclude<SpendTrouble["kind"], "needsFee" | "paused" | "tooSmall" | "tooMuchLoss" | "unsettled">;
export const no = (kind: Bare): SpendError => new SpendError({ kind });

/**
 * Which assets pay and how much each. Fewest first: one that covers it, and `preferred` before the rest. When it takes
 * several they share in proportion, because a last sliver would be too small to send by itself.
 */
export function split(parts: readonly Part[], typed: Amount, preferred: readonly string[]): Part[] {
  // In the finest units anybody here has. Cut to the digits that were typed, 9.99 and 8.50 would be 17.
  const scale = Math.max(typed.scale, ...parts.map((one) => one.amount.scale)), wanted = floorTo(typed, scale);
  const held = parts.map((one) => ({ one, units: floorTo(one.amount, scale).units }));
  if (wanted.units <= 0n) throw no("nothingToSpend");
  const rank = (asset: string) => (preferred.includes(asset) ? preferred.indexOf(asset) : preferred.length);
  const biggest = held.toSorted((a, b) => (a.units > b.units ? -1 : a.units < b.units ? 1 : 0));
  const single = biggest.toSorted((a, b) => rank(a.one.asset) - rank(b.one.asset)).find((next) => next.units >= wanted.units);
  if (single) {
    const cut = floorTo(wanted, single.one.amount.scale);
    if (isZero(cut)) throw no("nothingToSpend");
    return [{ asset: single.one.asset, amount: cut }];
  }
  const chosen: typeof held = [];
  let sum = 0n;
  for (const next of biggest) {
    if (sum >= wanted.units) break;
    chosen.push(next);
    sum += next.units;
  }
  if (sum < wanted.units) throw no("notEnough");
  let left = wanted.units;
  const shares = chosen.map((next) => {
    const cut = floorTo(amount(part(next.units, wanted.units, sum), scale), next.one.amount.scale);
    left -= floorTo(cut, scale).units;
    return cut;
  });
  // What the cuts left over goes to the first assets with room for it.
  for (const [index, next] of chosen.entries()) {
    if (left <= 0n) break;
    const share = shares[index]!, extra = smaller(next.one.amount.units - share.units, floorTo(amount(left, scale), share.scale).units);
    shares[index] = amount(share.units + extra, share.scale);
    left -= floorTo(amount(extra, share.scale), scale).units;
  }
  return chosen.flatMap((next, index) => (isZero(shares[index]!) ? [] : [{ asset: next.one.asset, amount: shares[index]! }]));
}

/** One spelling per place: a TON address has several, and some networks do not mind capitals. */
export const place = (address: string): string => readTon(address)?.raw ?? address.toLowerCase();

/** Every contract that is known to be no person: 1Click's list, and the ones it leaves out, which come later than the rest of the app. */
export async function contractsIn(tokens: readonly Token[]): Promise<ReadonlySet<string>> {
  // A part of the app that could not be fetched is a network that did not answer, and then nothing is sent.
  const { contracts } = await import("./contracts").catch(() => Promise.reject(new NoAnswer()));
  return new Set([...contracts, ...tokens.flatMap((token) => (token.contract === null ? [] : [place(token.contract)]))]);
}

/** Where the far side of a send lands, checked before anything is asked or signed. */
export function receiver(goal: Extract<Goal, { kind: "send" }>, contracts: ReadonlySet<string>, own: ReadonlySet<string>, isNative: boolean): string {
  if (!isNative && !paysOut(goal.network)) throw no("networkNotSupported");
  // A comment nobody can carry must not be dropped in silence: an exchange may need it to know whose money it is.
  if (!isNative && goal.comment !== "") throw no("networkNotSupported");
  const address = readAddress(goal.network, goal.to);
  if (address === null) throw no("badAddress");
  const where = place(address);
  if (own.has(where)) throw no("ownAddress");
  if (contracts.has(where)) throw no("tokenContract");
  return address;
}

/** The words for a way that is closed, whatever the amount. While a network is paused every quote over it gets them. */
export const isClosed = ({ status, words }: Refused): boolean => status === 400 && /pair is not available/i.test(words);

/** What a refused quote means for the spend, or null when it is not about the spend. */
export function refusal({ status, words }: Refused, decimals: number): SpendTrouble | null {
  if (status !== 400) return null;
  if (/too low/i.test(words)) {
    // A whole number of base units. Anything with a point or a comma in it is not guessed at.
    const least = digits(/at least\s+([0-9]{1,38})(?![0-9.,_])/i.exec(words)?.[1] ?? "");
    return { kind: "tooSmall", least: least === null ? null : amount(least, decimals) };
  }
  if (/recipient is not valid/i.test(words)) return { kind: "badAddress" };
  if (/no liquidity|failed to get quote|pair is not available/i.test(words)) return { kind: "noPrice" };
  return null;
}

/**
 * What a person typed beside a TON payment, without the letters nobody can see. Three of those hold an emoji or a word of some
 * languages together, so they stay between two letters that are not plain ones. In a number for an exchange nothing stays.
 */
export const cleanComment = (typed: string | undefined): string =>
  (typed ?? "")
    .replace(/(?![\n\u200c\u200d\ufe0f])[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replace(/(?<![^\0-\x7f])[\u200c\u200d\ufe0f]+|[\u200c\u200d]+(?=[\0-\x7f])/gu, "")
    .trim();
