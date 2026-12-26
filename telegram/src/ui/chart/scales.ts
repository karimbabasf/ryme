// After CandleKit 0.2.0 by Lalana (MIT License), github.com/LalanaChami/CandleKit, as in the iPhone app (Viewport, PriceScale and TimeScale.swift).
import { type Candle, type CandleSpan, spanSeconds } from "../../agent/contract";
import { intl } from "../i18n/locale";

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/**
 * The part of the candles that is in sight. Candle `i` takes the place from `i` to `i + 1`, so a night or a weekend without trades leaves no hole.
 * `edge` is the place at the right edge, between two whole numbers while it is dragged, and `spacing` how wide one candle is, in points.
 */
export interface Viewport {
  readonly edge: number;
  readonly spacing: number;
}

export const zooms = { least: 2, most: 24 } as const;
/** About 60 candles on a phone. */
const usual = 5;
/** Empty places after the newest candle. */
const ahead = 4;

export const latest = (count: number, spacing = usual): Viewport => ({ edge: count + ahead, spacing });
export const leftOf = ({ edge, spacing }: Viewport, width: number): number => edge - width / spacing;
export const placeAt = ({ edge, spacing }: Viewport, x: number, width: number): number => edge - (width - x) / spacing;
export const xOf = ({ edge, spacing }: Viewport, place: number, width: number): number => width - (edge - place) * spacing;
export const middleOf = (view: Viewport, candle: number, width: number): number => xOf(view, candle + 0.5, width);

/** The candle under a finger. Null without any. */
export function candleAt(view: Viewport, x: number, width: number, count: number): number | null {
  const raw = Math.floor(placeAt(view, x, width));
  return count > 0 && Number.isFinite(raw) ? clamp(raw, 0, count - 1) : null;
}
/** From the first candle that is at least partly in sight to the one after the last. */
export function inSight(view: Viewport, width: number, count: number): readonly [number, number] {
  if (count <= 0 || view.spacing <= 0 || width <= 0 || !Number.isFinite(view.edge)) return [0, 0];
  const first = clamp(Math.floor(leftOf(view, width)), 0, count);
  return [first, Math.max(first, clamp(Math.ceil(view.edge), 0, count))];
}
/** To the right shows older candles. */
export const panned = (view: Viewport, by: number): Viewport => (Number.isFinite(by) ? { ...view, edge: view.edge - by / view.spacing } : view);
/** The place under the fingers stays under them. */
export function zoomed(view: Viewport, scale: number, x: number, width: number): Viewport {
  if (!Number.isFinite(scale) || scale <= 0) return view;
  const spacing = clamp(view.spacing * scale, zooms.least, zooms.most);
  return { edge: placeAt(view, x, width) + (width - x) / spacing, spacing };
}
/** How far the right edge may go: half a page past the newest, and half a page before the oldest. */
export function limitsOf({ spacing }: Viewport, count: number, width: number): readonly [number, number] {
  const half = width / spacing / 2;
  return [Math.min(count, half), Math.max(count + ahead, count + half / 2)];
}
export function kept(view: Viewport, count: number, width: number): Viewport {
  if (width <= 0) return view;
  const edge = clamp(view.edge, ...limitsOf(view, count, width));
  return edge === view.edge ? view : { ...view, edge };
}

// Prices, from bottom to top

export type Range = readonly [low: number, high: number];

export const yOf = ([low, high]: Range, height: number, price: number): number => (high > low ? height - ((price - low) / (high - low)) * height : height / 2);
export const priceAt = ([low, high]: Range, height: number, y: number): number => low + (height > 0 ? (height - y) / height : 0) * (high - low);

/** From the lowest low to the highest high in sight, with some air. Marks that are near come into it too. One far away does not, or it would press the candles flat. */
export function fitting(candles: readonly Candle[], [from, to]: readonly [number, number], marks: readonly number[] = []): Range | null {
  let low = Infinity, high = -Infinity;
  for (let i = Math.max(0, from); i < Math.min(to, candles.length); i += 1) {
    low = Math.min(low, candles[i]!.low);
    high = Math.max(high, candles[i]!.high);
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  const size = high - low, [near, far] = [low - size, high + size];
  for (const mark of marks) {
    if (mark <= near || mark >= far) continue;
    low = Math.min(low, mark);
    high = Math.max(high, mark);
  }
  // A coin that stands still is a line in the middle, and not a storm.
  const extra = high > low ? Math.max((high - low) * 0.08, high * 0.0002) : Math.max(Math.abs(high) * 0.01, Number.MIN_VALUE);
  return [low - extra, high + extra];
}

/** Round prices at steps of 1, 2 or 5, and the decimals it takes to tell two of them apart. */
export function priceTicks([low, high]: Range, about: number): { values: number[]; digits: number } {
  const size = high - low;
  if (!(size > 0) || !Number.isFinite(size) || about <= 0) return { values: [], digits: 0 };
  const step = niceStep(size / about), first = Math.ceil(low / step), last = Math.floor(high / step);
  if (first > last || last - first >= 1000) return { values: [], digits: 0 };
  return { values: Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step), digits: digitsFor(step) };
}
function niceStep(rough: number): number {
  const size = 10 ** Math.floor(Math.log10(rough)), rest = rough / size;
  return (rest <= 1 ? 1 : rest <= 2 ? 2 : rest <= 5 ? 5 : 10) * size;
}
// The bit extra takes care of logarithms such as -0.9999999999999999.
const digitsFor = (step: number): number => (step > 0 && Number.isFinite(step) ? clamp(-Math.floor(Math.log10(step) + 1e-9), 0, 12) : 0);
/** Cents from a dollar up, and four digits that mean something below it. */
export function digitsOf(price: number): number {
  const size = Math.abs(price);
  return Number.isFinite(size) && size > 0 && size < 1 ? Math.min(12, -Math.floor(Math.log10(size)) + 3) : 2;
}

// Times

type Unit = "time" | "day" | "month" | "year";
export interface Tick {
  readonly candle: number;
  readonly time: number;
  readonly unit: Unit;
}

const steps = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 72, 96];
/** The smallest even number of candles that keeps two labels this far apart. */
export function strideFor(spacing: number, apart: number): number {
  const needed = apart / spacing;
  for (let factor = 1; factor < 1_000_000; factor *= 10) {
    const step = steps.find((one) => one * factor >= needed);
    if (step) return step * factor;
  }
  return 1;
}

/**
 * Labels sit on whole multiples of the stride, counted from a fixed moment, so they stay with their candle while it is dragged and when older ones come in
 * front. One that starts a new day, month or year says that instead.
 */
export function timeTicks(candles: readonly Candle[], [from, to]: readonly [number, number], spacing: number, span: CandleSpan, apart = 84): Tick[] {
  const first = Math.max(0, from), end = Math.min(to, candles.length);
  if (first >= end) return [];
  const every = strideFor(spacing, apart), seconds = spanSeconds[span], place = Math.round(candles[first]!.time / 1000 / seconds), ticks: Tick[] = [];
  const base: Unit = seconds < 86_400 ? "time" : "day";
  for (let i = first + ((every - (place % every)) % every); i < end; i += every) {
    const { time } = candles[i]!, changed = i >= every ? changeOf(candles[i - every]!.time, time) : base;
    ticks.push({ candle: i, time, unit: changed === "time" ? base : changed });
  }
  return ticks;
}
function changeOf(before: number, after: number): Unit {
  const old = new Date(before), now = new Date(after);
  return old.getFullYear() !== now.getFullYear() ? "year" : old.getMonth() !== now.getMonth() ? "month" : old.getDate() !== now.getDate() ? "day" : "time";
}

/** Made again only when the language changes: the ticks are written every frame. */
let formatsIn = "", formats: Record<Unit, Intl.DateTimeFormat> | null = null;
const formatsOf = (): Record<Unit, Intl.DateTimeFormat> => {
  if (formats && formatsIn === intl()) return formats;
  formatsIn = intl();
  return (formats = {
    time: new Intl.DateTimeFormat(formatsIn, { hour: "numeric", minute: "2-digit" }),
    day: new Intl.DateTimeFormat(formatsIn, { month: "short", day: "numeric" }),
    month: new Intl.DateTimeFormat(formatsIn, { month: "short" }),
    year: new Intl.DateTimeFormat(formatsIn, { year: "numeric" }),
  });
};
export const tickText = ({ unit, time }: Tick): string => formatsOf()[unit].format(time);
