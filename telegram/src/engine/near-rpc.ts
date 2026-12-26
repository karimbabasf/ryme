import { base64 } from "@scure/base";
import type { Clock } from "./clock";
import { type Http, NoAnswer, post, retrying, Unreadable } from "./http";
import { at, isEmpty, type Json, type JsonObject, list, number, stableText, text, tryParse, units } from "./json";

/** NEAR answered, and the answer was an error. The name is nearcore's own. */
export class NearRefused extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`NEAR: ${reason}`);
    this.name = "NearRefused";
    this.reason = reason;
  }
}

export interface Block {
  readonly hash: string;
  readonly height: number;
  readonly time: number;
}

/**
 * Two that are run by different people: FastNEAR, and dRPC when the first is silent. Both free, without a key, and open to a page.
 * dRPC was picked live on 2026-12-19: 120 of 120 answers, 107 ms in the middle, and it knew FastNEAR's newest block at once.
 */
export const nodes = ["https://free.rpc.fastnear.com", "https://near.drpc.org"] as const;

/** Reads from NEAR, and the one way to send a transaction. A read that did not answer is never a zero, a false or an empty list. */
export class NearRpc {
  private readonly http: Http;
  private readonly clock: Clock;

  constructor(http: Http, clock: Clock) {
    this.http = http;
    this.clock = clock;
  }

  /** A contract's view method, at the newest final block or at the one named. */
  async view(contract: string, method: string, args: JsonObject = {}, block?: string): Promise<Json> {
    const result = await this.read("query", {
      request_type: "call_function",
      account_id: contract,
      method_name: method,
      args_base64: base64.encode(new TextEncoder().encode(stableText(args))),
      ...(block === undefined ? { finality: "final" } : { block_id: block }),
    });
    // A view that ran and failed answers inside the result, with HTTP 200.
    const error = at(result, "error");
    if (!isEmpty(error)) throw new NearRefused(text(error) ?? "view error");
    const bytes = list(at(result, "result"))?.map((byte) => number(byte));
    if (!bytes || bytes.some((byte) => byte === null || !Number.isInteger(byte) || byte < 0 || byte > 255)) throw new Unreadable();
    const value = tryParse(Uint8Array.from(bytes as number[]));
    if (value === undefined) throw new Unreadable();
    return value;
  }

  /** The balance, or null when the account does not exist yet, which is an answer and not a failure. */
  async account(id: string): Promise<bigint | null> {
    try {
      const balance = units(at(await this.read("query", { request_type: "view_account", finality: "final", account_id: id }), "amount"));
      if (balance === null) throw new Unreadable();
      return balance;
    } catch (error) {
      if (error instanceof NearRefused && error.reason === "UNKNOWN_ACCOUNT") return null;
      throw error;
    }
  }

  /** The last nonce this key used. Read at optimistic, so a transaction from a block ago is already counted. */
  async nonce(account: string, key: string): Promise<bigint> {
    const result = await this.read("query", { request_type: "view_access_key", finality: "optimistic", account_id: account, public_key: key });
    const error = at(result, "error");
    if (!isEmpty(error)) throw new NearRefused(text(error) ?? "no such key");
    const nonce = units(at(result, "nonce"));
    if (nonce === null) throw new Unreadable();
    return nonce;
  }

  async finalBlock(): Promise<Block> {
    const header = at(await this.read("block", { finality: "final" }), "header");
    const hash = text(at(header, "hash")), height = number(at(header, "height")), nanoseconds = units(at(header, "timestamp_nanosec"));
    if (hash === null || height === null || nanoseconds === null) throw new Unreadable();
    return { hash, height, time: Number(nanoseconds / 1_000_000n) };
  }

  /** Sends signed bytes, or asks about ones already sent: NEAR takes the same bytes twice as the same transaction. */
  send(signed: string): Promise<Json> {
    return this.ask(0, "send_tx", { signed_tx_base64: signed, wait_until: "FINAL" }, 30_000);
  }

  transaction(hash: string, account: string): Promise<Json> {
    return this.ask(0, "tx", { tx_hash: hash, sender_account_id: account, wait_until: "EXECUTED" }, 20_000);
  }

  private read(method: string, params: JsonObject): Promise<Json> {
    return retrying(this.clock, (attempt) => this.ask(attempt, method, params, 10_000));
  }

  private async ask(attempt: number, method: string, params: JsonObject, timeout: number): Promise<Json> {
    const answer = await post(this.http, nodes[attempt % nodes.length]!, { jsonrpc: "2.0", id: "1", method, params }, timeout);
    const body = tryParse(answer.body), error = at(body, "error");
    if (answer.status === 429 || number(at(error, "code")) === -429) throw new NoAnswer("NEAR");
    if (!isEmpty(error)) {
      // Every error of nearcore has a name. One without comes from what stands in front of it, and that is no answer from NEAR.
      const reason = text(at(error, "cause", "name")) ?? text(at(error, "name"));
      throw reason === null ? new NoAnswer("NEAR") : new NearRefused(reason);
    }
    const result = at(body, "result");
    if (answer.status !== 200 || result === undefined) throw new NoAnswer("NEAR");
    return result;
  }
}
