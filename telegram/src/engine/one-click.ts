import type { Clock } from "./clock";
import { get, type Http, type HttpAnswer, NoAnswer, post, retrying, Unreadable } from "./http";
import { at, type Json, type JsonObject, list, number, text, tryParse, units } from "./json";
import { isSigned, type Quote, type QuoteRequest, readQuote, requestBody, signingKey } from "./quote";
import { isHash } from "./trail";

/** An asset as 1Click lists it. */
export interface Token {
  readonly id: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly blockchain: string;
  readonly contract: string | null;
  /** In dollars. Null when 1Click has no price, which is never zero. */
  readonly price: number | null;
}

const stages = {
  PENDING_DEPOSIT: "waiting",
  KNOWN_DEPOSIT_TX: "seen",
  INCOMPLETE_DEPOSIT: "short",
  PROCESSING: "processing",
  SUCCESS: "done",
  REFUNDED: "refunded",
  FAILED: "failed",
} as const;
export type Stage = (typeof stages)[keyof typeof stages];

/** What 1Click last said about a quote's address. */
export interface SwapStatus {
  /** Null for a word this app does not know, which decides nothing. */
  readonly stage: Stage | null;
  readonly unitsOut: bigint | null;
  readonly deposited: bigint | null;
  readonly refunded: bigint | null;
  /** The payment on the receiver's chain, by its hash there. `explorerUrl` beside it is always empty. */
  readonly payout: string | null;
  /** Every transaction it names, in its words: the payment to its address, those on NEAR, and those on the receiver's chain. */
  readonly origins: readonly string[];
  readonly settlements: readonly string[];
  readonly payouts: readonly string[];
  readonly updated: number | null;
}

/** 1Click answered no. The words are theirs: data to show, never to act on. */
export class Refused extends Error {
  readonly status: number;
  readonly words: string;
  constructor(status: number, words: string) {
    super(`Refused ${status}`);
    this.name = "Refused";
    this.status = status;
    this.words = words;
  }
}

export interface OneClickParts {
  readonly http: Http;
  readonly clock: Clock;
  readonly key?: string;
}

/** The 1Click API: prices, quotes, signed transfers and what became of them. No key and nothing about the person. Every quote says it comes from Ryme. */
export class OneClick {
  private static readonly base = "https://1click.chaindefuser.com/v0/";
  private readonly parts: OneClickParts;

  constructor(parts: OneClickParts) {
    this.parts = parts;
  }

  async tokens(): Promise<Token[]> {
    const rows = list(await this.read("tokens"));
    if (!rows) throw new Unreadable();
    return rows.flatMap((row) => {
      const id = text(at(row, "assetId")), symbol = text(at(row, "symbol")), blockchain = text(at(row, "blockchain")), decimals = units(at(row, "decimals"));
      if (id === null || symbol === null || blockchain === null || decimals === null || decimals > 36n) return [];
      const price = number(at(row, "price"));
      return [{ id, symbol, decimals: Number(decimals), blockchain, contract: text(at(row, "contractAddress")), price: price !== null && price > 0 ? price : null }];
    });
  }

  async quote(request: QuoteRequest): Promise<Quote> {
    const answer = understood(await post(this.parts.http, `${OneClick.base}quote`, requestBody(request), 25_000));
    return readQuote(answer, request, this.parts.clock.now(), this.parts.key ?? signingKey);
  }

  /** Whether a kept quote is one that 1Click signed, for this address. The word of a record alone could make anybody's address one of the wallet's own. */
  hasSigned(receipt: string, address: string): boolean {
    const said = tryParse(receipt);
    return said !== undefined && isSigned(said, this.parts.key ?? signingKey) && text(at(said, "quote", "depositAddress")) === address;
  }

  /**
   * Hands over a signed transfer. After this is called nothing may be said to have failed without proof: an error here
   * does not mean the transfer did not run.
   */
  async submit(signedData: JsonObject): Promise<void> {
    const answer = understood(await post(this.parts.http, `${OneClick.base}submit-intent`, { type: "swap_transfer", signedData }, 30_000));
    if (!text(at(answer, "intentHash"))) throw new Unreadable();
  }

  async status(address: string, memo: string | null): Promise<SwapStatus> {
    const asked = new URLSearchParams({ depositAddress: address, ...(memo === null ? {} : { depositMemo: memo }) });
    let answer: Json;
    try {
      answer = await this.read(`status?${asked}`);
    } catch (error) {
      if (!(error instanceof Refused) || error.status !== 404) throw error;
      return { stage: "waiting", unitsOut: null, deposited: null, refunded: null, payout: null, origins: [], settlements: [], payouts: [], updated: null };
    }
    return readStatus(answer);
  }

  private read(route: string): Promise<Json> {
    return retrying(this.parts.clock, async () => understood(await get(this.parts.http, OneClick.base + route)));
  }
}

function understood(answer: HttpAnswer): Json {
  const body = tryParse(answer.body);
  if (answer.status >= 200 && answer.status < 300) {
    if (body === undefined) throw new Unreadable();
    return body;
  }
  if ([429, 502, 503, 504].includes(answer.status)) throw new NoAnswer("NEAR Intents");
  throw new Refused(answer.status, (text(at(body, "message")) ?? text(at(body, "error")) ?? `HTTP ${answer.status}`).slice(0, 200));
}

/** One answer of `status`, in this app's words. */
export function readStatus(answer: Json): SwapStatus {
  const word = text(at(answer, "status")), details = at(answer, "swapDetails");
  if (word === null) throw new Unreadable();
  // Plain strings on NEAR, objects with the hash in them on the other chains.
  const hashes = (field: string) => (list(at(details, field)) ?? []).map((one) => text(one) ?? text(at(one, "hash")) ?? "").filter(isHash).slice(0, 10);
  const updated = Date.parse(text(at(answer, "updatedAt")) ?? "");
  return {
    stage: Object.hasOwn(stages, word) ? stages[word as keyof typeof stages] : null,
    unitsOut: units(at(details, "amountOut")),
    deposited: units(at(details, "depositedAmount")),
    refunded: units(at(details, "refundedAmount")),
    payout: text(at(list(at(details, "destinationChainTxHashes"))?.[0], "hash")) || null,
    origins: hashes("originChainTxHashes"),
    settlements: hashes("nearTxHashes"),
    payouts: hashes("destinationChainTxHashes"),
    updated: Number.isNaN(updated) ? null : updated,
  };
}
