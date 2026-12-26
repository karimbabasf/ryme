import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58 } from "@scure/base";
import { fromIso, iso, minutes } from "./clock";
import { asked, type Fee, referral } from "./fee";
import { at, isEmpty, type Json, type JsonObject, list, num, number, same, stableText, text, units } from "./json";
import { larger, part } from "./units";

export type Place = "INTENTS" | "ORIGIN_CHAIN" | "DESTINATION_CHAIN";

/** What is asked of 1Click, field for field. */
export interface QuoteRequest {
  readonly dry: boolean;
  /** Exactly this much in, for every swap and send. This much or more for a deposit, whose size is the sender's choice. */
  readonly kind: "EXACT_INPUT" | "FLEX_INPUT";
  readonly origin: string;
  readonly destination: string;
  readonly units: bigint;
  /** In hundredths of a percent. */
  readonly slippage: number;
  readonly from: Place;
  readonly recipient: string;
  readonly to: Place;
  /** Where a failed swap gives the money back: always this wallet. */
  readonly refundTo: string;
  readonly refund: Place;
  readonly needsMemo: boolean;
  readonly deadline: number;
  /** Only a swap pays one. */
  readonly fee?: Fee | null;
  /** Ryme's, unless a test asks the way somebody else did. */
  readonly referral?: string | null;
}

export const requestBody = (request: QuoteRequest): JsonObject => ({
  dry: request.dry,
  swapType: request.kind,
  slippageTolerance: num(request.slippage),
  originAsset: request.origin,
  destinationAsset: request.destination,
  amount: String(request.units),
  depositType: request.from,
  refundTo: request.refundTo,
  refundType: request.refund,
  recipient: request.recipient,
  recipientType: request.to,
  depositMode: request.needsMemo ? "MEMO" : "SIMPLE",
  deadline: iso(request.deadline),
  ...(request.referral === null ? {} : { referral: request.referral ?? referral }),
  ...(request.fee ? { appFees: [{ recipient: request.fee.account, fee: num(asked(request.fee)) }] } : {}),
});

export type QuoteProblem =
  /** 1Click did not sign this, or it was changed after. */
  | "badSignature"
  /** The quote was priced for something other than what was asked. Names the field. */
  | "notWhatWasAsked"
  /** It pays a fee to somebody this app does not know, or Ryme more than the app says it takes. */
  | "strangeFee"
  /** Signed more than five minutes from this phone's time: an old quote played back, or a wrong clock. */
  | "notFresh"
  /** The deposit address is not one on that network, carries a memo nobody can send, or has had its money before. */
  | "strangeAddress"
  | "missing";

export class QuoteError extends Error {
  readonly problem: QuoteProblem;
  readonly field: string | null;
  constructor(problem: QuoteProblem, field: string | null = null) {
    super(field === null ? problem : `${problem}: ${field}`);
    this.name = "QuoteError";
    this.problem = problem;
    this.field = field;
  }
}

/** 1Click's signing key, as its own SDK ships it. */
export const signingKey = "ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";
/** The account 1Click's own fee goes to. */
const feeAccount = "5880ad2b362620fadf759cbceb1cd5737ce8c6ed7fb8e9942881e6731f9247dd";

/** A quote whose signature and echoed request were both checked. `readQuote` is the only way to have one. */
export interface Quote {
  readonly request: QuoteRequest;
  /** What Ryme takes of `unitsIn`, in hundredths of a percent, as 1Click said it back. */
  readonly share: number;
  readonly unitsIn: bigint;
  readonly unitsOut: bigint;
  readonly minimumOut: bigint;
  /** Null when 1Click has no price for that side. */
  readonly dollarsIn: number | null;
  readonly dollarsOut: number | null;
  /** Where the money goes. Only a live quote has one. */
  readonly address: string | null;
  readonly memo: string | null;
  readonly deadline: number | null;
  readonly seconds: number | null;
  /** 1Click's clock when it signed, which is the one to trust: a phone's clock can be set to anything. */
  readonly signedAt: number;
  /** The whole signed answer. 1Click asks for it if there is ever a dispute. */
  readonly receipt: string;
}

const positive = (value: number | null): number | null => (value !== null && value > 0 ? value : null);

export function readQuote(response: Json, request: QuoteRequest, now: number, key: string = signingKey): Quote {
  if (!isSigned(response, key)) throw new QuoteError("badSignature");
  const echo = at(response, "quoteRequest"), quote = at(response, "quote");
  if (echo === undefined || quote === undefined) throw new QuoteError("missing", "quote");
  const body = requestBody(request);
  for (const [field, sent] of Object.entries(body)) {
    if (field !== "appFees" && !same(at(echo, field), sent)) throw new QuoteError("notWhatWasAsked", field);
  }
  // Every other field the signature covers has to be empty, so nothing was added on the way there.
  for (const field of signedOptions) if (!Object.hasOwn(body, field) && !isEmpty(at(echo, field))) throw new QuoteError("notWhatWasAsked", field);
  const share = shareIn(echo, request.fee ?? null);

  const exactly = (field: string): bigint => {
    const value = units(at(quote, field));
    if (value === null) throw new QuoteError("missing", field);
    return value;
  };
  const unitsIn = exactly("amountIn"), unitsOut = exactly("amountOut"), minimumOut = exactly("minAmountOut");
  if (unitsIn !== request.units) throw new QuoteError("notWhatWasAsked", "amountIn");
  // The minimum has to be the one the slippage allows, give or take the last unit.
  const promised = part(unitsOut, BigInt(10_000 - request.slippage), 10_000n);
  if (minimumOut <= 0n || unitsOut < minimumOut || minimumOut < larger(promised - 1n, 0n)) throw new QuoteError("notWhatWasAsked", "minAmountOut");

  const signedAt = fromIso(text(at(response, "timestamp")));
  if (signedAt === null) throw new QuoteError("missing", "timestamp");
  if (Math.abs(signedAt - now) > minutes(5)) throw new QuoteError("notFresh");
  const address = text(at(quote, "depositAddress")) || null;
  if (!request.dry && address === null) throw new QuoteError("missing", "depositAddress");
  const seconds = number(at(quote, "timeEstimate"));
  return {
    request,
    share,
    unitsIn,
    unitsOut,
    minimumOut,
    dollarsIn: positive(number(at(quote, "amountInUsd"))),
    dollarsOut: positive(number(at(quote, "amountOutUsd"))),
    address,
    memo: text(at(quote, "depositMemo")) || null,
    deadline: fromIso(text(at(quote, "deadline"))),
    seconds: seconds === null ? null : Math.ceil(seconds),
    signedAt,
    receipt: stableText(response),
  };
}

/**
 * Ryme's part of the fees that were said back. They are outside the signature. 1Click keeps half of what is asked, and the app says what Ryme takes, so
 * the day it stops doing that no swap may go through for more.
 */
function shareIn(echo: Json, ours: Fee | null): number {
  let share = 0;
  for (const fee of list(at(echo, "appFees")) ?? []) {
    if (at(fee, "recipient") === feeAccount) continue;
    const part = units(at(fee, "fee"));
    if (!ours || at(fee, "recipient") !== ours.account || part === null) throw new QuoteError("strangeFee");
    share += Number(part);
  }
  if (share > (ours?.share ?? 0)) throw new QuoteError("strangeFee");
  return share;
}

// The signature

const signedOptions = ["quoteWaitingTimeMs", "referral", "virtualChainRecipient", "virtualChainRefundRecipient", "customRecipientMsg"];
const signedRequest = [
  "dry", "swapType", "slippageTolerance", "originAsset", "depositType", "destinationAsset", "amount", "refundTo", "refundType",
  "recipient", "recipientType", "deadline",
];
const signedAmounts = [
  "amountIn", "amountInFormatted", "amountInUsd", "minAmountIn", "amountOut", "amountOutFormatted", "amountOutUsd", "minAmountOut",
];
const signedExecution = ["depositAddress", "depositMemo", "deadline", "timeWhenInactive", "timeEstimate", "refundFee", "withdrawFee"];

/**
 * The text 1Click signs: the Base58 of a SHA-256 over these fields and no others. An optional field that is empty is left
 * out, as the signer leaves it out. The quote's fields win where a name is in both.
 */
export function signedText(response: Json): string {
  const fields: Record<string, Json> = {};
  const take = (from: string, names: string[], optional: boolean) => {
    for (const name of names) {
      const value = at(response, from, name);
      if (value === undefined || (optional && isEmpty(value))) {
        if (optional && from === "quote") delete fields[name];
      } else {
        fields[name] = value;
      }
    }
  };
  take("quoteRequest", signedRequest, false);
  take("quoteRequest", signedOptions, true);
  take("quote", signedAmounts, false);
  if (isEmpty(at(response, "quoteRequest", "dry"))) take("quote", signedExecution, true);
  const stamp = at(response, "timestamp");
  if (stamp !== undefined) fields.timestamp = stamp;
  return base58.encode(sha256(new TextEncoder().encode(stableText(fields))));
}

const decode = (written: string): Uint8Array => base58.decode(written.startsWith("ed25519:") ? written.slice(8) : written);

export function isSigned(response: Json, key: string): boolean {
  const signature = text(at(response, "signature"));
  if (signature === null) return false;
  try {
    return ed25519.verify(decode(signature), new TextEncoder().encode(signedText(response)), decode(key), { zip215: false });
  } catch {
    return false;
  }
}
