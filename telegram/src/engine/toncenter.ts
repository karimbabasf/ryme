import { readTon } from "./addresses";
import type { Clock } from "./clock";
import { get, type Http, type HttpAnswer, NoAnswer, post, retrying, Unreadable } from "./http";
import { at, flag, type Json, type JsonObject, list, number, text, tryParse, units } from "./json";

/** What sits at an address. An address nobody used has 0 and no contract. */
export interface TonState {
  readonly balance: bigint;
  /** Whether its contract is on the chain. The wallet's own gets there with its first payment. */
  readonly isActive: boolean;
  readonly seqno: number;
}

export interface TonPayment {
  readonly hash: string;
  readonly to: string;
  readonly units: bigint;
}

/** A transaction on the wallet's own account. */
export interface TonTransaction {
  /** The hash of the signed body that started it, or null when it did not start with one. */
  readonly body: string | null;
  readonly isFinal: boolean;
  /** The number that body was signed with. Null when the service does not say. */
  readonly seqno: number | null;
  readonly sent: readonly TonPayment[];
}

const base = "https://toncenter.com/api/v3/";
/** Without a key it answers one request a second, counted from its last answer. Measured: 1000 works, 700 does not. */
const gap = 1100;
const pageSize = 100;

/** Reads from TON, and the one way to send. No key, so every request waits for its turn. */
export class Toncenter {
  private readonly http: Http;
  private readonly clock: Clock;
  private line: Promise<unknown> = Promise.resolve();
  private freeAt = 0;
  private refusals = 0;

  constructor(http: Http, clock: Clock) {
    this.http = http;
    this.clock = clock;
  }

  /** One address. Says 0 for one that was never used, where the other calls say nothing at all. */
  async state(address: string): Promise<TonState> {
    return stateFrom(await this.read(`walletInformation?address=${address}`));
  }

  /** The wallet and the place a payment goes to, in one request. */
  async pair(me: string, to: string): Promise<{ me: TonState; isActive: boolean }> {
    const rows = list(at(await this.read(`walletStates?address=${me}&address=${to}`), "wallets"));
    const find = (address: string) => rows?.find((row) => text(at(row, "address"))?.toLowerCase() === readTon(address)?.raw);
    // An address that was never used is left out. For the wallet itself that is no reason to say it has nothing.
    const mine = find(me);
    if (!rows || !mine) throw new Unreadable();
    return { me: stateFrom(mine), isActive: at(find(to), "status") === "active" };
  }

  /** The time of the newest block it knows, in seconds. */
  async tip(): Promise<number> {
    const time = number(at(await this.read("masterchainInfo"), "last", "gen_utime"));
    if (time === null) throw new Unreadable();
    return time;
  }

  /** What a message will cost, worked out on the real state of the account. */
  async fee(address: string, draft: { body: string; code: string | null; data: string | null }): Promise<bigint> {
    const asked: JsonObject = {
      address,
      body: draft.body,
      ...(draft.code === null || draft.data === null ? {} : { init_code: draft.code, init_data: draft.data }),
      ignore_chksig: true,
    };
    const fees = at(await this.read("estimateFee", asked), "source_fees");
    const each = ["in_fwd_fee", "storage_fee", "gas_fee", "fwd_fee"].map((name) => units(at(fees, name)));
    if (each.includes(null)) throw new Unreadable();
    return each.reduce<bigint>((sum, next) => sum + next!, 0n);
  }

  /** Hands over signed bytes. The same bytes again are the same payment. An error does not mean it did not go. */
  async send(boc: string): Promise<void> {
    await this.ask("message", { boc });
  }

  /** The account's own transactions between two moments, in seconds, oldest first. */
  async transactions(address: string, from: number, until: number): Promise<TonTransaction[]> {
    const found: TonTransaction[] = [];
    for (let page = 0; page < 10; page += 1) {
      const rows = list(at(await this.read(`transactions?account=${address}&start_utime=${from}&end_utime=${until}&limit=${pageSize}&offset=${page * pageSize}&sort=asc`), "transactions"));
      if (!rows) throw new Unreadable();
      found.push(...rows.map(transactionFrom));
      if (rows.length < pageSize) return found;
    }
    throw new Unreadable();
  }

  /** What became of a payment on the other side, or null while nobody there has seen it. */
  async arrival(hash: string): Promise<{ returned: bigint | null } | null> {
    const row = list(at(await this.read(`transactionsByMessage?msg_hash=${encodeURIComponent(hash)}&direction=in`), "transactions"))?.[0];
    if (row === undefined || !isFinal(row)) return null;
    const back = list(at(row, "out_msgs"))?.find((message) => flag(at(message, "bounced")) === true);
    return { returned: back === undefined ? null : units(at(back, "value")) };
  }

  private read(route: string, body: Json = null): Promise<Json> {
    return retrying(this.clock, () => this.ask(route, body));
  }

  private async ask(route: string, body: Json = null): Promise<Json> {
    const answer = await this.inTurn(() => (body === null ? get(this.http, base + route) : post(this.http, base + route, body, 20_000)));
    const read = tryParse(answer.body);
    if (answer.status >= 200 && answer.status < 300) {
      if (read === undefined) throw new Unreadable();
      return read;
    }
    if ([429, 502, 503, 504].includes(answer.status)) throw new NoAnswer("TON");
    throw new Unreadable();
  }

  private async inTurn(ask: () => Promise<HttpAnswer>): Promise<HttpAnswer> {
    const before = this.line;
    let leave = () => {};
    this.line = new Promise<void>((resolve) => (leave = resolve));
    await before;
    try {
      const wait = this.freeAt - this.clock.steady();
      if (wait > 0) await this.clock.pause(wait);
      const answer = await ask();
      this.refusals = answer.status === 429 ? Math.min(this.refusals + 1, 4) : 0;
      return answer;
    } finally {
      this.freeAt = this.clock.steady() + gap * 2 ** this.refusals;
      leave();
    }
  }
}

function stateFrom(row: Json): TonState {
  const balance = units(at(row, "balance")), status = text(at(row, "status"));
  if (balance === null || status === null) throw new Unreadable();
  if (status !== "active") return { balance, isActive: false, seqno: 0 };
  const seqno = number(at(row, "seqno"));
  if (seqno === null || !Number.isSafeInteger(seqno) || seqno < 0) throw new Unreadable();
  return { balance, isActive: true, seqno };
}

const isFinal = (row: Json): boolean => text(at(row, "finality")) === "finalized" && flag(at(row, "emulated")) !== true;

function transactionFrom(row: Json): TonTransaction {
  const started = at(row, "in_msg"), seqno = units(at(started, "message_content", "decoded", "msg_seqno"));
  return {
    body: isExternal(started) ? text(at(started, "message_content", "hash")) : null,
    isFinal: isFinal(row),
    seqno: seqno === null ? null : Number(seqno),
    sent: (list(at(row, "out_msgs")) ?? []).flatMap((message) => {
      const hash = text(at(message, "hash")), to = text(at(message, "destination")), value = units(at(message, "value"));
      return hash === null || to === null || value === null ? [] : [{ hash, to: to.toLowerCase(), units: value }];
    }),
  };
}

const isExternal = (message: Json | undefined): boolean => message !== undefined && message !== null && text(at(message, "source")) === null;
