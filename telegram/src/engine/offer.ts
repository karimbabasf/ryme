import { type Amount, amount, compare, floorTo, subtract, toNumber } from "../amount";
import { type Leg, type Money, type Move, rowOf, type Wish } from "./activity";
import type { Row } from "./balances";
import { type Clock, type Moment, moment, seconds, since } from "./clock";
import { type CoinEntry, decimalsOf } from "./coins";
import { type Quote, QuoteError } from "./quote";
import { no, type Spend, SpendError } from "./spend";
import type { SignedTransfer, Transfer } from "./transfer";
import type { TonProof } from "./activity";
import { total } from "./units";

export interface OfferLeg {
  readonly quote: Quote;
  readonly out: Amount;
  readonly into: Amount;
  readonly atLeast: Amount;
}

/** GRAM to somebody, from the wallet's own address, with nobody in between. */
export interface Payment {
  readonly to: string;
  readonly units: bigint;
  readonly comment: string;
  /** On top of the amount. */
  readonly fee: Amount;
}

/** What a spend costs and brings. A live one can be confirmed and a dry one only shown. */
export interface Offer {
  readonly id: string;
  readonly spend: Spend;
  readonly account: string;
  /** Empty for a payment. */
  readonly legs: readonly OfferLeg[];
  readonly payment: Payment | null;
  readonly pays: Money;
  readonly gets: Money;
  /** The minimum that 1Click signed for. Below it the money comes back instead. */
  readonly atLeast: Amount;
  /** The fraction of its value this gives up, fees and price together. */
  readonly loss: number;
  readonly isLive: boolean;
  /** The contract's salt, read with a live offer that NEAR Intents carries out. */
  readonly salt: Uint8Array | null;
  readonly made: Moment;
}

/** Give up more than this and it is refused: fees hidden on the way show up here, inside what 1Click signed. */
export const mostLoss = 0.03;
/** How long a live offer may wait for a Face ID. */
const freshFor = seconds(120);
export const isFresh = (offer: Offer, clock: Clock): boolean => since(offer.made, clock) <= freshFor;

/**
 * The share of its value the whole spend gives up, by the dollar figures 1Click signed. When it has no price, the same
 * asset going out and coming in can still be compared. Otherwise null: a loss nobody can work out.
 */
export function lossOf(quotes: readonly Quote[]): number | null {
  const sum = (side: (quote: Quote) => number | null) => quotes.reduce<number | null>((all, quote) => (all === null || side(quote) === null ? null : all + side(quote)!), 0);
  const paid = sum((quote) => quote.dollarsIn), came = sum((quote) => quote.dollarsOut);
  if (quotes.length > 0 && paid !== null && came !== null) return 1 - came / paid;
  const only = quotes.length === 1 ? quotes[0]! : null;
  return only && only.request.origin === only.request.destination ? 1 - Number(only.unitsOut) / Number(only.unitsIn) : null;
}

/** What one coin of each side is worth by somebody else than 1Click. Two ones where both sides are the same coin. */
export interface Beside {
  readonly from: number;
  readonly into: number;
}

/**
 * The same share by that other price. 1Click signs its dollar figures and leaves the fees of others out of what it signs
 * (`appFees`), so a quote can take more than it says.
 */
const lossBeside = (pays: Amount, gets: Amount, { from, into }: Beside): number => 1 - (toNumber(gets) * into) / (toNumber(pays) * from);

/** Adds the legs up and refuses what nobody should sign. `beside` is null where there is no second price, and then 1Click's has to do. */
export function makeOffer(
  spend: Spend, account: string, source: Row, target: CoinEntry, legs: readonly OfferLeg[], live: { isLive: boolean; salt: Uint8Array | null }, clock: Clock, beside: Beside | null,
): Offer {
  const scale = decimalsOf(target), said = lossOf(legs.map((leg) => leg.quote));
  const pays = source.amount && total(legs.map((leg) => leg.out), source.amount.scale);
  const gets = total(legs.map((leg) => leg.into), scale), atLeast = total(legs.map((leg) => leg.atLeast), scale);
  if (legs.length === 0 || !pays || !gets || !atLeast || said === null) throw no("noPrice");
  const loss = Math.max(said, beside ? lossBeside(pays, gets, beside) : said);
  if (loss > mostLoss) throw new SpendError({ kind: "tooMuchLoss", share: loss });
  return {
    id: crypto.randomUUID(),
    spend,
    account,
    legs,
    payment: null,
    pays: { symbol: source.symbol, amount: pays, ...(source.coin ? {} : { asset: source.id }) },
    gets: { symbol: target.symbol, amount: gets },
    atLeast,
    loss,
    ...live,
    made: moment(clock),
  };
}

/** What the spend gives up in dollars, fees and price together. Null when 1Click has no price for a side. */
export function costOf(offer: Offer): number | null {
  let sum = 0;
  for (const { quote } of offer.legs) {
    if (quote.dollarsIn === null || quote.dollarsOut === null) return null;
    sum += quote.dollarsIn - quote.dollarsOut;
  }
  return Math.max(0, sum);
}

/** Ryme's own part of the cost, in dollars, and the same as a part of what goes out: 0.0025 is 0.25%. Null when 1Click has no price for a side. */
export function shareOf({ legs }: Offer): { share: number; rate: number } | null {
  let share = 0, paid = 0;
  for (const { quote } of legs) {
    if (quote.dollarsIn === null) return null;
    share += (quote.dollarsIn * quote.share) / 10_000;
    paid += quote.dollarsIn;
  }
  return paid > 0 ? { share, rate: share / paid } : null;
}

/** What a send loses on the way, in the coin itself. */
export function feeOf(offer: Offer): Amount {
  if (offer.payment) return offer.payment.fee;
  const arrives = floorTo(offer.gets.amount, offer.pays.amount.scale);
  return compare(arrives, offer.pays.amount) > 0 ? amount(0n, arrives.scale) : subtract(offer.pays.amount, arrives);
}

/** The one transfer a leg signs: the asset and amount that were quoted, to the address 1Click signed. */
export function transferOf({ quote }: OfferLeg, signer: string): Transfer {
  if (quote.address === null) throw new QuoteError("missing", "depositAddress");
  return { signer, receiver: quote.address, asset: quote.request.origin, units: quote.unitsIn };
}

const common = (offer: Offer, date: number, wish: Wish | null): Omit<Move, "legs"> => {
  const { goal } = offer.spend;
  return {
    id: offer.id,
    account: offer.account,
    kind: goal.kind,
    date,
    out: offer.pays,
    into: offer.gets,
    atLeast: offer.atLeast,
    // The address that was quoted and checked, not the letters that were typed.
    ...(goal.kind === "send" ? { network: goal.network, recipient: offer.payment?.to ?? offer.legs[0]!.quote.request.recipient } : {}),
    isUntold: true,
    ...(wish ? { card: wish.card, ...(wish.instead.length > 0 ? { instead: wish.instead } : {}) } : {}),
  };
};

const legOf = ({ quote, out, into, atLeast }: OfferLeg) => ({
  ...(quote.memo === null ? {} : { memo: quote.memo }),
  out,
  into,
  atLeast,
  ...(quote.deadline === null ? {} : { closes: quote.deadline }),
  state: "checking" as const,
  receipt: quote.receipt,
});

export const signedMove = (offer: Offer, signed: readonly SignedTransfer[], wish: Wish | null): Move => ({
  ...common(offer, offer.legs[0]!.quote.signedAt, wish),
  legs: offer.legs.map(
    (leg, index): Leg => ({ address: signed[index]!.receiver, ...legOf(leg), nonce: signed[index]!.nonce.text, deadline: signed[index]!.deadline }),
  ),
});

export const tonMove = (offer: Offer, to: string, ton: TonProof, date: number, wish: Wish | null): Move => {
  const { payment } = offer, proof = { address: to, ton, deadline: ton.until * 1000 };
  return {
    ...common(offer, date, wish),
    ...(payment?.comment ? { comment: payment.comment } : {}),
    legs: [payment ? { ...proof, out: offer.pays.amount, into: offer.pays.amount, state: "checking" } : { ...proof, ...legOf(offer.legs[0]!) }],
  };
};

/** Whether this move took something out of that row, or may have. */
export const leaves = (move: Move, row: string): boolean => (move.kind === "swap" || move.kind === "send") && rowOf(move.out) === row;
