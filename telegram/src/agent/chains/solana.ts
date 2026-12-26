import { type Json, num as number, text } from "../../engine/json";
import type { Web } from "../web";
import type { Chain } from "./chain";
import { foreignLine, foreignMethod, foreignSymbol } from "./foreign";
import { dig, isNone, rows, type Said, textAt, timeAt, unitsAt, wholeAt } from "./json";
import { type ChainPlace, ChainRead, type ChainReader, firstOf, type Holding, noAnswer, notFound, orNull, type Tokens } from "./read";

const nodes = ["https://api.mainnet-beta.solana.com", "https://solana-rpc.publicnode.com"];
/** SOL in the form of a token. To a person it is SOL. */
const wrapped = "So11111111111111111111111111111111111111112";

/** The programs most people meet, by their published addresses. Nobody keeps a free list of the rest. */
export const programs: ReadonlyMap<string, string> = new Map([
  ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", "Jupiter"], ["6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P", "Pump.fun"], ["pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA", "PumpSwap"],
  ["675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", "Raydium"], ["CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C", "Raydium"], ["CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", "Raydium"],
  ["whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", "Orca"], ["LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", "Meteora"],
]);
/** What every transaction is made with. Naming one of these says nothing. */
const plumbing = new Set([
  "11111111111111111111111111111111", "ComputeBudget111111111111111111111111111111", "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL", "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
]);
const ordinary = new Set(["Transfer", "TransferChecked", "InitializeAccount3", "SyncNative", "CloseAccount"]);

export class SolanaReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    // Most transactions are version 1 by now, and a node refuses them to whoever doesn't ask for that.
    const options = { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: number(1) };
    const answer = await firstOf(nodes.map((url) => async () => (await this.call(url, "getTransaction", [hash, options])) ?? notFound()), this.web.clock);
    const meta = dig(answer, "meta") ?? noAnswer(), message = dig(answer, "transaction.message") ?? noAnswer(), accounts = rows(message, "accountKeys").map((key) => textAt(key, "pubkey") ?? text(key) ?? "");
    const read = new ChainRead({ date: timeAt(answer, "blockTime"), sender: accounts[0] ?? null, fee: unitsAt(meta, "fee") });
    const used = rows(message, "instructions").flatMap((one) => textAt(one, "programId") ?? []).filter((one) => !plumbing.has(one));
    read.contract = used.find((one) => programs.has(one)) ?? used[0] ?? null;
    read.names = programs;
    const logs = rows(meta, "logMessages").flatMap((one) => text(one) ?? []);
    read.method = foreignMethod(logs.flatMap((line) => /^Program log: Instruction: (\w+)/.exec(line)?.[1] ?? []).find((name) => !ordinary.has(name)));
    const error = dig(meta, "err");
    if (!isNone(error)) {
      read.status = { kind: "failed", reason: reason(error, logs, read.contract) };
      return read;
    }
    // Tokens sit in accounts of their own, and each says who it belongs to.
    const holders = new Set<number>();
    for (const [field, sign] of [["preTokenBalances", -1n], ["postTokenBalances", 1n]] as const) {
      for (const row of rows(meta, field)) {
        const mint = textAt(row, "mint"), owner = textAt(row, "owner"), units = unitsAt(row, "uiTokenAmount.amount"), index = wholeAt(row, "accountIndex");
        if (mint === null || owner === null || units === null) continue;
        if (index !== null) holders.add(index);
        read.changes.push({ owner, asset: mint === wrapped ? "" : mint, units: units * sign });
        if (mint !== wrapped) read.tokens.set(mint, { symbol: null, decimals: wholeAt(row, "uiTokenAmount.decimals") });
      }
    }
    const before = rows(meta, "preBalances"), after = rows(meta, "postBalances");
    for (const [index, owner] of accounts.entries()) {
      const old = unitsAt(before[index]), now = unitsAt(after[index]);
      if (holders.has(index) || old === null || now === null) continue;
      const units = now - old + (index === 0 ? (read.fee ?? 0n) : 0n);
      if (units !== 0n) read.changes.push({ owner, asset: "", units });
    }
    read.changes = read.net;
    return read;
  }

  /** The price service knows the well-known ones already. For the rest this asks where they trade. */
  async tokens(contracts: readonly string[]): Promise<Tokens> {
    const asked = contracts.filter((one) => /^[0-9A-Za-z]{32,44}$/.test(one)).slice(0, 8), found = new Map();
    if (asked.length === 0) return found;
    for (const row of rows((await orNull(this.web.get(`https://api.dexscreener.com/tokens/v1/solana/${asked.join(",")}`, { keep: 3_600_000, timeout: 4000 }))) ?? undefined)) {
      const mint = textAt(row, "baseToken.address");
      if (mint !== null && !found.has(mint)) found.set(mint, { symbol: foreignSymbol(textAt(row, "baseToken.symbol")) });
    }
    return found;
  }

  place(address: string): Promise<ChainPlace> {
    return firstOf(nodes.map((url) => async () => {
      const [account, ...tokens] = await Promise.all([
        this.call(url, "getAccountInfo", [address, { encoding: "jsonParsed" }]), ...["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"].map((program) => orNull(this.tokensOf(address, program, url))),
      ]);
      const value = dig(account, "value") ?? null, coins = unitsAt(value, "lamports") ?? 0n, holdings = [...(coins > 0n ? [{ asset: "", units: coins }] : []), ...tokens.flatMap((some) => some ?? [])];
      const warnings = textAt(value, "data.parsed.type") === "mint" ? ["This is a coin's own address, not somebody's wallet."] : [];
      return { holdings, name: programs.get(address) ?? null, isContract: dig(value, "executable") === true, isNew: value === null && holdings.length === 0, warnings };
    }), this.web.clock);
  }

  private async tokensOf(owner: string, programId: string, url: string): Promise<Holding[]> {
    return rows(await this.call(url, "getTokenAccountsByOwner", [owner, { programId }, { encoding: "jsonParsed" }]), "value").flatMap((row) => {
      const info = dig(row, "account.data.parsed.info"), mint = textAt(info, "mint"), units = unitsAt(info, "tokenAmount.amount");
      return mint === null || units === null || units <= 0n ? [] : [{ asset: mint === wrapped ? "" : mint, units, token: { decimals: wholeAt(info, "tokenAmount.decimals") } }];
    });
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    return rows(await firstOf(nodes.map((url) => () => this.call(url, "getSignaturesForAddress", [address, { limit: number(count) }])), this.web.clock)).flatMap((row) => textAt(row, "signature") ?? []);
  }

  private async call(url: string, method: string, params: Json): Promise<Json> {
    const result = dig(await this.web.post(url, { jsonrpc: "2.0", id: number(1), method, params }), "result");
    return result === undefined ? noAnswer() : result;
  }
}

function reason(error: Said, logs: readonly string[], contract: string | null): string | null {
  const newest = logs.map((line) => line.slice(0, 1000)).reverse();
  for (const line of newest) {
    const words = /Error Message: (.+)$/.exec(line)?.[1];
    if (words !== undefined) return foreignLine(words, 80);
  }
  for (const line of newest) {
    if (line.includes("insufficient lamports")) return "There was not enough SOL.";
    if (line.includes("insufficient funds")) return "There was not enough of the coin.";
    if (/exceeded CUs|exceeded maximum number of instructions|computational budget exceeded/i.test(line)) return "It ran out of computing time.";
  }
  const kind = dig(error, "InstructionError.1"), code = wholeAt(kind, "Custom");
  // Jupiter's way of saying that less would have come out than was asked for.
  if (code === 6001 && programs.get(contract ?? "") === "Jupiter") return "The price moved more than was allowed.";
  if (code !== null) return `The program turned it down, error ${code}.`;
  // "InsufficientFundsForFee" reads as "Insufficient funds for fee".
  const name = foreignMethod(text(kind) ?? text(error));
  return name && `${name.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)}.`;
}
