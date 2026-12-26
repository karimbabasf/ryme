import { type Json, JsonNumber } from "../../engine/json";
import { dateAt, dig, numberAt, textAt } from "../chains/json";
import { foreignLine } from "../chains/foreign";
import { type Candle, type CandleSpan, type ChartDrawing, type ChartShape, type ChartSpot, spanSeconds } from "../contract";
import { count, front } from "../pattern";
import { percent } from "../say";

interface Level {
  readonly id: string;
  readonly price: number;
  readonly touches: number;
  readonly time: number;
}
interface Swing {
  readonly id: string;
  readonly time: number;
  readonly price: number;
  readonly isHigh: boolean;
}
interface Turn {
  readonly index: number;
  readonly price: number;
  readonly isHigh: boolean;
}

/**
 * What can be said about a chart without looking at it: where it turned, where it was held up, which way it leans. Every point has a name, and the model draws by name, so nothing it draws can
 * sit at a price that never was.
 */
export interface ChartFacts {
  readonly last: number;
  readonly lastTime: number;
  /** From the first candle to the last. */
  readonly change: number;
  readonly high: ChartSpot;
  readonly low: ChartSpot;
  readonly trend: "up" | "down" | "sideways";
  /** The usual size of one candle, as a share of the price. */
  readonly swing: number;
  /** The last few candles against the usual volume. */
  readonly volume: number | null;
  /** The nearest first. */
  readonly supports: readonly Level[];
  readonly resistances: readonly Level[];
  /** The newest first: H1 is the last high, L1 the last low. */
  readonly swings: readonly Swing[];
}

const sum = (all: readonly number[]): number => all.reduce((total, one) => total + one, 0);
const average = (all: readonly number[]): number => sum(all) / all.length;

/** Null with fewer candles than a pattern needs. */
export function chartFacts(candles: readonly Candle[]): ChartFacts | null {
  const opening = candles[0], end = candles.at(-1);
  if (candles.length < 12 || !opening || !end) return null;
  const top = candles.reduce((best, one) => (one.high > best.high ? one : best)), bottom = candles.reduce((best, one) => (one.low < best.low ? one : best));
  const ranges = candles.slice(1).map((one, index) => Math.max(one.high, candles[index]!.close) - Math.min(one.low, candles[index]!.close)), usual = average(ranges.slice(-60));

  const turns = turnsOf(candles, Math.max(2, Math.min(5, Math.floor(candles.length / 24)))), seen = { H: 0, L: 0 };
  const swings = [...turns].reverse().flatMap((turn): Swing[] => {
    const side = turn.isHigh ? "H" : "L";
    seen[side] += 1;
    return seen[side] > 4 ? [] : [{ id: `${side}${seen[side]}`, time: candles[turn.index]!.time, price: turn.price, isHigh: turn.isHigh }];
  });
  const levels = levelsOf(turns, candles, Math.max(usual * 0.75, end.close * 0.0005)), gap = usual * 0.15;
  const named = (side: string, some: readonly Omit<Level, "id">[]): Level[] => some.slice(0, 3).map((one, index) => ({ id: `${side}${index + 1}`, ...one }));
  const volumes = candles.slice(0, -1).map((one) => one.volume), earlier = volumes.slice(0, -5).slice(-60).sort((a, b) => a - b), middle = earlier[Math.floor(earlier.length / 2)] ?? 0;
  return {
    last: end.close, lastTime: end.time, change: end.close / opening.open - 1, high: { time: top.time, price: top.high }, low: { time: bottom.time, price: bottom.low }, trend: trendOf(candles, turns, usual), swing: usual / end.close,
    volume: earlier.length < 20 || middle <= 0 ? null : average(volumes.slice(-5)) / middle, swings,
    supports: named("S", levels.filter((one) => one.price < end.close - gap).sort((a, b) => b.price - a.price)), resistances: named("R", levels.filter((one) => one.price > end.close + gap).sort((a, b) => a.price - b.price)),
  };
}

/** Candles that stick out above or below everything near them. */
function turnsOf(candles: readonly Candle[], reach: number): Turn[] {
  const found: Turn[] = [];
  for (let index = reach; index < candles.length - reach; index += 1) {
    const one = candles[index]!;
    // The first of two equal ones counts, so a flat top is one top.
    const sticksOut = (isOver: (near: Candle) => number) => {
      for (let near = index - reach; near <= index + reach; near += 1) {
        const gap = isOver(candles[near]!);
        if (near !== index && (gap < 0 || (gap === 0 && near < index))) return false;
      }
      return true;
    };
    if (sticksOut((near) => one.high - near.high)) found.push({ index, price: one.high, isHigh: true });
    if (sticksOut((near) => near.low - one.low)) found.push({ index, price: one.low, isHigh: false });
  }
  return found;
}

/** Turns at nearly the same price are one level, and the more there are the more it counts. */
function levelsOf(turns: readonly Turn[], candles: readonly Candle[], width: number): Omit<Level, "id">[] {
  const groups: Turn[][] = [];
  for (const turn of [...turns].sort((a, b) => a.price - b.price)) {
    const group = groups.at(-1);
    if (group && turn.price - group[0]!.price <= width) group.push(turn);
    else groups.push([turn]);
  }
  const ranked = groups.map((group) => {
    // A price that was really reached, and not an average of several.
    const latest = Math.max(...group.map((turn) => turn.index));
    return { row: { price: group[Math.floor(group.length / 2)]!.price, touches: group.length, time: candles[latest]!.time }, weight: group.length + latest / candles.length };
  });
  return ranked.sort((a, b) => b.weight - a.weight).slice(0, 8).map((one) => one.row);
}

function trendOf(candles: readonly Candle[], turns: readonly Turn[], usual: number): ChartFacts["trend"] {
  const over = (length: number) => average(candles.slice(-length).map((one) => one.close)), gap = over(Math.min(20, Math.floor(candles.length / 3))) - over(Math.min(50, Math.floor((candles.length * 2) / 3)));
  const lastTwo = (isHigh: boolean) => turns.filter((turn) => turn.isHigh === isHigh).slice(-2).map((turn) => turn.price);
  const moves = [lastTwo(true), lastTwo(false)].map(([old, now]) => (old === undefined || now === undefined ? 0 : Math.sign(now - old))), climbs = moves.filter((one) => one > 0).length, falls = moves.filter((one) => one < 0).length;
  if (gap > usual * 0.5 && climbs >= falls) return "up";
  return gap < -usual * 0.5 && falls >= climbs ? "down" : "sideways";
}

// For the model

const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const two = (value: number): string => String(value).padStart(2, "0");

/** About 250 tokens. Never the candles themselves. */
export function factsText(facts: ChartFacts, name: string, span: CandleSpan, drawn: readonly ChartDrawing[] = []): string {
  const at = (time: number) => {
    const date = new Date(time), day = `${date.getUTCDate()} ${months[date.getUTCMonth()]}`;
    return spanSeconds[span] < 86_400 ? `${day} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}` : day;
  };
  const list = (some: readonly Level[]) => some.map((one) => `${one.id} ${priceText(one.price)} x${one.touches}`).join(", "), { high, low } = facts;
  return [
    `${name} ${span}, last ${priceText(facts.last)} at ${at(facts.lastTime)} UTC, ${percent(facts.change)} over the chart`,
    `high ${priceText(high.price)} (${at(high.time)}), low ${priceText(low.price)} (${at(low.time)}), trend ${facts.trend}, usual candle ${fixed(facts.swing * 100, 1)}%${facts.volume === null ? "" : `, volume ${fixed(facts.volume, 1)}x usual`}`,
    ...(facts.supports.length > 0 ? [`supports: ${list(facts.supports)}`] : []), ...(facts.resistances.length > 0 ? [`resistances: ${list(facts.resistances)}`] : []),
    ...(facts.swings.length > 0 ? [`turns: ${facts.swings.map((one) => `${one.id} ${priceText(one.price)} ${at(one.time)}`).join(", ")}`] : []), ...(drawn.length > 0 ? [`drawn now: ${drawn.map((one) => one.label).join(", ")}`] : []),
  ].join("\n");
}

/** As on iPhone: exactly between two numbers is the even one, where JavaScript takes the bigger. Such a half has no more than one digit behind the last that is kept. */
function fixed(value: number, places: number): string {
  const up = value.toFixed(places), rest = value.toFixed(places + 30).slice(-30);
  if (!/^50*$/.test(rest) || /[02468]$/.test(up)) return up;
  return value.toFixed(places + 1).slice(0, -1).replace(/\.$/, "");
}

/** Five digits that mean something, for any size of price. */
export function priceText(value: number): string {
  if (!(value > 0)) return "0";
  const places = Math.max(0, Math.min(12, 4 - Number(value.toExponential().split("e")[1]))), text = fixed(value, places);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/** The point a name stands for. */
export function spotOf(facts: ChartFacts, name: string): ChartSpot | null {
  const id = name.toUpperCase();
  if (id === "LAST") return { time: facts.lastTime, price: facts.last };
  if (id === "HIGH") return facts.high;
  if (id === "LOW") return facts.low;
  const found = [...facts.supports, ...facts.resistances, ...facts.swings].find((one) => one.id === id);
  return found ? { time: found.time, price: found.price } : null;
}

// What the model wants to draw

export const mostDrawings = 6;
class Undrawable extends Error {}

/** Turns what the model wants to draw into drawings, or says why not. One bad line does not spoil the others. `dropped` are short reasons for the model. */
export function readDrawings(items: readonly Json[], facts: ChartFacts, candles: readonly Candle[]): { drawings: ChartDrawing[]; dropped: string[] } {
  const drawings: ChartDrawing[] = [], dropped: string[] = [];
  for (const [index, item] of items.entries()) {
    try {
      if (drawings.length >= mostDrawings) throw new Undrawable(`only ${mostDrawings} drawings fit`);
      const shape = shapeOf(item, facts, candles);
      drawings.push({ id: crypto.randomUUID(), shape, label: line(textAt(item, "label"), 24) ?? labels(shape), reason: line(textAt(item, "why") ?? textAt(item, "reason"), 90) ?? "" });
    } catch (error) {
      if (!(error instanceof Undrawable)) throw error;
      dropped.push(`${line(textAt(item, "type"), 12) ?? "item"} ${index + 1}: ${error.message}`);
    }
  }
  return { drawings, dropped };
}

const parts: ReadonlyMap<string, "open" | "high" | "low" | "close"> = new Map([["o", "open"], ["h", "high"], ["l", "low"], ["c", "close"]] as const);

function shapeOf(item: Json, facts: ChartFacts, candles: readonly Candle[]): ChartShape {
  const spot = (field: string): ChartSpot => {
    const said = dig(item, field);
    if (said === undefined) throw new Undrawable(`${field} is missing`);
    if (typeof said === "string") {
      const found = spotOf(facts, said);
      if (!found) throw new Undrawable(`there is no ${line(said, 12) ?? "such point"} on this chart`);
      return found;
    }
    if (typeof said !== "object" || said === null || Array.isArray(said) || said instanceof JsonNumber) throw new Undrawable(`${field} has to be a named point, not a number`);
    // A candle by its time, and one of its four prices.
    const seconds = numberAt(said, "t"), time = seconds === null ? dateAt(said, "t") : seconds * 1000;
    if (time === null) throw new Undrawable(`${field} needs a time`);
    const candle = candles.find((one) => Math.abs(one.time - time) < 1000), part = parts.get(textAt(said, "field") ?? "c");
    if (!candle) throw new Undrawable("no candle starts at that time");
    if (part === undefined) throw new Undrawable("field is o, h, l or c");
    return { time: candle.time, price: candle[part] };
  };
  switch (textAt(item, "type")) {
    case "level": return { kind: "level", price: spot("at").price };
    case "zone": {
      const [a, b] = [spot("from").price, spot("to").price];
      if (a === b) throw new Undrawable("a zone needs two different prices");
      return { kind: "zone", low: Math.min(a, b), high: Math.max(a, b) };
    }
    case "line": {
      const [a, b] = [spot("from"), spot("to")];
      if (a.time === b.time) throw new Undrawable("a line needs two different times");
      return a.time < b.time ? { kind: "line", from: a, to: b } : { kind: "line", from: b, to: a };
    }
    case "marker": return { kind: "marker", at: spot("at") };
    case "plan": {
      const isLong = textAt(item, "side") !== "short", entry = spot("entry").price, stop = spot("stop").price, said = dig(item, "target"), height = facts.high.price - facts.low.price;
      // The one price that may be new: where somebody hopes it goes. Not further than one chart's height past its edge.
      const wish = said instanceof JsonNumber ? (numberAt(said) ?? 0) : null;
      if (wish !== null && (wish <= 0 || wish > facts.high.price + height || wish < facts.low.price - height)) throw new Undrawable("the target is too far off this chart");
      const target = wish ?? spot("target").price;
      if (isLong ? stop >= entry || target <= entry : stop <= entry || target >= entry) throw new Undrawable("stop and target are on the wrong sides of the entry");
      return { kind: "plan", isLong, entry, stop, target };
    }
    default: throw new Undrawable("type is level, zone, line, marker or plan");
  }
}

const labels = (shape: ChartShape): string => (shape.kind === "plan" ? (shape.isLong ? "Buy plan" : "Sell plan") : { level: "Level", zone: "Zone", line: "Trend line", marker: "Turn" }[shape.kind]);

/** Cut at a word, so a label never ends halfway through one. */
function line(text: string | null, most: number): string | null {
  const whole = foreignLine(text, 400);
  if (whole === null || count(whole) <= most) return whole;
  let kept = "";
  for (const word of whole.split(" ")) {
    if (count(kept) + count(word) + 1 > most) break;
    kept += kept === "" ? word : ` ${word}`;
  }
  return kept === "" ? front(whole, most) : kept;
}
