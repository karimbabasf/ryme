import { createBase58check } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";
import { crc16 } from "../../engine/addresses";
import { type Json, num as number, text } from "../../engine/json";
import { coinsEn as written } from "../../ui/format";
import { cut, isMore, minus, none, type Num } from "../num";
import { isRefused, type Web } from "../web";
import type { Chain } from "./chain";
import { abiText, bytesOf, reasonIn } from "./evm";
import { foreignLine, foreignMethod, foreignSymbol } from "./foreign";
import { dateAt, dig, fractionAt, hexUnits, numberAt, rows, type Said, textAt, timeAt, unitsAt, wholeAt } from "./json";
import { type ChainPlace, ChainRead, type ChainReader, firstOf, type Holding, noAnswer, notFound, orNull, type Tokens, unique } from "./read";

const hour = 3_600_000, check58 = createBase58check(sha256);
/** Units of a coin that is told in whole ones, such as "12.5". */
const unitsOf = (value: Num, decimals: number): bigint => cut(value, decimals).units;

// Tron

/** "41a614..." to "TR7N...". Null for nobody. */
function tronAddress(hex: string | null | undefined): string | null {
  const bytes = hex?.length === 42 && hex.startsWith("41") ? bytesOf(hex) : null;
  return bytes && bytes.subarray(1).some((one) => one !== 0) ? check58.encode(bytes) : null;
}

const tronMethods: ReadonlyMap<string, string> = new Map([["a9059cbb", "transfer"], ["23b872dd", "transferFrom"], ["095ea7b3", "approve"]]);

export class TronReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    const { web } = this;
    const [tx, info] = await firstOf(["https://api.trongrid.io", "https://tron-rpc.publicnode.com"].map((url) => async () => {
      const [found, more] = await Promise.all([web.post(`${url}/wallet/gettransactionbyid`, { value: hash }), web.post(`${url}/wallet/gettransactioninfobyid`, { value: hash })]);
      return [dig(found, "txID") === undefined ? notFound() : found, more] as const;
    }), web.clock);
    const action = dig(tx, "raw_data.contract.0"), value = dig(action, "parameter.value") ?? noAnswer(), from = tronAddress(textAt(value, "owner_address")), target = tronAddress(textAt(value, "contract_address"));
    const read = new ChainRead({ date: timeAt(dig(info, "blockTimeStamp") ?? dig(tx, "raw_data.timestamp"), "", 1000), sender: from, contract: target, fee: unitsAt(info, "fee") ?? 0n });
    if (dig(info, "blockNumber") === undefined) read.status = { kind: "pending" };
    const result = textAt(info, "receipt.result") ?? textAt(tx, "ret.0.contractRet");
    if (result !== null && result !== "SUCCESS") {
      const words = await reasonIn(`0x${textAt(info, "contractResult.0") ?? ""}`, async () => null), isSpent = result === "OUT_OF_ENERGY" || result === "OUT_OF_TIME";
      read.status = { kind: "failed", reason: isSpent ? "It ran out of energy." : (words ?? foreignLine(result.replaceAll("_", " ").toLowerCase())) };
      return read;
    }
    const kind = textAt(action, "type"), trx = (field: string) => written({ units: unitsAt(value, field) ?? 0n, scale: 6 });
    if (kind === "TransferContract") read.move("", unitsAt(value, "amount") ?? 0n, from, tronAddress(textAt(value, "to_address")));
    else if (kind === "TriggerSmartContract") {
      read.move("", unitsAt(value, "call_value") ?? 0n, from, target);
      read.method = tronMethods.get((textAt(value, "data") ?? "").slice(0, 8)) ?? null;
    } else if (kind === "FreezeBalanceV2Contract") read.sentence = `Locked ${trx("frozen_balance")} TRX to get energy or bandwidth.`;
    else if (kind === "UnfreezeBalanceV2Contract") read.sentence = `Unlocked ${trx("unfreeze_balance")} TRX.`;
    else read.method = foreignMethod(kind?.replace("Contract", ""));
    for (const log of rows(info, "log")) {
      const contract = tronAddress(`41${textAt(log, "address") ?? ""}`), marks = rows(log, "topics").flatMap((one) => text(one) ?? []), units = hexUnits(`0x${(textAt(log, "data") ?? "-").slice(0, 64)}`);
      if (contract === null || marks.length !== 3 || marks[0] !== "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" || units === null) continue;
      read.move(contract, units, tronAddress(`41${marks[1]!.slice(-40)}`), tronAddress(`41${marks[2]!.slice(-40)}`));
    }
    for (const inner of rows(info, "internal_transactions")) {
      if (dig(inner, "rejected") === true) continue;
      for (const call of rows(inner, "callValueInfo")) {
        if (dig(call, "tokenId") === undefined) read.move("", unitsAt(call, "callValue") ?? 0n, tronAddress(textAt(inner, "caller_address")), tronAddress(textAt(inner, "transferTo_address")));
      }
    }
    return read;
  }

  async tokens(contracts: readonly string[]): Promise<Tokens> {
    const ask = async (contract: string, what: string) => {
      const answer = await orNull(this.web.post("https://api.trongrid.io/wallet/triggerconstantcontract", { owner_address: contract, contract_address: contract, function_selector: what, visible: true }, { keep: hour }));
      const found = textAt(answer ?? undefined, "constant_result.0");
      return found === null ? null : `0x${found}`;
    };
    const found = new Map();
    for (const contract of contracts.slice(0, 4)) {
      const places = hexUnits(await ask(contract, "decimals()"));
      found.set(contract, { symbol: foreignSymbol(abiText(await ask(contract, "symbol()"))), decimals: places !== null && places <= 36n ? Number(places) : null });
    }
    return found;
  }

  async place(address: string): Promise<ChainPlace> {
    const answer = dig(await this.web.get(`https://api.trongrid.io/v1/accounts/${address}`), "data");
    if (!Array.isArray(answer)) return noAnswer();
    // An address nobody has paid is not on the chain at all.
    const row = answer[0];
    if (row === undefined) return { holdings: [], isContract: null, isNew: true };
    const units = unitsAt(row, "balance") ?? 0n, holdings: Holding[] = units > 0n ? [{ asset: "", units }] : [];
    for (const token of rows(row, "trc20")) {
      const [contract, held] = Object.entries((typeof token === "object" && token) || {})[0] ?? [], amount = unitsAt(held as Json);
      if (contract !== undefined && amount !== null && amount > 0n) holdings.push({ asset: contract, units: amount });
    }
    return { holdings, isContract: textAt(row, "type") === "Contract", isNew: false };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    const page = `https://api.trongrid.io/v1/accounts/${address}/transactions`, [coins, tokens] = await Promise.all([this.web.get(`${page}?limit=${count}`), this.web.get(`${page}/trc20?limit=${count}`)]);
    const found = [...rows(coins, "data").map((row) => ({ row, name: "txID" })), ...rows(tokens, "data").map((row) => ({ row, name: "transaction_id" }))];
    const dated = found.flatMap(({ row, name }) => { const hash = textAt(row, name); return hash === null ? [] : [{ hash, time: numberAt(row, "block_timestamp") ?? 0 }]; });
    return unique(dated.sort((a, b) => b.time - a.time).map((one) => one.hash), count);
  }
}

// XRP Ledger

/** Ledger times count from the first of January 2000. */
const epoch = 946_684_800_000;
/** What somebody did when no coin moved. */
const quiet: ReadonlyMap<string, string> = new Map(Object.entries({
  OfferCreate: "Placed an offer to trade. Nothing has been traded yet.", OfferCancel: "Took back an offer to trade.", TrustSet: "Allowed an account to hold a coin, or stopped it.",
  AccountSet: "Changed the settings of an account.",
}));
const refusals: ReadonlyMap<string, string> = new Map([
  ...["tecUNFUNDED_PAYMENT", "tecUNFUNDED_OFFER", "tecUNFUNDED"].map((code) => [code, "There was not enough of the coin."] as const),
  ...["tecPATH_DRY", "tecPATH_PARTIAL"].map((code) => [code, "Nobody was there to trade with at that price."] as const),
  ...["tecNO_DST", "tecNO_DST_INSUF_XRP"].map((code) => [code, "The receiver's account doesn't exist yet, and this was too little to open it."] as const),
  ["tecDST_TAG_NEEDED", "The receiver needs a destination tag."], ["tecKILLED", "The order could not be filled at once, so it was dropped."],
]);

const strict = new TextDecoder("utf-8", { fatal: true });
const decoded = (bytes: Uint8Array | null): string | null => {
  try {
    return bytes && strict.decode(bytes);
  } catch {
    return null;
  }
};
/** Three letters, or twenty bytes of text in hex. */
export function rippleSymbol(currency: string): string | null {
  const bytes = currency.length === 40 ? bytesOf(currency) : null;
  if (!bytes) return foreignSymbol(currency);
  const end = bytes.indexOf(0);
  return foreignSymbol(decoded(end < 0 ? bytes : bytes.subarray(0, end)));
}

export class RippleReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  private ask(method: string, params: Json): Promise<Json> {
    return firstOf(["https://xrplcluster.com/", "https://s1.ripple.com/"].map((url) => async () => dig(await this.web.post(url, { method, params: [params] }), "result") ?? noAnswer()), this.web.clock);
  }

  async transaction(hash: string): Promise<ChainRead> {
    const answer = await this.ask("tx", { transaction: hash, binary: false });
    if (textAt(answer, "error") === "txnNotFound") notFound();
    // Older servers put the transaction's own fields beside the result, newer ones inside.
    const tx = dig(answer, "tx_json") ?? answer, from = textAt(tx, "Account") ?? noAnswer(), kind = textAt(tx, "TransactionType") ?? noAnswer(), time = timeAt(dig(tx, "date") ?? dig(answer, "date"));
    const read = new ChainRead({ date: time === null ? null : time + epoch, sender: from, fee: unitsAt(tx, "Fee") });
    read.method = foreignMethod(kind);
    const code = textAt(answer, "meta.TransactionResult");
    if (dig(answer, "validated") !== true) read.status = { kind: "pending" };
    else if (code !== "tesSUCCESS") {
      read.status = { kind: "failed", reason: refusals.get(code ?? "") ?? foreignLine(code) };
      return read;
    }
    for (const row of rows(answer, "meta.AffectedNodes")) {
      const node = dig(row, "ModifiedNode") ?? dig(row, "DeletedNode") ?? dig(row, "CreatedNode");
      if (node === undefined) continue;
      const now = dig(node, "FinalFields") ?? dig(node, "NewFields"), before = dig(node, "PreviousFields"), hasChanged = dig(row, "CreatedNode") !== undefined || dig(before, "Balance") !== undefined;
      const entry = textAt(node, "LedgerEntryType"), owner = textAt(now, "Account");
      if (entry === "AccountRoot") {
        const balance = unitsAt(now, "Balance");
        if (owner !== null && balance !== null && hasChanged) read.changes.push({ owner, asset: "", units: balance - (unitsAt(before, "Balance") ?? 0n) + (owner === from ? (read.fee ?? 0n) : 0n) });
      } else if (entry === "RippleState") {
        const balance = fractionAt(now, "Balance.value"), currency = textAt(now, "Balance.currency"), low = textAt(now, "LowLimit.issuer"), high = textAt(now, "HighLimit.issuer");
        if (!balance || currency === null || !hasChanged || low === null || high === null) continue;
        // The line between two accounts is written from the lower one's side, and whoever is owed is the holder.
        const was = fractionAt(before, "Balance.value") ?? none, isLow = isMore(balance, none) || (balance.n === 0n && isMore(was, none));
        const holder = isLow ? low : high, asset = `${currency}.${isLow ? high : low}`, units = unitsOf(minus(balance, was), 15);
        read.tokens.set(asset, { symbol: rippleSymbol(currency), decimals: 15 });
        read.changes.push({ owner: holder, asset, units: isLow ? units : -units });
      }
    }
    read.changes = read.net;
    if (read.changes.length === 0) read.sentence = quiet.get(kind) ?? null;
    return read;
  }

  async place(address: string): Promise<ChainPlace> {
    const [answer, lines] = await Promise.all([this.ask("account_info", { account: address, ledger_index: "validated" }), orNull(this.ask("account_lines", { account: address, limit: number(20) }))]);
    if (textAt(answer, "error") === "actNotFound") return { holdings: [], isContract: null, isNew: true };
    const holdings: Holding[] = [{ asset: "", units: unitsAt(answer, "account_data.Balance") ?? noAnswer() }];
    for (const line of rows(lines ?? undefined, "lines")) {
      const balance = fractionAt(line, "balance"), currency = textAt(line, "currency"), issuer = textAt(line, "account");
      if (balance && isMore(balance, none) && currency !== null && issuer !== null) holdings.push({ asset: `${currency}.${issuer}`, units: unitsOf(balance, 15), token: { symbol: rippleSymbol(currency), decimals: 15 } });
    }
    return { holdings, isContract: false, isNew: false };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    const found = rows(await this.ask("account_tx", { account: address, limit: number(count) }), "transactions");
    return found.flatMap((row) => textAt(row, "hash") ?? textAt(row, "tx.hash") ?? textAt(row, "tx_json.hash") ?? []);
  }
}

// TON

/** "0:b113..." to "EQCx...". */
export function friendly(raw: string): string {
  const found = /^(-?\d{1,3}):([0-9a-fA-F]{64})$/.exec(raw), chain = Number(found?.[1]);
  if (!found || chain < -128 || chain > 127) return raw;
  const bytes = new Uint8Array(36);
  bytes.set([0x11, chain & 0xff]);
  bytes.set(bytesOf(found[2]!)!, 2);
  const sum = crc16(bytes.subarray(0, 34));
  bytes.set([sum >> 8, sum & 0xff], 34);
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}
const markets: ReadonlyMap<string, string> = new Map(Object.entries({ stonfi: "STON.fi", stonfiv2: "STON.fi", dedust: "DeDust", megatonfi: "Megaton", tonco: "TONCO" }));

export class TonReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    let event: Json;
    try {
      event = await this.web.get(`https://tonapi.io/v2/events/${hash}`);
    } catch (error) {
      return isRefused(error, 404) ? notFound() : this.toncenter(hash);
    }
    const actions = rows(event, "actions"), flow = dig(event, "value_flow");
    if (!Array.isArray(dig(event, "actions")) || !Array.isArray(flow)) return noAnswer();
    const read = new ChainRead({ date: timeAt(event, "timestamp") });
    if (dig(event, "in_progress") === true) read.status = { kind: "pending" };
    // The first thing it set out to do. If that failed, the rest is coins going home.
    if (textAt(actions[0], "status") === "failed") read.status = { kind: "failed", reason: null };
    const names = new Map<string, string>();
    const owner = (account: Said): string | null => {
      const raw = textAt(account, "address"), name = foreignLine(textAt(account, "name"), 24);
      if (raw === null) return null;
      const shown = friendly(raw);
      if (name !== null && dig(account, "is_scam") !== true) names.set(shown, name);
      return shown;
    };
    let fees = 0n;
    for (const row of flow) {
      const who = owner(dig(row, "account"));
      if (who === null) continue;
      fees += unitsAt(row, "fees") ?? 0n;
      // What an account lost includes the fee it paid.
      const units = unitsAt(dig(row, "gram") ?? dig(row, "ton")) ?? 0n;
      if (units !== 0n) read.changes.push({ owner: who, asset: "", units });
      for (const token of rows(row, "jettons")) {
        const address = textAt(token, "jetton.address"), held = unitsAt(dig(token, "qty") ?? dig(token, "quantity"));
        if (address === null || held === null) continue;
        const contract = friendly(address);
        read.tokens.set(contract, { symbol: foreignSymbol(textAt(token, "jetton.symbol")), decimals: wholeAt(token, "jetton.decimals") });
        read.changes.push({ owner: who, asset: contract, units: held });
      }
    }
    read.fee = fees;
    for (const action of actions) {
      const swap = dig(action, "JettonSwap"), body = dig(action, textAt(action, "type") ?? "-");
      if (swap !== undefined) {
        read.sender = owner(dig(swap, "user_wallet"));
        read.contract = owner(dig(swap, "router"));
        const dex = foreignLine(textAt(swap, "dex"), 20);
        if (dex !== null && read.contract !== null) names.set(read.contract, markets.get(dex.toLowerCase()) ?? names.get(read.contract) ?? dex);
      } else if (read.sender === null && body !== undefined) read.sender = owner(dig(body, "sender") ?? dig(body, "executor"));
    }
    read.names = names;
    read.changes = read.net.filter((one) => one.asset !== "" || one.units > 10_000_000n || one.units < -10_000_000n);
    return read;
  }

  private async toncenter(hash: string): Promise<ChainRead> {
    const answer = dig(await this.web.get(`https://toncenter.com/api/v3/actions?tx_hash=${hash}&limit=20`), "actions");
    if (!Array.isArray(answer)) return noAnswer();
    const first = answer[0] ?? notFound(), read = new ChainRead({ date: timeAt(first, "end_utime") });
    if (dig(first, "success") === false) read.status = { kind: "failed", reason: null };
    for (const action of answer) {
      const details = dig(action, "details"), kind = textAt(action, "type");
      if (dig(action, "success") === false || details === undefined) continue;
      const who = (field: string) => { const raw = textAt(details, field); return raw === null ? null : friendly(raw); };
      if (kind === "ton_transfer") read.move("", unitsAt(details, "value") ?? 0n, who("source"), who("destination"));
      else if (kind === "jetton_transfer") {
        const asset = who("asset");
        if (asset !== null) read.move(asset, unitsAt(details, "amount") ?? 0n, who("sender"), who("receiver"));
      } else if (kind === "jetton_swap") {
        const user = who("dex_incoming_transfer.source");
        read.move(who("asset_in") ?? "", unitsAt(details, "dex_incoming_transfer.amount") ?? 0n, user, null);
        read.move(who("asset_out") ?? "", unitsAt(details, "dex_outgoing_transfer.amount") ?? 0n, null, user);
      } else continue;
      read.sender ??= who("source") ?? who("sender");
    }
    read.unknowns.push("Read from a second source, without fees.");
    return read;
  }

  async tokens(contracts: readonly string[]): Promise<Tokens> {
    const found = new Map();
    for (const contract of contracts.slice(0, 3)) {
      const facts = dig((await orNull(this.web.get(`https://tonapi.io/v2/jettons/${contract}`, { keep: hour }))) ?? undefined, "metadata");
      if (facts !== undefined) found.set(contract, { symbol: foreignSymbol(textAt(facts, "symbol")), decimals: wholeAt(facts, "decimals") });
    }
    return found;
  }

  async place(address: string): Promise<ChainPlace> {
    const account = await this.web.get(`https://tonapi.io/v2/accounts/${address}`), units = unitsAt(account, "balance") ?? noAnswer(), isWallet = dig(account, "is_wallet");
    const holdings: Holding[] = units > 0n ? [{ asset: "", units }] : [];
    for (const row of rows((await orNull(this.web.get(`https://tonapi.io/v2/accounts/${address}/jettons?currencies=usd`))) ?? undefined, "balances")) {
      // Whoever wants to can send somebody a coin. The ones nobody vouches for are left out.
      const contract = textAt(row, "jetton.address"), held = unitsAt(row, "balance");
      if (textAt(row, "jetton.verification") !== "whitelist" || contract === null || held === null || held <= 0n) continue;
      holdings.push({ asset: friendly(contract), units: held, token: { symbol: foreignSymbol(textAt(row, "jetton.symbol")), decimals: wholeAt(row, "jetton.decimals") } });
    }
    return {
      holdings, name: foreignLine(textAt(account, "name"), 24), isContract: typeof isWallet === "boolean" ? !isWallet : null, isNew: textAt(account, "status") === "nonexist",
      warnings: dig(account, "is_scam") === true ? ["This address is publicly marked as a scam."] : [],
    };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    return rows(await this.web.get(`https://tonapi.io/v2/accounts/${address}/events?limit=${count}`), "events").flatMap((row) => textAt(row, "event_id") ?? []);
  }
}

// Stellar

const horizon = "https://horizon.stellar.org";

export class StellarReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    const effects = this.web.get(`${horizon}/transactions/${hash}/effects?limit=100`);
    effects.catch(() => undefined);
    const tx = await this.web.get(`${horizon}/transactions/${hash}`).catch((error: unknown) => (isRefused(error, 404) ? notFound() : Promise.reject(error as Error)));
    const from = textAt(tx, "source_account") ?? noAnswer(), read = new ChainRead({ date: dateAt(tx, "created_at"), sender: from, fee: unitsAt(tx, "fee_charged") });
    if (dig(tx, "successful") !== true) {
      read.status = { kind: "failed", reason: null };
      return read;
    }
    const all = rows(await effects, "_embedded.records"), kindOf = (row: Json) => textAt(row, "type") ?? "";
    // A payment by way of other coins lists every trade on the way, and only its two ends are somebody's money.
    const hasPayments = all.some((row) => ["account_debited", "account_credited"].includes(kindOf(row)));
    const add = (row: Json, owner: string | null, prefix: string, amount: string, sign: bigint): void => {
      const whole = fractionAt(row, amount);
      if (owner === null || !whole) return;
      let asset = "";
      if (textAt(row, `${prefix}asset_type`) !== "native") {
        const code = textAt(row, `${prefix}asset_code`), issuer = textAt(row, `${prefix}asset_issuer`);
        if (code === null || issuer === null) return;
        asset = `${code}-${issuer}`;
        read.tokens.set(asset, { symbol: foreignSymbol(code), decimals: 7 });
      }
      read.changes.push({ owner, asset, units: unitsOf(whole, 7) * sign });
    };
    for (const row of all) {
      const owner = textAt(row, "account") ?? textAt(row, "contract"), kind = kindOf(row);
      if (kind === "account_credited" || kind === "contract_credited") add(row, owner, "", "amount", 1n);
      else if (kind === "account_debited" || kind === "contract_debited") {
        add(row, owner, "", "amount", -1n);
        // One account can carry out a payment for another. It is about the one that paid.
        if (owner !== null && !all.some((one) => textAt(one, "account") === from && dig(one, "amount") !== undefined)) read.sender = owner;
      } else if (kind === "account_created") {
        const whole = fractionAt(row, "starting_balance");
        if (owner !== null && whole) read.changes.push({ owner, asset: "", units: unitsOf(whole, 7) });
      } else if (kind === "trade" && !hasPayments) {
        add(row, owner, "sold_", "sold_amount", -1n);
        add(row, owner, "bought_", "bought_amount", 1n);
      }
    }
    read.changes = read.net;
    return read;
  }

  async place(address: string): Promise<ChainPlace> {
    const account = await this.web.get(`${horizon}/accounts/${address}`).catch((error: unknown) => (isRefused(error, 404) ? null : Promise.reject(error as Error)));
    if (account === null) return { holdings: [], isContract: null, isNew: true };
    const holdings: Holding[] = [];
    for (const row of rows(account, "balances")) {
      const whole = fractionAt(row, "balance"), units = whole ? unitsOf(whole, 7) : 0n, code = textAt(row, "asset_code"), issuer = textAt(row, "asset_issuer");
      if (units <= 0n) continue;
      if (textAt(row, "asset_type") === "native") holdings.push({ asset: "", units });
      else if (code !== null && issuer !== null) holdings.push({ asset: `${code}-${issuer}`, units, token: { symbol: foreignSymbol(code), decimals: 7 } });
    }
    return { holdings, isContract: false, isNew: false };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    return rows(await this.web.get(`${horizon}/accounts/${address}/transactions?order=desc&limit=${count}`), "_embedded.records").flatMap((row) => textAt(row, "hash") ?? []);
  }
}
export { decoded };
