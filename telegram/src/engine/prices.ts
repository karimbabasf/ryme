import { days, hours, type Clock } from "./clock";
import type { CoinEntry } from "./coins";
import { get, type Http, NoAnswer, post, retrying, Unreadable } from "./http";
import { at, isObject, type Json, list, num, number, text, tryParse } from "./json";

/** A Hyperliquid market right now. No key, no account. */
export interface Market {
  readonly price: number;
  readonly dayAgo: number;
}

export const changeOf = ({ price, dayAgo }: Market): number | null => (dayAgo > 0 ? price / dayAgo - 1 : null);

export interface Point {
  readonly time: number;
  readonly price: number;
}

/** How far back, and the candle that gives a phone-width chart 60 to 365 points. */
export const spans = {
  "1H": [hours(1), "1m"],
  "1D": [days(1), "15m"],
  "1W": [days(7), "1h"],
  "1M": [days(30), "4h"],
  "1Y": [days(365), "1d"],
} as const;
export type Span = keyof typeof spans;

export class Hyperliquid {
  private readonly http: Http;
  private readonly clock: Clock;

  constructor(http: Http, clock: Clock) {
    this.http = http;
    this.clock = clock;
  }

  /** Every live market by name. Delisted ones keep a stale price, so they are left out. */
  async markets(patience?: number): Promise<Map<string, Market>> {
    const pair = list(await this.ask({ type: "metaAndAssetCtxs" }, patience)), names = list(at(pair?.[0], "universe")), figures = list(pair?.[1]);
    if (pair?.length !== 2 || !names || names.length !== figures?.length) throw new Unreadable();
    return new Map(
      names.flatMap((row, index) => {
        const name = text(at(row, "name")), price = number(at(figures[index], "markPx"));
        if (at(row, "isDelisted") === true || name === null || price === null || price <= 0) return [];
        return [[name, { price, dayAgo: number(at(figures[index], "prevDayPx")) ?? 0 }] as const];
      }),
    );
  }

  /** Closing prices, oldest first, in dollars per coin. */
  async chart(coin: CoinEntry, span: Span): Promise<Point[]> {
    if (!coin.market) return [];
    const now = this.clock.now(), [back, interval] = spans[span];
    const rows = list(await this.ask({ type: "candleSnapshot", req: { coin: coin.market, interval, startTime: num(now - back), endTime: num(now) } }));
    if (!rows) throw new Unreadable();
    return rows.map((row) => {
      const time = number(at(row, "t")), close = number(at(row, "c"));
      if (time === null || close === null || close <= 0) throw new Unreadable();
      return { time, price: close / (coin.marketUnits ?? 1) };
    });
  }

  /** With `patience` it is asked once and given that long. */
  private ask(body: Json, patience?: number): Promise<Json> {
    const once = async () => {
      const answer = await post(this.http, "https://api.hyperliquid.xyz/info", body, patience);
      if (answer.status === 429) throw new NoAnswer();
      const read = answer.status === 200 ? tryParse(answer.body) : undefined;
      if (read === undefined) throw new Unreadable();
      return read;
    };
    return patience === undefined ? retrying(this.clock, once) : once();
  }
}

const candle: Record<Span, number> = { "1H": 1, "1D": 15, "1W": 60, "1M": 240, "1Y": 1440 };

/** What a dollar coin trades at for real dollars. No key, no account. Hyperliquid has no market for these. */
export class Kraken {
  private readonly http: Http;
  private readonly clock: Clock;

  constructor(http: Http, clock: Clock) {
    this.http = http;
    this.clock = clock;
  }

  /** Closing prices, oldest first. */
  async chart(pair: string, span: Span): Promise<Point[]> {
    const rows = await retrying(this.clock, () => this.candles(pair, candle[span], spans[span][0]));
    return rows.map(({ time, close }) => ({ time, price: close }));
  }

  /** Over the past 24 hours, as a fraction to a hundredth of a percent: less than that is not up or down. */
  async day(pair: string, patience: number): Promise<number> {
    const rows = await this.candles(pair, 60, days(1), patience);
    const { open } = rows[0]!, { close } = rows.at(-1)!;
    // Further from a dollar than that it is more likely a slip than a price, and it would bend the whole balance's day.
    if ([open, close].some((price) => price < 0.5 || price > 2)) throw new Unreadable();
    return Math.round((close / open - 1) * 10_000) / 10_000;
  }

  private async candles(pair: string, interval: number, back: number, patience?: number): Promise<{ time: number; open: number; close: number }[]> {
    const since = Math.floor((this.clock.now() - back) / 1000);
    const answer = await get(this.http, `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${interval}&since=${since}`, patience);
    if (answer.status === 429) throw new NoAnswer();
    // The rows come under Kraken's own name for the pair, next to "last".
    const result = at(answer.status === 200 ? tryParse(answer.body) : undefined, "result");
    const rows = Object.entries(isObject(result) ? result : {}).flatMap(([name, one]) => (name === "last" ? [] : (list(one) ?? [])));
    if (rows.length === 0) throw new Unreadable();
    return rows.map((row) => {
      const [time, open, , , close] = (list(row) ?? []).map(number);
      if (!time || !open || !close || open < 0 || close < 0) throw new Unreadable();
      return { time: time * 1000, open, close };
    });
  }
}
