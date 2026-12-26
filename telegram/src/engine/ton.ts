import { amount } from "../amount";
import type { Leg } from "./activity";
import { readTon } from "./addresses";
import { type Clock, minutes } from "./clock";
import { gramDecimals } from "./coins";
import type { Toncenter, TonTransaction } from "./toncenter";
import { deadlineMargin } from "./transfer";

/** Stays at the address for fees. A payment costs about 0.0005 GRAM, the first one about twice that. */
export const gramReserve = 20_000_000n;
export const gramKept = amount(gramReserve, gramDecimals);
/** How long a signed payment may wait for a block, in seconds. It goes in one or two, or not at all. */
export const tonLife = 90;
/**
 * How far past its end a payment must be before it can be called dead. NEAR is asked about one block by name. toncenter is
 * not: what it calls the newest block and its list of transactions may come from two copies, one behind the other.
 */
const tonMargin = minutes(2);
/** From then on nothing signed for this leg can surprise anybody. */
export const overAt = (leg: Leg): number => leg.deadline + (leg.ton ? tonMargin : deadlineMargin);
/** A comment an exchange asks for is a few letters. Every byte costs a fee. */
export const longestComment = 500;

export type TonFate =
  | { kind: "unknown" }
  /** In a block that is not final yet. */
  | { kind: "seen" }
  /** The payment left the wallet. `hash` names it on the other side. */
  | { kind: "left"; hash: string }
  /** It never ran and no longer can, or it ran and sent nothing. */
  | { kind: "dead" };

/**
 * Whether a signed payment ran, and whether it still can. The wallet's contract takes each number once, so one message
 * can pay once and never again. Dead takes three facts: the chain itself is past the deadline in the message, after that the
 * account's own transactions do not have this message in them, or have it with nothing sent, and its number is either free
 * or was seen to be used by another one.
 */
export async function tonFate(center: Toncenter, clock: Clock, me: string, leg: Leg): Promise<TonFate> {
  const { body, until, seqno } = leg.ton!, past = overAt(leg);
  const tip = clock.now() > past ? await center.tip() : 0, isPast = tip * 1000 > past;
  const all = await center.transactions(me, until - 300, until + 60), ran = all.find((one) => one.body === body);
  if (ran && !ran.isFinal) return { kind: "seen" };
  const to = readTon(leg.address)?.raw, payment = ran?.sent.find((one) => one.to === to && one.units === leg.out.units);
  if (payment) return { kind: "left", hash: payment.hash };
  if (!isPast) return { kind: "unknown" };
  // It is in the list and sent nothing.
  if (ran) return { kind: "dead" };
  const next = (await center.state(me)).seqno, isRival = (one: TonTransaction) => one.isFinal && one.seqno === seqno;
  if (next === seqno || all.some(isRival)) return { kind: "dead" };
  // Used, or an old copy of the chain answered. Perhaps the same words in another wallet used it later. When that does not show
  // either, the list is not whole, and it may have been this one.
  return { kind: (await center.transactions(me, until + 60, tip)).some(isRival) ? "dead" : "unknown" };
}
