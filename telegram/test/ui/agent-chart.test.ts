import { afterEach, describe, expect, it, vi } from "vitest";
import { type Candle, candleSpans, type CandleSource, type CandleSpan, type ChartAsk, type ChartDrawing, spanSeconds } from "../../src/agent/contract";
import { drawingsFor, series } from "../../src/sample/agentCandles";
import { CandleChart, pricesOf } from "../../src/ui/chart/candles";
import { apart, type Box, flattest, marksOf, meets, type Name, placed, shortest } from "../../src/ui/chart/marks";
import { candleAt, digitsOf, fitting, inSight, latest, placeAt, priceTicks, timeTicks, xOf, yOf, zoomed } from "../../src/ui/chart/scales";
import { changeOf } from "../../src/ui/chart/ChartView";
import { until } from "./agent-support";

vi.mock("../../src/ui/glide", async (load) => (await import("./agent-still")).still(load));
vi.mock("../../src/ui/shell", async () => (await import("./agent-still")).quiet());

/** After CandleChartTests and MarksTests.swift. */
const ask: ChartAsk = { coin: "btc", symbol: "BTC", name: "Bitcoin", span: "1H", drawings: [] }, width = 300;

describe("the part that is in sight", () => {
  it("keeps the place under the fingers there", () => {
    let view = latest(300);
    const before = placeAt(view, 90, width);
    view = zoomed(view, 2.3, 90, width);
    expect(placeAt(view, 90, width)).toBeCloseTo(before, 9);
    expect(view.spacing).toBeCloseTo(11.5, 9);
    view = zoomed(view, 100, 90, width);
    expect([view.spacing, zoomed(view, 0.001, 90, width).spacing, zoomed(view, Number.NaN, 90, width)]).toEqual([24, 2, view]);
  });
  it("shows about sixty candles at first", () => {
    const view = latest(300);
    expect([inSight(view, width, 300), candleAt(view, 299, width, 300), candleAt(view, -5000, width, 300), candleAt(view, 5, width, 0)]).toEqual([[244, 300], 299, 0, null]);
  });
  it("has round prices, and a height also where nothing moved", () => {
    expect(priceTicks([94_120, 98_300], 4).values).toEqual([96_000, 98_000]);
    expect([97_412, 0.1432, 0.00001234].map(digitsOf)).toEqual([2, 4, 8]);
    expect(fitting([{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 0 }], [0, 1])).toEqual([0.99, 1.01]);
  });
  it("is not pressed flat by a mark far away", () => {
    const candles = series(ask, "1H", 60), range = fitting(candles, [0, 60])!;
    expect(fitting(candles, [0, 60], [1])).toEqual(range);
    expect(fitting(candles, [0, 60], [range[1] * 1.001])![1]).toBeGreaterThan(range[1]);
  });
  it("keeps a time with its candle when older ones come in front", () => {
    const all = series(ask, "1H", 400), late = all.slice(-100), timesOf = (candles: readonly Candle[], seen: [number, number]) => timeTicks(candles, seen, 5, "1H").map(({ time }) => time);
    expect(timesOf(late, [20, 100])).toEqual(timesOf(all, [320, 400]));
    expect(timesOf(late, [20, 100]).length).toBeGreaterThan(2);
  });
  it("says how much a day moved, and nothing where there is no day", () => {
    const at = (hours: number, close: number): Candle => ({ time: hours * 3_600_000, open: close, high: close, low: close, close, volume: 1 });
    expect([changeOf([at(0, 100), at(24, 110)], "1H"), changeOf([at(0, 100)], "1H"), changeOf([at(0, 100), at(5, 110)], "1H")]).toEqual([expect.closeTo(0.1), null, null]);
  });
});

describe("the chart", () => {
  const shelf = () => {
    const source = { isSilent: false, candles: (async (asked, span, before, count) => {
      if (source.isSilent) throw new Error("Silent");
      return series(asked, span, count, before);
    }) as CandleSource["candles"] };
    return source;
  };
  const charts: (() => void)[] = [];
  const watched = (chart: CandleChart) => {
    vi.stubGlobal("requestAnimationFrame", (run: (now: number) => void) => setTimeout(() => run(performance.now()), 4));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    const stop = chart.watch(() => {});
    charts.push(stop);
    return stop;
  };
  afterEach(() => charts.splice(0).forEach((stop) => stop()));

  it("lets older candles in without a jump", async () => {
    const chart = new CandleChart(ask, shelf());
    chart.fits(width);
    watched(chart);
    await until(() => chart.state.candles.length === 300);
    chart.grab();
    for (let i = 0; i < 60; i += 1) chart.drag(20);
    const middle = candleAt(chart.view, 150, width, 300)!, { time } = chart.state.candles[middle]!;
    await until(() => chart.state.candles.length === 600);
    const { candles } = chart.state;
    expect(candles[candleAt(chart.view, 150, width, 600)!]!.time).toBe(time);
    expect(candles.every((candle, i) => i === 0 || candles[i - 1]!.time < candle.time)).toBe(true);
  });

  it("says so when it can't load, keeps an old one, and never shows one timeframe under the name of another", async () => {
    const source = shelf(), chart = new CandleChart(ask, source), is = (kind: string) => until(() => chart.state.phase.kind === kind);
    source.isSilent = true;
    const first = watched(chart);
    await is("failed");
    source.isSilent = false;
    chart.retry();
    await is("live");
    first();
    charts.length = 0;
    source.isSilent = true;
    watched(chart);
    await is("old");
    expect(chart.state.candles).toHaveLength(300);
    chart.pick("1D");
    await is("failed");
    expect(chart.state.candles).toEqual([]);
  });

  it("settles where it may be after a throw, and goes back with two taps", async () => {
    const chart = new CandleChart(ask, shelf());
    chart.fits(width);
    watched(chart);
    await until(() => chart.state.candles.length === 300);
    chart.grab();
    chart.drag(-900);
    chart.letGo(-4000);
    await until(() => chart.view.edge === Math.max(304, 300 + width / chart.view.spacing / 4));
    chart.zoom(3, 100);
    chart.reset();
    expect(chart.view).toEqual(latest(300));
  });

  it("holds one candle, and takes new drawings in place of the old ones, six at most", () => {
    const chart = new CandleChart(ask, null), one = drawingsFor(ask)[0]!;
    chart.draw(Array.from({ length: 9 }, (_, i) => ({ ...one, id: `${i}` })));
    expect(chart.state.drawings).toHaveLength(6);
    chart.draw([]);
    expect(chart.state.drawings).toEqual([]);
    chart.step(1);
    expect(chart.state.held).toBeNull();
  });
});

describe("the agent's marks", () => {
  const plot = { width: 300, height: 160 }, tall = 19, now = Date.now();
  /** What the chart would work out for this timeframe and this zoom, with everything the sample agent draws. */
  const work = (drawings: readonly ChartDrawing[], span: CandleSpan, spacing = 5, back = 0) => {
    const candles = series(ask, span, 300, null, now), view = { ...latest(300, spacing), edge: 304 - back }, range = fitting(candles, inSight(view, plot.width, 300), drawings.flatMap(pricesOf))!, last = candles.at(-1)!.time;
    const x = (time: number) => xOf(view, 299.5 + (time - last) / 1000 / spanSeconds[span], plot.width), y = (price: number) => yOf(range, plot.height, price);
    return { ...marksOf(drawings, plot, x(last), Math.max(0, x(last) - spacing * 16), x, y), x, y };
  };
  const all = drawingsFor(ask, now), numbers = (placed: readonly { members: readonly number[] }[]) => placed.flatMap(({ members }) => members).sort((a, b) => a - b);

  it("are drawn as they are on their own timeframe", () => {
    const { whole, dots } = work(all, "1H");
    expect([[...whole], dots.map(({ members }) => members)]).toEqual([[0, 1, 2, 4], [[3]]]);
  });

  it.each(["4H", "1D", "1W"] as const)("are never too small to read on %s", (span) => {
    const { whole, dots, x, y } = work(all, span);
    for (const index of whole) {
      const { shape } = all[index]!;
      if (shape.kind === "line") expect(Math.abs(x(shape.from.time) - x(shape.to.time))).toBeGreaterThanOrEqual(shortest);
      if (shape.kind === "plan") expect(Math.abs(y(shape.stop) - y(shape.target))).toBeGreaterThanOrEqual(flattest);
    }
    dots.forEach((dot, i) => dots.slice(i + 1).forEach((other) => expect(Math.abs(dot.x - other.x) >= apart || Math.abs(dot.y - other.y) >= apart).toBe(true)));
    // A line of two days is not a line here.
    if (span !== "4H") expect(whole.has(2)).toBe(false);
  });

  it("never have two names over each other, at any timeframe and zoom, and each number is there once", () => {
    const drawings: ChartDrawing[] = [...all, { id: "x", shape: { kind: "marker", at: { time: now - 7_200_000, price: pricesOf(all[4]!)[0]! } }, label: "Now", reason: "" }];
    for (const span of candleSpans) for (const spacing of [2, 3, 5, 9, 24]) for (const back of [0, 30, 100]) {
      const { whole, dots, x, y } = work(drawings, span, spacing, back);
      const names: Name[] = [
        ...[...whole].sort().map((index) => {
          const { shape } = drawings[index]!;
          return shape.kind === "line" ? { members: [index], x: Math.max(x(shape.from.time), 0) + 8, y: y(shape.from.price) } : { members: [index], x: 8, y: y(pricesOf(drawings[index]!)[0]!) };
        }),
        ...dots.map((dot) => ({ members: dot.members, x: dot.x - 12, y: dot.y - 18, lift: 18 })),
      ];
      const candles = series(ask, span, 60, null, now).map((candle): Box => ({ x: x(candle.time) - 3, y: y(candle.high), width: 6, height: y(candle.low) - y(candle.high) }));
      for (const word of [0, 70]) for (const avoiding of [[], candles]) {
        const found = placed(names, tall, plot, ({ members }) => (members.length === 1 ? tall + word : 8 + 9 * members.length), avoiding);
        found.forEach(({ box }, i) => {
          expect(box.y >= 0 && box.y + box.height <= plot.height && box.x >= 0 && box.x + box.width <= plot.width).toBe(true);
          expect(found.slice(i + 1).some((other) => meets(other.box, box)), `${span} at ${spacing}`).toBe(false);
        });
        expect(numbers(found)).toEqual(numbers(names));
      }
    }
  });

  it("have names that step off the candles, with a line back", () => {
    const name: Name = { members: [0], x: 100, y: 80 }, box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
    const place = (...candles: Box[]) => placed([name], tall, plot, () => tall, candles)[0]!, middle = ({ box }: { box: Box }) => box.y + box.height / 2;
    expect([middle(place()), place().far]).toEqual([80, null]);
    // Its candle ends 10 under the middle and 20 over it: one step down is still on it, one up is free.
    const up = place(box(95, 70, 8, 60)), far = place(box(95, 50, 8, 60));
    expect([middle(up), up.far, Math.abs(middle(far) - 80), far.far]).toEqual([59, 80, 42, 80]);
    // Candles from top to bottom: where it was, as without any. A line back through the candles would cover them too.
    expect(place(box(95, 0, 8, 160))).toEqual(place());
    expect(place(box(95, 70, 20, 60), box(95, 40, 20, 28))).toEqual(place());
    // Under a dot is as near as over it, and never on it.
    const dot = placed([{ ...name, lift: 18 }], tall, plot, () => tall, [box(95, 40, 8, 60)])[0]!;
    expect([middle(dot), dot.far]).toEqual([116, null]);
  });

  it("have no name where they are out of sight", () => {
    const far: ChartDrawing[] = [{ id: "a", shape: { kind: "level", price: 1 }, label: "", reason: "" }, { id: "b", shape: { kind: "marker", at: { time: now - 400 * 86_400_000, price: 97_000 } }, label: "", reason: "" }, { id: "c", shape: { kind: "zone", low: 1, high: 2 }, label: "", reason: "" }];
    const { whole, dots } = work(far, "1H");
    expect([whole.size, dots.length]).toEqual([0, 0]);
  });
});
