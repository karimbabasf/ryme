import { type Amount, amount } from "../amount";
import type { Leg, Move, State } from "./activity";
import { readAddress } from "./addresses";
import { hours, minutes } from "./clock";
import type { Asset, CoinEntry } from "./coins";
import { needsMemo, type NetworkId } from "./networks";
import { type OneClick, Refused, type Stage, type SwapStatus } from "./one-click";
import { lossOf } from "./offer";
import { type Quote, QuoteError, type QuoteRequest } from "./quote";
import { no, refusal, SpendError } from "./spend";
import { larger, tenTo } from "./units";

/**
 * A one-time address from 1Click: the coin comes in on its own chain and lands in the wallet's balance. A refund lands
 * there too, because the sender is often an exchange that cannot be paid back.
 */

/** The band either side of the quoted amount. Same coin in and out, so it is room and not a price. */
const slippage = 100;
/** The same coin comes in and goes out, so losing more than this is a fee nobody asked for. */
export const mostDepositLoss = 0.01;
/** An address that closes sooner than this is not worth showing. */
const shortestLife = minutes(30);
/** How long a one-time address is offered for. */
export const addressLife = hours(24);
/**
 * How long after it was made the same one is shown again. Later somebody may have paid it already: it takes one deposit,
 * and a Bitcoin payment can go unseen for an hour.
 */
export const addressReuse = minutes(10);

export async function makeDeposit(coin: CoinEntry, asset: Asset, account: string, oneClick: OneClick, now: number): Promise<Move> {
  const ends = now + addressLife;
  const least = await leastDeposit(asset.decimals, async (units) => void (await oneClick.quote(depositRequest(asset, units, account, ends, true))));
  const quote = await oneClick.quote(depositRequest(asset, least, account, ends, false));
  checkDeposit(quote, asset.network, now);
  const money = { symbol: coin.symbol, amount: amount(quote.unitsIn, asset.decimals) };
  return {
    id: crypto.randomUUID(),
    account,
    kind: "deposit",
    date: now,
    out: money,
    into: money,
    network: asset.network,
    legs: [
      {
        address: quote.address!,
        ...(quote.memo === null ? {} : { memo: quote.memo }),
        out: money.amount,
        deadline: Math.min(ends, quote.deadline!),
        closes: quote.deadline!,
        state: "waiting",
        receipt: quote.receipt,
      },
    ],
  };
}

export const depositRequest = (asset: Asset, units: bigint, account: string, deadline: number, dry: boolean): QuoteRequest => ({
  dry,
  kind: "FLEX_INPUT",
  origin: asset.arrives ?? asset.id,
  destination: asset.credits ?? asset.id,
  units,
  slippage,
  from: "ORIGIN_CHAIN",
  recipient: account,
  to: "INTENTS",
  refundTo: account,
  refund: "INTENTS",
  needsMemo: needsMemo(asset.network),
  deadline,
});

/** The smallest amount 1Click takes, found with dry quotes: a single unit is refused with the floor in its words. */
export async function leastDeposit(decimals: number, ask: (units: bigint) => Promise<void>): Promise<bigint> {
  let units = 1n;
  for (let turn = 0; turn < 4; turn += 1) {
    try {
      await ask(units);
      return units;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const trouble = refusal(error, decimals);
      let next: bigint | null = null;
      if (trouble?.kind === "tooSmall" && trouble.least) next = aboveFloor(trouble.least.units, decimals);
      // Bitcoin will not price one satoshi at all. Ask once more with an amount that names a floor.
      else if (trouble?.kind === "noPrice" && units === 1n) next = dust(decimals);
      if (next === null || next <= units) throw trouble ? new SpendError(trouble) : error;
      units = next;
    }
  }
  throw no("noPrice");
}

/**
 * 1Click holds the low edge of the band to its floor, so a quote at the floor is refused. This lifts it by the band, then
 * rounds up to two digits, which is a minimum a person can read and type.
 */
export function aboveFloor(floor: bigint, decimals: number): bigint {
  const kept = BigInt(10_000 - slippage), lifted = (larger(floor, dust(decimals)) * 10_000n + kept - 1n) / kept;
  const step = tenTo(Math.max(0, String(lifted).length - 2));
  return ((lifted + step - 1n) / step) * step;
}

/** A millionth of the coin, and never so few units that rounding shows. */
const dust = (decimals: number): bigint => larger(1000n, tenTo(Math.max(0, decimals - 6)));

export function checkDeposit(quote: Quote, network: NetworkId, now: number): void {
  if (quote.address === null || readAddress(network, quote.address) !== quote.address || (quote.memo !== null) !== needsMemo(network)) {
    throw new QuoteError("strangeAddress");
  }
  if (quote.deadline === null || quote.deadline - now < shortestLife) throw new QuoteError("missing", "deadline");
  const said = lossOf([quote]);
  if (said === null) throw no("noPrice");
  // The same coin in the same units on both sides, so what it really gives up can be counted, whatever 1Click says it is worth.
  const loss = Math.max(said, 1 - Number(quote.unitsOut) / Number(quote.unitsIn));
  if (loss > mostDepositLoss) throw new SpendError({ kind: "tooMuchLoss", share: loss });
}

/** The address after one more answer from 1Click. */
export function learnDeposit(status: SwapStatus, leg: Leg, scale: number, now: number): Leg {
  const state = depositState(status.stage, leg, now), came = depositCame(status, scale) ?? leg.received;
  const landed = leg.landed ?? (state === "waiting" || state === "expired" ? undefined : (status.updated ?? now));
  const isConfirmed = status.stage === "processing" || leg.isConfirmed === true;
  return { ...leg, state, ...(isConfirmed ? { isConfirmed } : {}), ...(came ? { received: came } : {}), ...(landed === undefined ? {} : { landed }) };
}

export function depositState(stage: Stage | null, leg: Leg, now: number): State {
  switch (stage) {
    case "done":
    case "refunded":
      return "done";
    case "seen":
    case "processing":
      return "moving";
    case "short":
      return "short";
    case "failed":
      return "held";
    default:
      return leg.state !== "waiting" && leg.state !== "expired" ? leg.state : now > leg.deadline ? "expired" : "waiting";
  }
}

function depositCame({ stage, unitsOut, deposited, refunded }: SwapStatus, scale: number): Amount | null {
  const units = stage === "done" ? (unitsOut ?? deposited) : stage === "refunded" ? refunded : stage === "short" ? deposited : null;
  return units === null ? null : amount(units, scale);
}
