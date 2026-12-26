import { type Json, num as number, text } from "../../engine/json";
import { coinsEn as written, dollarsEn as dollars } from "../../ui/format";
import { cut, isMore, none, type Num, over, shortest, times, toNumber } from "../num";
import { isRefused, type Web } from "../web";
import type { Chain } from "./chain";
import { foreignLine, foreignMethod, foreignSymbol } from "./foreign";
import { dateAt, dig, fractionAt, isNone, numberAt, remarkAt, rows, textAt, timeAt, unitsAt, wholeAt } from "./json";
import { type ChainPlace, ChainRead, type ChainReader, type Holding, noAnswer, notFound, orNull, type Tokens, unique } from "./read";

const hour = 3_600_000;

// Sui

const suiMove = "query ($d: String!) { transaction(digest: $d) { sender { address } gasInput { gasSponsor { address } } effects { status executionError { message } timestamp gasEffects { gasSummary { computationCost storageCost storageRebate } } balanceChanges(first: 50) { nodes { owner { address } amount coinType { repr } } } } kind { __typename ... on ProgrammableTransaction { commands(first: 20) { nodes { __typename ... on MoveCallCommand { function { name module { name package { address } } } } } } } } } }";

/** "0x000...2::sui::SUI" is SUI itself. */
function suiCoin(type: string): string {
  const cutAt = type.indexOf("::");
  if (cutAt < 0) return type;
  const home = type.slice(2, cutAt).replace(/^0+/, ""), rest = type.slice(cutAt);
  return home === "2" && rest === "::sui::SUI" ? "" : `0x${home.padStart(64, "0")}${rest}`;
}

export class SuiReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  private async ask(query: string, variables: Json): Promise<Json> {
    return dig(await this.web.post("https://graphql.mainnet.sui.io/graphql", { query, variables }), "data") ?? noAnswer();
  }

  async transaction(hash: string): Promise<ChainRead> {
    const tx = dig(await this.ask(suiMove, { d: hash }), "transaction") ?? notFound(), effects = dig(tx, "effects") ?? noAnswer();
    const read = new ChainRead({ date: dateAt(effects, "timestamp"), sender: textAt(tx, "sender.address") }), payer = textAt(tx, "gasInput.gasSponsor.address") ?? read.sender;
    const gas = (field: string) => unitsAt(effects, `gasEffects.gasSummary.${field}`) ?? 0n, fee = gas("computationCost") + gas("storageCost") - gas("storageRebate");
    read.fee = fee > 0n ? fee : 0n;
    const calls = rows(tx, "kind.commands.nodes").flatMap((one) => dig(one, "function") ?? []);
    const main = calls.findLast((one) => /swap|deposit|stake|claim|mint|buy|sell/i.test(textAt(one, "name") ?? "")) ?? calls[0];
    if (main !== undefined) [read.method, read.contract] = [foreignMethod(textAt(main, "name")), textAt(main, "module.package.address")];
    if (textAt(effects, "status") === "FAILURE") {
      const words = remarkAt(effects, "executionError.message"), code = /abort code: (\d{1,20})/.exec(words ?? "")?.[1];
      read.status = { kind: "failed", reason: code === undefined ? foreignLine(words, 80) : `The program turned it down, error ${code}.` };
      return read;
    }
    for (const row of rows(effects, "balanceChanges.nodes")) {
      const owner = textAt(row, "owner.address"), type = textAt(row, "coinType.repr"), units = unitsAt(row, "amount");
      if (owner === null || type === null || units === null) continue;
      const asset = suiCoin(type);
      // What somebody lost includes the fee, for whoever paid it.
      read.changes.push({ owner, asset, units: units + (asset === "" && owner === payer ? fee : 0n) });
    }
    read.changes = read.net;
    return read;
  }

  async tokens(contracts: readonly string[]): Promise<Tokens> {
    // A coin's type is written by whoever made it, so only the plain shape goes into a question.
    const plain = contracts.filter((one) => /^0x[0-9a-f]{64}::[0-9A-Za-z_]{1,64}::[0-9A-Za-z_]{1,64}$/.test(one)).slice(0, 8), found = new Map();
    if (plain.length === 0) return found;
    const data = await orNull(this.ask(`{ ${plain.map((type, index) => `c${index}: coinMetadata(coinType: "${type}") { symbol decimals }`).join(" ")} }`, {}));
    for (const [index, type] of plain.entries()) {
      const facts = dig(data, `c${index}`);
      if (!isNone(facts)) found.set(type, { symbol: foreignSymbol(textAt(facts, "symbol")), decimals: wholeAt(facts, "decimals") });
    }
    return found;
  }

  async place(address: string): Promise<ChainPlace> {
    const data = await this.ask("query ($a: SuiAddress!) { address(address: $a) { balances(first: 30) { nodes { coinType { repr } totalBalance } } } }", { a: address });
    const holdings = rows(data, "address.balances.nodes").flatMap((row): Holding[] => {
      const type = textAt(row, "coinType.repr"), units = unitsAt(row, "totalBalance");
      return type !== null && units !== null && units > 0n ? [{ asset: suiCoin(type), units }] : [];
    });
    return { holdings, isContract: null, isNew: holdings.length === 0 };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    const data = await this.ask("query ($a: SuiAddress!, $n: Int!) { transactions(last: $n, filter: { affectedAddress: $a }) { nodes { digest } } }", { a: address, n: number(count) });
    return rows(data, "transactions.nodes").flatMap((row) => textAt(row, "digest") ?? []).reverse();
  }
}

// Aptos

const aptos = "https://api.mainnet.aptoslabs.com/v1", aptCoins = new Set(["0x1::aptos_coin::AptosCoin", "0xa", "0x000000000000000000000000000000000000000000000000000000000000000a"]);

export class AptosReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  private async ask(query: string, variables: Json): Promise<Json> {
    return dig(await this.web.post(`${aptos}/graphql`, { query, variables }), "data") ?? noAnswer();
  }

  async transaction(hash: string): Promise<ChainRead> {
    const tx = await this.web.get(`${aptos}/transactions/by_hash/${hash}`).catch((error: unknown) => (isRefused(error, 404) ? notFound() : Promise.reject(error as Error)));
    const read = new ChainRead({ date: timeAt(tx, "timestamp", 1_000_000), sender: textAt(tx, "sender") }), called = (textAt(tx, "payload.function") ?? textAt(tx, "payload.payload.function"))?.split("::") ?? [];
    read.contract = called[0] === "0x1" ? null : (called[0] ?? null);
    read.method = foreignMethod(called.at(-1));
    read.fee = (unitsAt(tx, "gas_used") ?? 0n) * (unitsAt(tx, "gas_unit_price") ?? 0n);
    if (textAt(tx, "type") === "pending_transaction") {
      read.status = { kind: "pending" };
      return read;
    }
    const version = unitsAt(tx, "version");
    if (dig(tx, "success") !== true || version === null || version < 0n) {
      // "Move abort in 0x..::router: E_OUTPUT_LESS_THAN_MIN(0x7): Output is less than the minimum".
      const words = remarkAt(tx, "vm_status");
      read.status = { kind: "failed", reason: foreignLine(/\(0x[0-9a-f]+\): (.+)$/.exec(words ?? "")?.[1] ?? words, 80) };
      return read;
    }
    const data = await this.ask("query ($v: bigint!) { fungible_asset_activities(where: {transaction_version: {_eq: $v}}, limit: 100) { owner_address amount asset_type type is_gas_fee metadata { symbol decimals } } }", { v: number(version) });
    for (const row of rows(data, "fungible_asset_activities")) {
      const owner = textAt(row, "owner_address"), type = textAt(row, "asset_type"), units = unitsAt(row, "amount"), kind = textAt(row, "type");
      if (dig(row, "is_gas_fee") === true || owner === null || type === null || units === null || kind === null) continue;
      const asset = aptCoins.has(type) ? "" : type;
      if (asset !== "") read.tokens.set(asset, { symbol: foreignSymbol(textAt(row, "metadata.symbol")), decimals: wholeAt(row, "metadata.decimals") });
      if (kind.includes("Deposit")) read.changes.push({ owner, asset, units });
      if (kind.includes("Withdraw")) read.changes.push({ owner, asset, units: -units });
    }
    read.changes = read.net;
    return read;
  }

  async place(address: string): Promise<ChainPlace> {
    const data = await this.ask('query ($a: String!) { current_fungible_asset_balances(where: {owner_address: {_eq: $a}, amount: {_gt: "0"}}, limit: 30) { asset_type amount metadata { symbol decimals } } }', { a: address });
    const found = dig(data, "current_fungible_asset_balances");
    if (!Array.isArray(found)) return noAnswer();
    const holdings = found.flatMap((row): Holding[] => {
      const type = textAt(row, "asset_type"), units = unitsAt(row, "amount"), token = { symbol: foreignSymbol(textAt(row, "metadata.symbol")), decimals: wholeAt(row, "metadata.decimals") };
      return type === null || units === null ? [] : [{ asset: aptCoins.has(type) ? "" : type, units, token }];
    });
    return { holdings, isContract: null, isNew: found.length === 0 };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    const data = await this.ask("query ($a: String!, $n: Int!) { account_transactions(where: {account_address: {_eq: $a}}, order_by: {transaction_version: desc}, limit: $n) { transaction_version } }", { a: address, n: number(count) });
    const versions = rows(data, "account_transactions").flatMap((row) => unitsAt(row, "transaction_version") ?? []);
    const found = await Promise.all(versions.slice(0, count).map((version) => orNull(this.web.get(`${aptos}/transactions/by_version/${version}`))));
    return found.flatMap((tx) => textAt(tx ?? undefined, "hash") ?? []);
  }
}

// Hyperliquid

const info = "https://api.hyperliquid.xyz/info", cash = "usd";
const said = (value: Num): string => written(shortest(cut(value, 24)));
/** Every one of them is written in tenths, hundredths and so on, so the finer one fits both. With a new bottom for each, the sum of some thousand trades would have as many digits. */
const added = (a: Num, b: Num): Num => (a.d >= b.d ? { n: a.n + b.n * (a.d / b.d), d: a.d } : added(b, a));
const price = (value: Num): string => dollars(toNumber(value));

/** Hyperliquid's own chain. Most of what happens there is orders, and what an order did is in the fills it led to. */
export class HyperliquidReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    const answer = await this.web.post("https://rpc.hyperliquid.xyz/explorer", { type: "txDetails", hash }).catch((error: unknown) => (isRefused(error, 422, 500) ? notFound() : Promise.reject(error as Error)));
    const tx = dig(answer, "tx"), user = textAt(tx, "user") ?? notFound(), action = dig(tx, "action") ?? notFound(), time = timeAt(tx, "time", 1000) ?? notFound();
    const read = new ChainRead({ date: time, sender: user }), kind = textAt(action, "type") ?? "", other = textAt(action, "destination");
    read.tokens.set(cash, { symbol: "USDC", decimals: 6 });
    read.method = foreignMethod(kind);
    const error = dig(tx, "error");
    if (!isNone(error)) {
      read.status = { kind: "failed", reason: foreignLine(text(error), 80) };
      return read;
    }
    const amount = fractionAt(action, "amount") ?? none;
    if (kind === "usdSend" || kind === "withdraw3") {
      read.move(cash, cut(amount, 6).units, user, other);
      if (kind === "withdraw3") read.sentence = `Took ${said(amount)} USDC out of Hyperliquid.`;
    } else if (kind === "spotSend") {
      const symbol = foreignSymbol(textAt(action, "token")?.split(":")[0]) ?? "?";
      read.tokens.set(symbol, { symbol, decimals: 8 });
      read.move(symbol, cut(amount, 8).units, user, other);
    } else if (kind === "usdClassTransfer") read.sentence = `Moved ${said(amount)} USDC ${dig(action, "toPerp") === true ? "into" : "out of"} the trading account.`;
    else if (kind === "vaultTransfer") {
      const worth = written({ units: unitsAt(action, "usd") ?? 0n, scale: 6 });
      read.sentence = dig(action, "isDeposit") === true ? `Put ${worth} USDC into a vault.` : `Took ${worth} USDC out of a vault.`;
    } else if (kind === "cancel" || kind === "cancelByCloid") read.sentence = "Cancelled an order. No money moved.";
    else if (["order", "twapOrder", "batchModify", "modify"].includes(kind)) await this.readFills(user, hash, time, action, read);
    return read;
  }

  private async readFills(user: string, hash: string, time: number, action: Json, read: ChainRead): Promise<void> {
    const answer = await orNull(this.web.post(info, { type: "userFillsByTime", user, startTime: number(Math.round(time - 2000)), endTime: number(Math.round(time + 10_000)) }));
    const fills = rows(answer ?? undefined).filter((fill) => textAt(fill, "hash") === hash), market = foreignSymbol(textAt(fills[0], "coin"));
    const total = (value: (fill: Json) => Num) => fills.map(value).reduce(added, none), part = (fill: Json, field: string) => fractionAt(fill, field) ?? none;
    if (fills.length === 0 || market === null) {
      const order = dig(action, "orders.0") ?? dig(action, "order"), at = fractionAt(order, "p"), size = fractionAt(order, "s");
      if (!at || !size) return;
      const name = await this.nameOf(wholeAt(order, "a"));
      read.sentence = `Placed an order to ${dig(order, "b") === true ? "buy" : "sell"} ${said(size)} ${name ?? "of a coin"} at ${price(at)}. It had not traded yet.`;
      return;
    }
    const size = total((fill) => part(fill, "sz"));
    if (!isMore(size, none)) return;
    const at = price(over(total((fill) => times(part(fill, "sz"), part(fill, "px"))), size)), deed = textAt(fills[0], "dir"), what = `${said(size)} ${market} at ${at}`;
    const profit = total((fill) => part(fill, "closedPnl")), isLoss = profit.n < 0n;
    read.fee = cut(total((fill) => part(fill, "fee")), 6).units;
    if (deed === "Open Long") read.sentence = `Opened a long of ${what}.`;
    else if (deed === "Open Short") read.sentence = `Opened a short of ${what}.`;
    else if (deed === "Close Long" || deed === "Close Short") {
      const came = price(isLoss ? { n: -profit.n, d: profit.d } : profit);
      read.sentence = `Closed a ${deed === "Close Long" ? "long" : "short"} of ${what}, ${isLoss ? "at a loss of" : "with a profit of"} ${came}.`;
      if (profit.n !== 0n) read.changes.push({ owner: user, asset: cash, units: cut(profit, 6).units });
    } else read.sentence = `${deed === "Buy" ? "Bought" : deed === "Sell" ? "Sold" : "Traded"} ${what}.`;
  }

  private async nameOf(index: number | null): Promise<string | null> {
    if (index === null || index >= 10_000) return null;
    return foreignSymbol(textAt((await orNull(this.web.post(info, { type: "meta" }, { keep: hour }))) ?? undefined, `universe.${index}.name`));
  }

  async place(address: string): Promise<ChainPlace> {
    const [trading, spot] = await Promise.all([this.web.post(info, { type: "clearinghouseState", user: address }), orNull(this.web.post(info, { type: "spotClearinghouseState", user: address }))]);
    const value = fractionAt(trading, "marginSummary.accountValue") ?? noAnswer(), holdings: Holding[] = [];
    if (isMore(value, none)) holdings.push({ asset: cash, units: cut(value, 6).units, token: { symbol: "USDC", decimals: 6 }, worth: numberAt(trading, "marginSummary.accountValue") ?? 0 });
    for (const row of rows(spot ?? undefined, "balances")) {
      const symbol = foreignSymbol(textAt(row, "coin")), total = fractionAt(row, "total");
      if (symbol === null || !total || !isMore(total, none)) continue;
      holdings.push({ asset: symbol, units: cut(total, 8).units, token: { symbol, decimals: 8 }, ...(symbol === "USDC" ? { worth: toNumber(total) } : {}) });
    }
    return { holdings, isContract: false, isNew: holdings.length === 0 };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    const fills = rows(await this.web.post(info, { type: "userFills", user: address })).slice(0, 200);
    return unique(fills.flatMap((fill) => textAt(fill, "hash") ?? []).filter((hash) => /[^0x]/.test(hash)), count);
  }
}
