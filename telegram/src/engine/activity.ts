import { type Amount, amount } from "../amount";
import type { Wanted } from "../telegram/messages";
import type { NetworkId } from "./networks";
import { total } from "./units";

export type MoveKind =
  | "swap"
  | "send"
  /** A one-time address, from the moment it is shown. */
  | "deposit"
  /** Plain NEAR brought in from the wallet's own address. */
  | "nearDeposit";

export type State =
  /** A deposit address nothing has arrived at yet. */
  | "waiting"
  /** Less than the least arrived at a deposit address. What is missing can still follow before the deadline. */
  | "short"
  /** Signed, and nobody has said yet whether it ran. Never shown as failed. */
  | "checking"
  | "moving"
  | "done"
  /** Back where it came from. */
  | "returned"
  /** It left and has neither arrived in full nor come back. 1Click owes an answer. */
  | "held"
  /** Proven: the transfer never ran and no longer can. */
  | "neverLeft"
  /** A deposit address that closed with nothing sent to it. */
  | "expired";

const open: ReadonlySet<State> = new Set(["waiting", "short", "checking", "moving", "held"]);
export const isOpenState = (state: State): boolean => open.has(state);

export interface Money {
  symbol: string;
  amount: Amount;
  /** The asset's id, for something held that is not one of the app's coins: it can share a symbol with one that is. */
  asset?: string;
}

/** The balance row it belongs to. */
export const rowOf = (money: Money): string => money.asset ?? money.symbol;

/** The one message that was signed for TON, kept so the same bytes can go again. They are never signed twice. */
export interface TonProof {
  readonly boc: string;
  /** The hash of its signed body, which no relay can change. */
  readonly body: string;
  readonly seqno: number;
  /** After this, in seconds, no block takes it. */
  readonly until: number;
}

/** One asset's share of the move. A coin held as several assets moves in several legs under one approval. */
export interface Leg {
  readonly address: string;
  readonly memo?: string;
  readonly out: Amount;
  /** What it should bring, in the units of the asset that arrives. They can differ from the coin's. */
  readonly into?: Amount;
  /** The least 1Click signed for. */
  readonly atLeast?: Amount;
  /** Present once something was signed for NEAR Intents: what proves whether the transfer ran. */
  readonly nonce?: string;
  readonly ton?: TonProof;
  /** After this the signature, or the deposit address, is no good. */
  deadline: number;
  /** 1Click's own end date for the address, later than ours. */
  readonly closes?: number;
  state: State;
  /** 1Click is at work on what came to a deposit address, so its network is sure of it. */
  isConfirmed?: boolean;
  /** Held, and the last word of 1Click about it is FAILED. */
  isFailed?: boolean;
  /** What arrived, in the coin it arrived as. */
  received?: Amount;
  /** When money first came to a deposit address, which can be a day after the address was shown. */
  landed?: number;
  /** What came back of a returned leg. A refund can cost a fee. */
  refunded?: Amount;
  /** The transactions 1Click names: of the payment to its address, on NEAR, and on the chain it was paid out to. */
  cameAs?: readonly string[];
  settledAs?: readonly string[];
  paidOutAs?: readonly string[];
  /** 1Click's signed quote, for a dispute. */
  readonly receipt?: string;
}

/** The signed bytes of a NEAR transaction, kept so the same ones can go again. They are never signed twice. */
export interface NearProof {
  readonly hash: string;
  readonly bytes: string;
  readonly nonce: string;
  /** The last block that could still take it. */
  readonly lastBlock: number;
}

/** One thing that moved money, or that may have. Written down before anything is sent. */
export interface Move {
  readonly id: string;
  readonly account: string;
  readonly kind: MoveKind;
  readonly date: number;
  /** What left, or for a deposit the least to send. */
  readonly out: Money;
  /** What was expected to arrive, then what did. */
  into: Money;
  /** The least that may arrive. The signed quote holds 1Click to it. */
  readonly atLeast?: Amount;
  readonly network?: NetworkId;
  readonly recipient?: string;
  readonly comment?: string;
  readonly legs: Leg[];
  readonly transaction?: NearProof;
  /** True from the signature until somebody answered, or until a person has seen how it went. */
  isUntold?: boolean;
  /** Its owner was told once that it may have gone, before the next one of its coin. */
  isWarned?: boolean;
  /** The last news of it that its owner has had, or put away. */
  seen?: News;
  /** The card in a chat it was approved on. The chat may never have heard of the yes: the app can be ended right after the signature. */
  readonly card?: string;
  /** The older cards it took the place of. They stand for the same wish, so none of them pays after this. */
  readonly instead?: readonly string[];
  /** One more with every change on the device that made it. The book of moves goes by it: an older word never comes back over a newer one. */
  rev?: number;
  /** Made on another device of this wallet and brought here by the book. Only the device that made it ever writes it there. */
  elsewhere?: true;
  /** The `rev` of it that the book has, as far as this device knows. */
  inBook?: number;
}

/** The card an approval comes from, with the older ones it took the place of. All of them together pay once. */
export interface Wish {
  readonly card: string;
  readonly instead: readonly string[];
}

/** Whether a card, or one that stands for the same wish, has sent money that hasn't come back. */
export const isPaid = ({ card, instead }: Wish, moves: readonly Move[]): boolean =>
  moves.some((move) => {
    const isBack = ["returned", "neverLeft"].includes(stateOf(move)), isMine = move.card !== undefined && (move.card === card || instead.includes(move.card));
    return !isBack && (isMine || move.instead?.includes(card) === true);
  });

/** What there is to say about a move. It stays in sight until its owner has had the latest. */
export type News = "underWay" | "short" | "held" | "over";

/** Null for a deposit address nobody has paid. */
export function newsIn(state: State): News | null {
  switch (state) {
    case "waiting":
    case "expired":
      return null;
    case "checking":
    case "moving":
      return "underWay";
    case "short":
    case "held":
      return state;
    default:
      return "over";
  }
}

const order: State[] = ["held", "short", "checking", "moving", "waiting", "returned", "neverLeft", "expired", "done"];

/** The least finished leg speaks for all of them. */
export const stateOf = (move: Move): State => order.find((state) => move.legs.some((leg) => leg.state === state)) ?? "checking";

/** A closed deposit address is watched until 1Click's own end date, because an exchange can pay out late. */
export const isLegOpen = (leg: Leg, now: number): boolean =>
  isOpenState(leg.state) || (leg.state === "expired" && now < (leg.closes ?? leg.deadline));

/** Whether there is still something to find out. */
export const isOpen = (move: Move, now: number): boolean => move.legs.some((leg) => isLegOpen(leg, now));

/** What a deposit still lacks: all of it, or the rest when too little came. */
export const missing = ({ state, received, out }: Leg): Amount =>
  state === "short" && received && received.scale === out.scale && received.units < out.units
    ? amount(out.units - received.units, out.scale)
    : out;

/** Puts what really arrived in place of what was expected, once every leg is over. */
export function settle(move: Move): void {
  const landed = move.legs.filter((leg) => leg.state === "done");
  if (landed.length === 0 || move.legs.some((leg) => isOpenState(leg.state)) || landed.some((leg) => !leg.received)) return;
  const sum = total(landed.map((leg) => leg.received!), move.into.amount.scale);
  if (sum) move.into = { ...move.into, amount: sum };
}

/** What the bot looks at to say that this money is there, or how a swap ended. Null for plain NEAR brought in, which only its owner set off in here. */
export function wantedFor({ kind, legs }: Move): Wanted | null {
  if (kind === "nearDeposit") return null;
  const own = legs.find((leg) => leg.ton && !leg.receipt);
  return own ? { kind: "gramOut", body: own.ton!.body } : { kind, places: legs.map(({ address, memo }) => ({ address, ...(memo === undefined ? {} : { memo }) })) };
}
