import type { Json } from "../../engine/json";
import { coinsEn as written } from "../../ui/format";
import { none, type Num, over, num, plus, times } from "../num";
import { isRefused, type Web } from "../web";
import type { Chain } from "./chain";
import { bytesOf } from "./evm";
import { foreignSymbol } from "./foreign";
import { dateAt, dig, fractionAt, rows, type Said, textAt, timeAt, unitsAt, wholeAt } from "./json";
import { decoded } from "./ledgers";
import { type ChainPlace, ChainRead, type ChainReader, firstOf, type Holding, noAnswer, notFound, orNull, unique } from "./read";

interface Coin {
  readonly owner: string | null;
  readonly units: bigint;
}
const listAt = (json: Said, path: string): readonly Json[] => (Array.isArray(dig(json, path)) ? rows(json, path) : noAnswer());
/** Rounded to the nearest unit: these services write amounts as fractions, and 0.1 of them may be 0.09999999. */
const satoshis = (value: Num | null): bigint => {
  const half = plus(times(value ?? none, num(100_000_000)), over(num(1), num(2)));
  return half.n / half.d;
};

function readCoins(inputs: readonly Coin[], outputs: readonly Coin[], known: { fee: bigint | null; date: number | null; isMined: boolean }): ChainRead {
  const read = new ChainRead({ status: { kind: known.isMined ? "done" : "pending" }, date: known.date, fee: known.fee, isCash: true });
  for (const { owner, units } of inputs) if (owner !== null) read.changes.push({ owner, asset: "", units: -units });
  for (const { owner, units } of outputs) if (owner !== null && units > 0n) read.changes.push({ owner, asset: "", units });
  // Change goes back to where it came from, so only the whole says who paid. The fee came out of the biggest payer.
  read.changes = read.net.sort((a, b) => (a.units < b.units ? -1 : a.units > b.units ? 1 : 0));
  const [first] = read.changes;
  if (first && first.units < 0n) {
    read.sender = first.owner;
    const paid = first.units + (known.fee ?? 0n);
    read.changes = [...(paid === 0n ? [] : [{ ...first, units: paid }]), ...read.changes.slice(1)];
  }
  if (read.changes.length === 0 && inputs.length > 0 && outputs.length > 0) read.sentence = "Moved coins back to the address they came from. Only the fee was paid.";
  if (inputs.some((coin) => coin.owner !== null) && read.changes.filter((one) => one.units > 0n).length > 1) read.unknowns.push("The chain doesn't say which of these was the payment and which was change.");
  return read;
}

/** Zcash can hide who paid, who got it and how much. What it shows is only the part that came in or went out in the open. */
function withHidden(read: ChainRead, inputs: readonly Coin[], outputs: readonly Coin[]): ChainRead {
  const sum = (some: readonly Coin[]) => some.reduce((all, one) => all + one.units, 0n), shown = sum(inputs) - sum(outputs) - (read.fee ?? 0n);
  const zec = (units: bigint) => written({ units, scale: 8 });
  if (inputs.length === 0 && outputs.length === 0) read.sentence = "A private Zcash payment. Who paid, who got it and how much are hidden, and nobody can look that up.";
  else if (shown > 0n) read.unknowns.push(`${zec(shown)} ZEC went into the hidden part of Zcash. Where it went from there can't be seen.`);
  else if (shown < 0n) read.unknowns.push(`${zec(-shown)} ZEC came out of the hidden part of Zcash. Who sent it can't be seen.`);
  return read;
}

const mempool = "https://mempool.space/api", blockstream = "https://blockstream.info/api", litecoin = "https://litecoinspace.org/api", haskoin = "https://api.blockchain.info/haskoin-store/bch", cypher = "https://api.blockcypher.com/v1/doge/main";
const cashAddress = (address: string): string => (address.startsWith("bitcoincash:") ? address : `bitcoincash:${address}`);

/** Bitcoin and the chains made like it. A transaction there is coins going in and coins coming out. */
export class CashReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  transaction(hash: string, chain: Chain): Promise<ChainRead> {
    const { clock } = this.web;
    if (chain === "btc") return firstOf([() => this.esplora(mempool, hash), () => this.esplora(blockstream, hash)], clock);
    if (chain === "ltc") return this.esplora(litecoin, hash);
    if (chain === "doge") return firstOf([() => this.blockcypher(hash), () => this.blockchair(hash)], clock);
    if (chain === "bch") return firstOf([() => this.bigFan(hash), () => this.haskoin(hash)], clock);
    return firstOf([() => this.zcash(hash), () => this.zecblock(hash)], clock);
  }

  /** "Not found" is what a service means by 404 here. */
  private page(address: string): Promise<Json> {
    return this.web.get(address).catch((error: unknown) => (isRefused(error, 400, 404, 422) ? notFound() : Promise.reject(error as Error)));
  }

  // Sources

  private async esplora(base: string, hash: string): Promise<ChainRead> {
    const tx = await this.page(`${base}/tx/${hash}`), coin = (row: Said): Coin => ({ owner: textAt(row, "scriptpubkey_address"), units: unitsAt(row, "value") ?? 0n });
    return readCoins(listAt(tx, "vin").map((row) => coin(dig(row, "prevout"))), listAt(tx, "vout").map(coin), { fee: unitsAt(tx, "fee"), date: timeAt(tx, "status.block_time"), isMined: dig(tx, "status.confirmed") === true });
  }

  private async blockcypher(hash: string): Promise<ChainRead> {
    const tx = await this.page(`${cypher}/txs/${hash}?limit=50&includeHex=false`), ins = listAt(tx, "inputs"), outs = listAt(tx, "outputs");
    if ((wholeAt(tx, "vin_sz") ?? 0) > ins.length || (wholeAt(tx, "vout_sz") ?? 0) > outs.length) return noAnswer();
    const coin = (field: string) => (row: Json): Coin => ({ owner: textAt(row, "addresses.0"), units: unitsAt(row, field) ?? 0n });
    return readCoins(ins.map(coin("output_value")), outs.map(coin("value")), { fee: unitsAt(tx, "fees"), date: dateAt(tx, "confirmed"), isMined: (wholeAt(tx, "confirmations") ?? 0) > 0 });
  }

  private async blockchair(hash: string): Promise<ChainRead> {
    const tx = dig(await this.page(`https://api.blockchair.com/dogecoin/dashboards/transaction/${hash}`), `data.${hash}`), facts = dig(tx, "transaction") ?? notFound();
    const coin = (row: Json): Coin => ({ owner: textAt(row, "recipient"), units: unitsAt(row, "value") ?? 0n }), time = textAt(facts, "time");
    // "2026-12-20 04:36:58", in UTC.
    const date = time === null ? null : dateAt(`${time.replace(" ", "T")}Z`);
    return readCoins(rows(tx, "inputs").map(coin), rows(tx, "outputs").map(coin), { fee: unitsAt(facts, "fee"), date, isMined: (wholeAt(facts, "block_id") ?? -1) > 0 });
  }

  private async haskoin(hash: string): Promise<ChainRead> {
    const tx = await this.page(`${haskoin}/transaction/${hash}`), coin = (row: Json): Coin => ({ owner: textAt(row, "address"), units: unitsAt(row, "value") ?? 0n });
    if (dig(tx, "deleted") === true) return noAnswer();
    return readCoins(listAt(tx, "inputs").map(coin), listAt(tx, "outputs").map(coin), { fee: unitsAt(tx, "fee"), date: timeAt(tx, "time"), isMined: dig(tx, "block.height") !== undefined });
  }

  private async bigFan(hash: string): Promise<ChainRead> {
    const tx = await this.page(`https://rest1.biggestfan.net/v2/transaction/details/${hash}`), units = (row: Said, path: string) => satoshis(fractionAt(row, path));
    return readCoins(
      listAt(tx, "vin").map((row) => ({ owner: textAt(row, "cashAddress"), units: units(row, "value") })), listAt(tx, "vout").map((row) => ({ owner: textAt(row, "scriptPubKey.cashAddrs.0"), units: units(row, "value") })),
      { fee: dig(tx, "fees") === undefined ? null : units(tx, "fees"), date: timeAt(tx, "blocktime"), isMined: (wholeAt(tx, "confirmations") ?? 0) > 0 },
    );
  }

  private async zcash(hash: string): Promise<ChainRead> {
    const tx = await this.page(`https://mainnet.zcashexplorer.app/api/v1/tx/${hash}`), coin = (row: Json): Coin => ({ owner: textAt(row, "address"), units: unitsAt(row, "value_zat") ?? 0n });
    const ins = listAt(tx, "transparent_in").map(coin), outs = listAt(tx, "transparent_out").map(coin);
    return withHidden(readCoins(ins, outs, { fee: unitsAt(tx, "fee_zat"), date: timeAt(tx, "time"), isMined: textAt(tx, "status") === "confirmed" }), ins, outs);
  }

  private async zecblock(hash: string): Promise<ChainRead> {
    const tx = dig(await this.page(`https://api.zecblock.com/v1/transactions/${hash}`), "data"), coin = (row: Json): Coin => ({ owner: textAt(row, "address"), units: unitsAt(row, "valueZat") ?? unitsAt(row, "value") ?? 0n });
    const ins = listAt(tx, "inputs").map(coin), outs = listAt(tx, "outputs").map(coin);
    return withHidden(readCoins(ins, outs, { fee: unitsAt(tx, "feeZat"), date: timeAt(tx, "blockTime"), isMined: textAt(tx, "status") === "confirmed" }), ins, outs);
  }

  // An address

  async place(address: string, chain: Chain): Promise<ChainPlace> {
    const { units, count } = await this.balance(address, chain);
    if (units === null) return noAnswer();
    return { holdings: units > 0n ? [{ asset: "", units }] : [], isContract: false, isNew: count === 0 && units === 0n };
  }

  private async balance(address: string, chain: Chain): Promise<{ units: bigint | null; count: number | null }> {
    if (chain === "btc") return firstOf([() => this.esploraBalance(mempool, address), () => this.esploraBalance(blockstream, address)], this.web.clock);
    if (chain === "ltc") return this.esploraBalance(litecoin, address);
    if (chain === "doge") {
      const row = await this.page(`${cypher}/addrs/${address}/balance`);
      return { units: unitsAt(row, "final_balance"), count: wholeAt(row, "final_n_tx") };
    }
    if (chain === "bch") {
      const row = await this.page(`${haskoin}/address/${cashAddress(address)}/balance`);
      return { units: (unitsAt(row, "confirmed") ?? 0n) + (unitsAt(row, "unconfirmed") ?? 0n), count: wholeAt(row, "txs") };
    }
    const row = await this.page(`https://mainnet.zcashexplorer.app/api/v1/address/${address}`);
    return { units: unitsAt(row, "balance_zat"), count: unitsAt(row, "received_zat") === 0n ? 0 : null };
  }

  private async esploraBalance(base: string, address: string): Promise<{ units: bigint | null; count: number | null }> {
    const row = await this.page(`${base}/address/${address}`);
    const sum = (part: string) => { const [funded, spent] = [unitsAt(row, `${part}.funded_txo_sum`), unitsAt(row, `${part}.spent_txo_sum`)]; return funded === null || spent === null ? null : funded - spent; };
    return { units: (sum("chain_stats") ?? noAnswer()) + (sum("mempool_stats") ?? 0n), count: (wholeAt(row, "chain_stats.tx_count") ?? 0) + (wholeAt(row, "mempool_stats.tx_count") ?? 0) };
  }

  async latest(address: string, chain: Chain, count: number): Promise<string[]> {
    const from = async (page: string, path: string, field: string) => rows(await this.page(page), path).flatMap((row) => textAt(row, field) ?? []);
    if (chain === "btc" || chain === "ltc") return (await from(`${chain === "btc" ? mempool : litecoin}/address/${address}/txs`, "", "txid")).slice(0, count);
    if (chain === "doge") return unique(await from(`${cypher}/addrs/${address}?limit=${count * 2}`, "txrefs", "tx_hash"), count);
    if (chain === "bch") return from(`${haskoin}/address/${cashAddress(address)}/transactions?limit=${count}`, "", "txid");
    return (await from(`https://api.zecblock.com/v1/addresses/${address}`, "data.transactions", "txid")).slice(0, count);
  }
}

// Cardano

const koios = "https://api.koios.rest/api/v1";
const tokenName = (name: string): string | null => {
  const bytes = bytesOf(name), start = bytes?.findIndex((one) => ![0, 0x0d, 0xe1, 0x40].includes(one)) ?? -1;
  return foreignSymbol(decoded(bytes && start >= 0 ? bytes.subarray(start) : null));
};

export class CardanoReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  async transaction(hash: string): Promise<ChainRead> {
    const ask = { _tx_hashes: [hash], _inputs: true, _metadata: false, _assets: true, _withdrawals: false, _certs: false, _scripts: false, _bytecode: false };
    const tx = rows(await this.web.post(`${koios}/tx_info`, ask, { timeout: 12_000 }))[0] ?? notFound(), ins = listAt(tx, "inputs"), outs = listAt(tx, "outputs");
    const read = new ChainRead({ date: timeAt(tx, "tx_timestamp"), isCash: true, fee: unitsAt(tx, "fee") });
    // One wallet has many addresses there, held together by one staking key.
    const faces = new Map<string, string>(), keyOf = (row: Json) => textAt(row, "stake_addr") ?? textAt(row, "payment_addr.bech32");
    for (const [some, sign] of [[ins, -1n], [outs, 1n]] as const) {
      for (const row of some) {
        const address = textAt(row, "payment_addr.bech32"), key = keyOf(row);
        if (address === null || key === null) continue;
        const owner = faces.get(key) ?? address, units = unitsAt(row, "value");
        faces.set(key, owner);
        if (units !== null) read.changes.push({ owner, asset: "", units: units * sign });
        for (const token of rows(row, "asset_list")) {
          const policy = textAt(token, "policy_id"), held = unitsAt(token, "quantity"), name = textAt(token, "asset_name") ?? "";
          if (policy === null || held === null) continue;
          read.tokens.set(policy + name, { symbol: tokenName(name), decimals: wholeAt(token, "decimals") });
          read.changes.push({ owner, asset: policy + name, units: held * sign });
        }
      }
    }
    read.changes = read.net;
    // The one who paid the fee is the one whose ADA does not add up without it.
    const spenders = new Set(ins.flatMap((row) => faces.get(keyOf(row) ?? "") ?? []));
    const payer = read.changes.filter((one) => one.asset === "" && one.units < 0n && spenders.has(one.owner)).reduce<(typeof read.changes)[number] | null>((least, one) => (least && least.units <= one.units ? least : one), null);
    if (payer) {
      read.sender = payer.owner;
      read.changes = read.changes.map((one) => (one === payer ? { ...one, units: one.units + (read.fee ?? 0n) } : one)).filter((one) => one.units !== 0n);
    }
    return read;
  }

  async place(address: string): Promise<ChainPlace> {
    const [info, tokens] = await Promise.all([this.web.post(`${koios}/address_info?select=address,balance,script_address`, { _addresses: [address] }), orNull(this.web.post(`${koios}/address_assets`, { _addresses: [address] }))]);
    if (!Array.isArray(info)) return noAnswer();
    const [row] = info, units = unitsAt(row, "balance") ?? 0n, isScript = dig(row, "script_address");
    if (row === undefined) return { holdings: [], isContract: null, isNew: true };
    const holdings: Holding[] = units > 0n ? [{ asset: "", units }] : [];
    for (const token of rows(tokens ?? undefined).slice(0, 20)) {
      const policy = textAt(token, "policy_id"), held = unitsAt(token, "quantity"), name = textAt(token, "asset_name") ?? "";
      if (policy !== null && held !== null) holdings.push({ asset: policy + name, units: held, token: { symbol: foreignSymbol(decoded(bytesOf(name))), decimals: wholeAt(token, "decimals") } });
    }
    return { holdings, isContract: typeof isScript === "boolean" ? isScript : null, isNew: false };
  }

  async latest(address: string, _: Chain, count: number): Promise<string[]> {
    return rows(await this.web.post(`${koios}/address_txs?order=block_height.desc&limit=${count}`, { _addresses: [address] })).flatMap((row) => textAt(row, "tx_hash") ?? []);
  }
}
