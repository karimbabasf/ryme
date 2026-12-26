import { type Candle, type CandleSource, type CandleSpan, type ChartAsk, type ChartDrawing, spanSeconds } from "../agent/contract";
import { coins } from "./data";

export type Mood = "good" | "slow" | "none" | "old";

/** Between -1 and 1, and always the same for the same number. */
function noise(index: number): number {
  let state = (BigInt(index) * 0x9e3779b97f4a7c15n) & all;
  state ^= state >> 30n;
  state = (state * 0xbf58476d1ce4e5b9n) & all;
  state ^= state >> 27n;
  return Number(state >> 33n) / 2 ** 30 - 1;
}
const all = (1n << 64n) - 1n;

/** Made-up candles that are the same every time, and go back as far as anybody pans. */
export function series(ask: ChartAsk, span: CandleSpan, count: number, before: number | null = null, now = Date.now()): Candle[] {
  const price = coins.find(({ id }) => id === ask.coin)?.price ?? 1, size = spanSeconds[span] * 1000, current = Math.floor(now / size);
  const end = before === null ? current : Math.round(before / size) - 1;
  // As old as Bitcoin on the weekly chart, and no older.
  const first = Math.max(end - count + 1, current - 1400), swing = Math.sqrt(spanSeconds[span] / 3600) * 0.0042;
  const height = (index: number) => {
    const t = index - current;
    return Math.sin(t / 47) * 5 + Math.sin(t / 19 + 1) * 2.6 + Math.sin(t / 7.3) * 1.1 + noise(index) * 0.9 - (Math.sin(1) * 2.6 + noise(current) * 0.9);
  };
  return Array.from({ length: Math.max(0, end - first + 1) }, (_, i) => {
    const index = first + i, open = price * (1 + swing * height(index - 1)), close = price * (1 + swing * height(index));
    return {
      time: index * size, open, close, volume: 80 + 60 * Math.abs(noise(index * 3)),
      high: Math.max(open, close) * (1 + swing * 0.5 * Math.abs(noise(index * 7))), low: Math.min(open, close) * (1 - swing * 0.5 * Math.abs(noise(index * 13))),
    };
  });
}

/** `old` answers for six seconds and then no more. */
export function sampleCandles(mood: Mood, isFast: boolean): CandleSource {
  const start = Date.now();
  return {
    async candles(ask, span, before, count, signal) {
      await new Promise((resolve) => setTimeout(resolve, mood === "slow" ? 30_000 : isFast ? 50 : 500));
      signal?.throwIfAborted();
      if (mood === "none" || (mood === "old" && Date.now() - start > 6_000)) throw new Error("Silent");
      return series(ask, span, count, before);
    },
  };
}

/** One of each kind, at real highs and lows. */
export function drawingsFor(ask: ChartAsk, now = Date.now()): ChartDrawing[] {
  const candles = series(ask, ask.span, 60, null, now), last = candles.at(-1)!;
  const lowest = (some: readonly Candle[]) => some.reduce((a, b) => (b.low < a.low ? b : a)), highest = (some: readonly Candle[]) => some.reduce((a, b) => (b.high > a.high ? b : a));
  const low = lowest(candles), high = highest(candles.slice(0, -14)), later = lowest(candles.slice(-24)), size = high.high - low.low;
  return [
    { id: "d1", shape: { kind: "zone", low: low.low, high: low.low + size * 0.14 }, label: "Buyers stepped in", reason: "It turned around here twice in three days." },
    { id: "d2", shape: { kind: "level", price: high.high }, label: "Last top", reason: "Sellers have been waiting at this price." },
    { id: "d3", shape: { kind: "line", from: { time: low.time, price: low.low }, to: { time: later.time, price: later.low } }, label: "Higher lows", reason: "Every dip since ended higher than the one before." },
    { id: "d4", shape: { kind: "marker", at: { time: high.time, price: high.high } }, label: "Rejected", reason: "A long wick: it got there and was sold at once." },
    { id: "d5", shape: { kind: "plan", isLong: true, entry: last.close, stop: last.close - size * 0.25, target: last.close + size * 0.5 }, label: "Two to one", reason: "Risks one part to win two. Out at the red line, whatever happens." },
  ];
}
