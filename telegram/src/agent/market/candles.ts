import { coin as coinBy } from "../../engine/coins";
import { called } from "../../engine/http";
import { num as number, type Json } from "../../engine/json";
import { dig, fractionAt, numberAt, rows, type Said, saidTime, textAt } from "../chains/json";
import { foreignLine, foreignSymbol } from "../chains/foreign";
import { type Candle, type CandleSource, type CandleSpan, type ChartAsk, spanSeconds } from "../contract";
import { count as lengthOf, trimmed } from "../pattern";
import { toNumber } from "../num";
import { isRefused, type Web } from "../web";

/** `unknownCoin`: nobody lists it. `noAnswer`: it is listed, and nobody answered. */
export class CandleTrouble extends Error {
  readonly kind: "unknownCoin" | "noAnswer";
  constructor(kind: CandleTrouble["kind"]) {
    super(kind);
    this.name = "CandleTrouble";
    this.kind = kind;
  }
}
const unknown = (): never => { throw new CandleTrouble("unknownCoin"); };
const silent = (): never => { throw new CandleTrouble("noAnswer"); };

/** Rows that could not be a candle are left out: a high below the low would draw nonsense, and so would a time or a price without end. `time` in seconds. */
function candle(time: number | null, [open, high, low, close, volume]: readonly (number | null)[], units = 1): Candle[] {
  const at = saidTime(time);
  if (at === null || open == null || high == null || low == null || close == null || low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || high >= 1e15) return [];
  return [{ time: at, open: open / units, high: high / units, low: low / units, close: close / units, volume: (volume != null && volume > 0 && volume < 1e24 ? volume : 0) * units }];
}
/** Of a row that is a list: where the time stands, then open, high, low, close and volume. */
const listed = (row: Json, time: number, places: readonly number[], units = 1): Candle[] => candle(numberAt(row, String(time)), places.map((one) => numberAt(row, String(one))), units);

const info = "https://api.hyperliquid.xyz/info";
/** Where a small coin trades most. Anybody can make a coin with any name, so one with hardly any money in it is nobody's answer. */
export interface Pool {
  readonly chain: string;
  readonly address: string;
  readonly token: string;
  readonly symbol: string;
  readonly name: string;
  readonly price: number;
  readonly dayChange: number | null;
  readonly depth: number;
  /** Pools under the same name that belong to another coin. */
  readonly twins: number;
}
const leastDepth = 50_000;
const places: ReadonlyMap<string, string> = new Map(Object.entries({
  ethereum: "eth", base: "base", arbitrum: "arbitrum", optimism: "optimism", polygon: "polygon_pos", bsc: "bsc", avalanche: "avax", solana: "solana", near: "near", ton: "ton", sui: "sui-network", aptos: "aptos", tron: "tron",
  hyperliquid: "hyperliquid", cardano: "cardano",
}));
/** Everything but letters and digits is spelled out, so it stays one word of a link. */
export const oneWord = (text: string): string => encodeURIComponent(text).replace(/[-_.!~*'()]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** Candles from whoever has them: Hyperliquid first, Kraken and Coinbase for what it lacks or has forgotten, and the pools themselves for small coins. */
export class Candles implements CandleSource {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }
  private get now(): number {
    return this.web.clock.now();
  }

  async candles(ask: ChartAsk, span: CandleSpan, before: number | null, most: number, signal?: AbortSignal): Promise<readonly Candle[]> {
    const count = Math.min(Math.max(most, 1), 1000), end = before ?? this.now, coin = (ask.coin === null ? undefined : coinBy(ask.coin)) ?? coinBy(ask.symbol.toUpperCase()), asks: (() => Promise<Candle[]>)[] = [];
    if (coin?.dollarPair !== undefined) asks.push(() => this.kraken(coin.dollarPair!, span, end, count), () => this.coinbase(coin.symbol, span, end, count));
    else if (coin?.market !== undefined) {
      asks.push(() => this.hyperliquid(coin.market!, coin.marketUnits ?? 1, span, end, count), () => this.kraken(krakenPair(coin.symbol), span, end, count), () => this.coinbase(coin.symbol, span, end, count));
    } else {
      asks.push(async () => { const found = (await this.market(ask.symbol)) ?? unknown(); return this.hyperliquid(found.name, found.units, span, end, count); }, () => this.inPool(ask.symbol, span, end, count));
    }
    let isUnknown = true;
    for (const one of asks) {
      called(signal);
      try {
        const found = (await one()).filter((row) => row.time < end).slice(-count);
        called(signal);
        if (found.length > 0) return found;
      } catch (error) {
        called(signal);
        if (!(error instanceof CandleTrouble && error.kind === "unknownCoin")) isUnknown = false;
      }
    }
    return isUnknown ? unknown() : silent();
  }

  // Hyperliquid

  /** The market for a coin that isn't one of the app's, such as HYPE, or kBONK for BONK. */
  async market(symbol: string): Promise<{ name: string; units: number } | null> {
    if (!/^[A-Za-z0-9]{1,15}$/.test(symbol)) return null;
    const found = dig(await this.web.post(info, { type: "meta" }, { keep: 3_600_000 }), "universe"), wanted = symbol.toLowerCase();
    if (!Array.isArray(found)) return silent();
    const live = found.flatMap((row) => (dig(row, "isDelisted") === true ? [] : (textAt(row, "name") ?? []))), own = live.find((name) => name.toLowerCase() === wanted);
    if (own !== undefined) return { name: own, units: own.startsWith("k") ? 1000 : 1 };
    const thousand = live.find((name) => name.startsWith("k") && name.slice(1).toLowerCase() === wanted);
    return thousand === undefined ? null : { name: thousand, units: 1000 };
  }

  private async hyperliquid(market: string, units: number, span: CandleSpan, end: number, count: number): Promise<Candle[]> {
    const req = { coin: market, interval: span.toLowerCase(), startTime: number(Math.round(end - spanSeconds[span] * 1000 * (count + 1))), endTime: number(Math.round(end)) };
    const found = await this.web.post(info, { type: "candleSnapshot", req }, { keep: 15_000 });
    if (!Array.isArray(found)) return silent();
    return found.flatMap((row) => { const time = numberAt(row, "t"); return candle(time === null ? null : time / 1000, ["o", "h", "l", "c", "v"].map((field) => numberAt(row, field)), units); });
  }

  // Kraken and Coinbase

  /** Kraken keeps the last 720 of each and nothing older. */
  private async kraken(pair: string, span: CandleSpan, end: number, count: number): Promise<Candle[]> {
    const length = spanSeconds[span];
    if ((this.now - end) / 1000 >= length * (720 - count)) return unknown();
    const since = Math.floor(end / 1000 - length * (count + 1)), answer = await this.web.get(`https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${length / 60}&since=${since}`, { keep: 15_000 });
    if (textAt(answer, "error.0")?.includes("Unknown asset pair")) return unknown();
    const result = dig(answer, "result"), found = Object.entries((typeof result === "object" && result) || {}).find(([name]) => name !== "last")?.[1] as Said;
    return Array.isArray(found) ? found.flatMap((row) => listed(row, 0, [1, 2, 3, 4, 6])) : silent();
  }

  /** Goes back to 2015. It has no candles of four hours or a week, so those are put together from smaller ones. */
  private async coinbase(symbol: string, span: CandleSpan, end: number, count: number): Promise<Candle[]> {
    const [step, whole] = ({ "15m": [900, 1], "1H": [3600, 1], "4H": [3600, 4], "1D": [86_400, 1], "1W": [86_400, 7] } as const)[span], pages: Candle[][] = [];
    let until = end / 1000;
    for (let page = 0; page < Math.min(8, Math.floor((count * whole + 299) / 300)); page += 1) {
      const from = until - step * 300;
      const answer = await this.web.get(`https://api.exchange.coinbase.com/products/${symbol}-USD/candles?granularity=${step}&start=${Math.floor(from)}&end=${Math.floor(until)}`, { keep: 15_000 })
        .catch((error: unknown) => (isRefused(error, 404) ? unknown() : Promise.reject(error as Error)));
      if (!Array.isArray(answer)) return silent();
      pages.push(answer.flatMap((row) => listed(row, 0, [3, 2, 1, 4, 5])));
      if (answer.length < 250) break;
      until = from;
    }
    return joined(pages.flat(), span);
  }

  // Small coins

  async pool(symbol: string): Promise<Pool | null> {
    const wanted = trimmed(symbol, (sign) => sign === "$" || sign === " "), isContract = lengthOf(wanted) > 25;
    if (!/^[\p{L}\p{N}_\-.:]{1,80}$/u.test(wanted)) return null;
    const is = (one: string) => one.toLowerCase() === wanted.toLowerCase(), page = isContract ? `tokens/${oneWord(wanted)}` : `search?q=${oneWord(wanted)}`;
    const found = rows(await this.web.get(`https://api.dexscreener.com/latest/dex/${page}`, { keep: 30_000 }), "pairs").flatMap((row): Pool[] => {
      const chain = textAt(row, "chainId"), address = textAt(row, "pairAddress"), token = textAt(row, "baseToken.address"), ticker = foreignSymbol(textAt(row, "baseToken.symbol")), price = fractionAt(row, "priceUsd"), depth = numberAt(row, "liquidity.usd");
      if (chain === null || address === null || token === null || ticker === null || !price || price.n <= 0n || depth === null || !is(isContract ? token : ticker)) return [];
      const change = numberAt(row, "priceChange.h24");
      return [{ chain, address, token, symbol: ticker, name: foreignLine(textAt(row, "baseToken.name"), 24) ?? ticker, price: toNumber(price), dayChange: change === null ? null : change / 100, depth, twins: 0 }];
    });
    const best = found.reduce<Pool | null>((most, one) => (most && most.depth >= one.depth ? most : one), null);
    if (!best || best.depth < leastDepth) return null;
    return { ...best, twins: new Set(found.filter((one) => one.token !== best.token && one.depth >= leastDepth).map((one) => one.token)).size };
  }

  private async inPool(symbol: string, span: CandleSpan, end: number, count: number): Promise<Candle[]> {
    const pool = (await this.pool(symbol)) ?? unknown(), place = places.get(pool.chain);
    if (place === undefined || !/^[0-9A-Za-z_\-:]{20,90}$/.test(pool.address)) return unknown();
    const [unit, several, whole] = ({ "15m": ["minute", 15, 1], "1H": ["hour", 1, 1], "4H": ["hour", 4, 1], "1D": ["day", 1, 1], "1W": ["day", 1, 7] } as const)[span];
    const page = `https://api.geckoterminal.com/api/v2/networks/${place}/pools/${pool.address}/ohlcv/${unit}?aggregate=${several}&limit=${Math.min(1000, count * whole)}&before_timestamp=${Math.floor(end / 1000)}&currency=usd`;
    const found = dig(await this.web.get(page), "data.attributes.ohlcv_list");
    if (!Array.isArray(found)) return silent();
    const candles = found.flatMap((row) => listed(row, 0, [1, 2, 3, 4, 5]));
    return whole === 1 ? candles.sort((a, b) => a.time - b.time) : joined(candles, span);
  }
}

const krakenPair = (symbol: string): string => ({ BTC: "XBTUSD", DOGE: "XDGUSD" })[symbol] ?? `${symbol}USD`;

/** Smaller candles put together into bigger ones, each starting where everybody else's starts: weeks on a Monday. */
export function joined(candles: readonly Candle[], span: CandleSpan): Candle[] {
  const length = spanSeconds[span] * 1000, shift = span === "1W" ? 4 * 86_400_000 : 0, groups = new Map<number, Candle[]>();
  for (const one of candles) {
    const start = Math.floor((one.time - shift) / length) * length + shift;
    const group = groups.get(start);
    if (group) group.push(one);
    else groups.set(start, [one]);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([time, some]) => {
    const part = some.sort((a, b) => a.time - b.time).filter((one, index, all) => one.time !== all[index - 1]?.time);
    const whole = part.reduce((all, one) => ({ ...all, high: Math.max(all.high, one.high), low: Math.min(all.low, one.low), close: one.close, volume: all.volume + one.volume }));
    return { ...whole, time };
  });
}
