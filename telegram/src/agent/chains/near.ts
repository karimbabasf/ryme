import { base64 } from "@scure/base";
import { type Json, num as number, parse, stableText, text, tryParse } from "../../engine/json";
import type { Web } from "../web";
import type { Chain } from "./chain";
import { foreignLine, foreignMethod, foreignSymbol } from "./foreign";
import { dig, isNone, rows, type Said, textAt, timeAt, unitsAt, wholeAt } from "./json";
import { knownTokens } from "./known";
import { type ChainPlace, ChainRead, type ChainReader, firstOf, type Holding, noAnswer, notFound, orNull, type Tokens, unique } from "./read";
import { contract as intents } from "./ref";

const nodes = ["https://free.rpc.fastnear.com", "https://archival-rpc.mainnet.fastnear.com"];
/** Less than this is a stamp a contract asks for, not money: one yocto, a storage fee, gas handed back. */
const stamp = 2_000_000_000_000_000_000_000n;
const names: ReadonlyMap<string, string> = new Map([[intents, "NEAR Intents"], ["wrap.near", "wNEAR"], ["v2.ref-finance.near", "Rhea"], ["aggregator.ref-finance.near", "Rhea"]]);
const hour = 3_600_000;

/** NEAR, and NEAR Intents inside it. Contracts there announce every move in their logs, so a swap reads the same whoever made it. */
export class NearReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  private rpc(url: string, method: string, params: Json, keep = 60_000): Promise<Json> {
    return this.web.post(url, { jsonrpc: "2.0", id: "1", method, params }, { keep });
  }

  async transaction(hash: string): Promise<ChainRead> {
    const answer = await firstOf(nodes.map((url) => async () => {
      // Any account does for the sender: it only helps the node to find the shard.
      const said = await this.rpc(url, "EXPERIMENTAL_tx_status", { tx_hash: hash, sender_account_id: "near", wait_until: "NONE" });
      if (textAt(said, "error.cause.name") === "UNKNOWN_TRANSACTION") notFound();
      const result = dig(said, "result");
      return result === undefined || dig(result, "transaction") === undefined ? noAnswer() : result;
    }), this.web.clock);
    const signer = textAt(answer, "transaction.signer_id") ?? noAnswer(), receiver = textAt(answer, "transaction.receiver_id") ?? noAnswer(), read = new ChainRead({ sender: signer });
    read.method = rows(answer, "transaction.actions").map((action) => foreignMethod(textAt(action, "FunctionCall.method_name"))).find((name) => name !== null) ?? null;
    read.contract = read.method === null ? null : receiver;
    const first = dig(answer, "transaction_outcome"), outcomes = [...(first === undefined ? [] : [first]), ...rows(answer, "receipts_outcome")], block = textAt(first, "block_hash");
    read.fee = outcomes.reduce((all, one) => all + (unitsAt(one, "outcome.tokens_burnt") ?? 0n), 0n);
    if (block !== null) read.date = await orNull(this.timeOf(block));
    const status = dig(answer, "status"), failure = dig(status, "Failure");
    if (!isNone(failure)) read.status = { kind: "failed", reason: reason(failure) };
    else if (dig(status, "SuccessValue") === undefined && dig(status, "SuccessReceiptId") === undefined) read.status = { kind: "pending" };
    // A part of it can fail while the whole counts as done, and then its logs never happened.
    const hasFailed = (one: Json) => dig(one, "outcome.status.Failure") !== undefined, failed = new Set(outcomes.filter(hasFailed).map((one) => textAt(one, "id")));
    for (const outcome of outcomes) {
      const contract = textAt(outcome, "outcome.executor_id");
      if (contract !== null && !hasFailed(outcome)) for (const log of rows(outcome, "outcome.logs")) readLog(text(log) ?? "", contract, read);
    }
    for (const receipt of rows(answer, "receipts")) {
      const from = textAt(receipt, "predecessor_id"), to = textAt(receipt, "receiver_id");
      if (from === null || to === null || from === "system" || failed.has(textAt(receipt, "receipt_id") ?? "")) continue;
      for (const action of rows(receipt, "receipt.Action.actions")) {
        const units = unitsAt(action, "Transfer.deposit") ?? unitsAt(action, "FunctionCall.deposit") ?? 0n;
        if (units > stamp) read.move("", units, from, to);
      }
    }
    if (read.status.kind === "failed" && read.changes.every((one) => one.asset === "")) read.changes = [];
    if (read.contract === intents || read.changes.some((one) => /^nep(?:141|245):/.test(one.asset))) {
      read.contract = intents;
      // Somebody who runs swaps for others signs the transaction. It is about the people whose coins moved.
      if (!read.changes.some((one) => one.owner === signer)) read.sender = null;
    }
    read.names = names;
    return read;
  }

  private async timeOf(block: string): Promise<number | null> {
    const header = await firstOf(nodes.map((url) => async () => dig(await this.rpc(url, "block", { block_id: block }, hour), "result.header") ?? noAnswer()), this.web.clock);
    return timeAt(header, "timestamp_nanosec", 1_000_000_000);
  }

  async tokens(contracts: readonly string[]): Promise<Tokens> {
    const found = new Map(), inside = contracts.filter((one) => one.includes(":"));
    if (inside.length > 0) {
      for (const row of rows((await orNull(this.web.get("https://1click.chaindefuser.com/v0/tokens", { keep: 600_000 }))) ?? undefined)) {
        const id = textAt(row, "assetId");
        if (id !== null && inside.includes(id)) found.set(id, { symbol: foreignSymbol(textAt(row, "symbol")?.replace("(DEPRECATED)", "")), decimals: wholeAt(row, "decimals") });
      }
    }
    for (const contract of contracts.filter((one) => !one.includes(":")).slice(0, 5)) {
      const facts = await orNull(this.view(contract, "ft_metadata"));
      if (facts !== null) found.set(contract, { symbol: foreignSymbol(textAt(facts, "symbol")), decimals: wholeAt(facts, "decimals") });
    }
    return found;
  }

  async place(address: string): Promise<ChainPlace> {
    const account = await firstOf(nodes.map((url) => async (): Promise<Json> => {
      const said = await this.rpc(url, "query", { request_type: "view_account", finality: "final", account_id: address });
      if (textAt(said, "error.cause.name") === "UNKNOWN_ACCOUNT") return null;
      const result = dig(said, "result");
      return result === undefined || dig(result, "amount") === undefined ? noAnswer() : result;
    }), this.web.clock);
    const coins = unitsAt(account, "amount") ?? 0n;
    // What it holds as tokens, and what it holds inside NEAR Intents.
    const tokens = [...knownTokens.near!].map(async ([contract, token]): Promise<Holding[]> => {
      const units = unitsAt((await orNull(this.view(contract, "ft_balance_of", { account_id: address }))) ?? undefined);
      return units !== null && units > 0n ? [{ asset: contract, units, token }] : [];
    });
    const held = await Promise.all([...tokens, this.inIntents(address)]), holdings = [...(coins > 0n ? [{ asset: "", units: coins }] : []), ...held.flat()];
    return { holdings, isContract: account === null ? null : textAt(account, "code_hash") !== "11111111111111111111111111111111", isNew: account === null && holdings.length === 0 };
  }

  private async inIntents(address: string): Promise<Holding[]> {
    const owned = await orNull(this.view(intents, "mt_tokens_for_owner", { account_id: address, from_index: "0", limit: number(60) })), ids = rows(owned ?? undefined).flatMap((row) => textAt(row, "token_id") ?? []);
    if (ids.length === 0) return [];
    const units = rows((await orNull(this.view(intents, "mt_batch_balance_of", { account_id: address, token_ids: ids }))) ?? undefined);
    // Matched by their place in the list, so a short one would put a balance on the wrong coin.
    return units.length !== ids.length ? [] : ids.flatMap((asset, index) => { const one = unitsAt(units[index]); return one !== null && one > 0n ? [{ asset, units: one }] : []; });
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    // One transaction can touch an account several times.
    const found = rows(await this.web.get(`https://api.nearblocks.io/v1/account/${address}/txns?per_page=${count * 3}&order=desc`), "txns");
    return unique(found.flatMap((row) => textAt(row, "transaction_hash") ?? []), count);
  }

  private async view(contract: string, method: string, args: Json = {}): Promise<Json> {
    const ask = { request_type: "call_function", finality: "final", account_id: contract, method_name: method, args_base64: base64.encode(new TextEncoder().encode(stableText(args))) };
    const bytes = rows(await this.rpc(nodes[0]!, "query", ask), "result.result").map((one) => wholeAt(one));
    return bytes.length === 0 || bytes.some((one) => one === null || one > 255) ? noAnswer() : parse(Uint8Array.from(bytes as number[]));
  }
}

function readLog(log: string, contract: string, read: ChainRead): void {
  const event = log.startsWith("EVENT_JSON:") ? tryParse(log.slice(11)) : undefined, standard = textAt(event, "standard"), name = textAt(event, "event") ?? "";
  for (const row of rows(event, "data")) {
    const move = (asset: string, units: bigint | null): void => {
      if (units === null) return;
      if (/^(?:ft|mt|nft)_transfer$/.test(name)) read.move(asset, units, textAt(row, "old_owner_id"), textAt(row, "new_owner_id"));
      else if (/^(?:ft|mt|nft)_mint$/.test(name)) read.move(asset, units, null, textAt(row, "owner_id"));
      else if (/^(?:ft|mt|nft)_burn$/.test(name)) read.move(asset, units, textAt(row, "owner_id"), null);
    };
    if (standard === "nep141") move(contract, unitsAt(row, "amount"));
    else if (standard === "nep171") {
      read.tokens.set(contract, { ...read.tokens.get(contract), isCollectible: true });
      move(contract, BigInt(Array.isArray(dig(row, "token_ids")) ? rows(row, "token_ids").length : 1));
    } else if (standard === "nep245") {
      const amounts = rows(row, "amounts");
      for (const [index, one] of rows(row, "token_ids").entries()) {
        const id = text(one);
        if (index < amounts.length && id !== null) move(contract === intents ? id : `${contract}:${id}`, unitsAt(amounts[index]));
      }
    }
  }
}

function reason(failure: Said): string | null {
  const words = firstText(failure, "ExecutionError")?.slice(0, 1000).replaceAll("Smart contract panicked: ", "");
  if (words !== undefined) return foreignLine(/panicked at '([^']*)'/.exec(words)?.[1] ?? /panicked at [^\n]*\n(.+)/.exec(words)?.[1] ?? words, 80);
  if (holds(failure, "LackBalanceForState") || holds(failure, "NotEnoughBalance")) return "There was not enough NEAR.";
  return holds(failure, "AccountDoesNotExist") ? "That account doesn't exist." : null;
}

/** The first text under this name, however deep. For errors that wrap each other. */
function firstText(json: Said, name: string): string | undefined {
  if (typeof json !== "object" || json === null) return undefined;
  const own = Array.isArray(json) ? null : textAt(json, name);
  if (own !== null) return own;
  for (const inner of Object.values(json)) {
    const found = firstText(inner as Json, name);
    if (found !== undefined) return found;
  }
  return undefined;
}
function holds(json: Said, name: string): boolean {
  if (json === name) return true;
  if (typeof json !== "object" || json === null) return false;
  return (!Array.isArray(json) && dig(json, name) !== undefined) || Object.values(json).some((inner) => holds(inner as Json, name));
}
