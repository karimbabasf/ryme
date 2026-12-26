import { type Leg, type Move, stateOf } from "./activity";
import { at, number, tryParse } from "./json";
import type { NetworkId } from "./networks";
import type { SwapStatus } from "./one-click";

/** One transaction a move left behind: the payment into the wallet, the settlement on NEAR, or the payment out on another chain. */
export interface Mark {
  readonly step: "came" | "settled" | "paidOut";
  readonly network: NetworkId;
  readonly hash: string;
}

/** Everything that proves a move or helps to find it, and what it was worth when it was approved. */
export interface Trail {
  readonly marks: readonly Mark[];
  /** The one-time addresses 1Click knows it by. Its support asks for these. */
  readonly references: readonly string[];
  readonly network: NetworkId | null;
  /** In dollars, by the quote that was signed. Null for money that came in, or that did not go through. */
  readonly worth: number | null;
  /** What fees and price took together. */
  readonly cost: number | null;
}

/** A hash is somebody else's word. One that could not be a hash is not kept. */
export const isHash = (text: string): boolean => /^[0-9A-Za-z_\-+/=]{8,128}$/.test(text);

/** The hashes 1Click names, kept with the leg. What it named before stays when it names none. */
export const keepHashes = (leg: Leg, { origins, settlements, payouts }: SwapStatus): Leg => ({
  ...leg,
  ...(origins.length > 0 && { cameAs: origins }),
  ...(settlements.length > 0 && { settledAs: settlements }),
  ...(payouts.length > 0 && { paidOutAs: payouts }),
});

/** GRAM sent from the wallet's own address. 1Click has no part in it. */
export const isOwnPayment = (leg: Leg): boolean => leg.ton !== undefined && leg.receipt === undefined;

/** It goes into a mail to support and to the points server, and a move from another device can say anything here. */
export const isReference = ({ address, memo }: Leg): boolean => /^[A-Za-z0-9:_\-.=+]{8,200}$/.test(address) && (memo === undefined || /^[\x21-\x7e]{1,64}$/.test(memo));

export function trailOf(move: Move): Trail {
  const { kind, legs, network = null } = move, marks: Mark[] = [];
  const add = (step: Mark["step"], on: NetworkId | null, hashes: readonly string[] = []) => {
    for (const hash of hashes) if (on && isHash(hash) && !marks.some((mark) => mark.hash === hash)) marks.push({ step, network: on, hash });
  };
  if (move.transaction) add("settled", "near", [move.transaction.hash]);
  for (const leg of legs) {
    if (kind === "deposit") add("came", network, leg.cameAs);
    add("settled", "near", leg.settledAs);
    if (kind === "send" && network !== "near") add("paidOut", network, leg.paidOutAs);
  }
  const references = move.transaction ? [] : legs.filter((leg) => !isOwnPayment(leg) && isReference(leg)).map(({ address, memo }) => (memo === undefined ? address : `${address} (memo ${memo})`));
  const isPriced = (kind === "swap" || kind === "send") && stateOf(move) === "done";
  const sum = (field: string): number | null => {
    const values = legs.map((leg) => (leg.receipt === undefined ? null : number(at(tryParse(leg.receipt), "quote", field))));
    return isPriced && values.every((value) => value !== null) ? values.reduce((all, value) => all + value, 0) : null;
  };
  const worth = sum("amountInUsd"), got = sum("amountOutUsd");
  return { marks, references, network, worth, cost: worth !== null && got !== null && worth > got ? worth - got : null };
}
