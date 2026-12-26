import { type Candle, type ChartDrawing, type CandleSpan } from "../../agent/contract";
import { intl } from "../i18n/locale";
import type { CandleChart } from "./candles";
import { type Box, type Dot, marksOf, type Name, placed, type Size } from "./marks";
import { digitsOf, inSight, middleOf, priceAt, priceTicks, type Range, tickText, timeTicks, type Viewport, xOf, yOf } from "./scales";

const colors = { up: "#12804a", down: "#d42a1e", ink: "#0b0b0c", dim: "#5d5d61", faint: "#8a8a8f" } as const;
/** The strip with the times. */
const times = 22;

interface Look {
  /** What it lies on, behind the words on the chart. */
  readonly ground: string;
  /** On a card, more than three names would hide the candles. Then the numbers are enough, and "Why" has the names. */
  readonly isBig: boolean;
  /** Of the numbers: a little more with large text, because the prices have so much room and no more. */
  readonly size: number;
}

/** Draws what is in sight and nothing else: candles, what the agent drew, prices on the right and times below. */
export function drawChart(context: CanvasRenderingContext2D, { width, height }: Size, chart: CandleChart, look: Look): void {
  const { candles, held, drawings, shown, axis } = chart.state, plot = { width: width - axis, height: height - times };
  context.clearRect(0, 0, width, height);
  if (plot.width <= 0 || plot.height <= 0 || candles.length === 0) return;
  const pen = new Pen(context, candles, chart.view, chart.prices, plot, axis, look), reveal = chart.reveal;
  const marks = pen.marks(drawings), whole = [...marks.whole].sort((a, b) => a - b);
  let names: Name[] = [];
  pen.inside(() => {
    for (const index of whole) pen.fill(drawings[index]!, reveal);
    pen.candles();
    names = [...whole.map((index) => pen.line(drawings[index]!, index, reveal)), ...marks.dots.map((dot) => pen.dot(dot, reveal))];
  });
  pen.prices();
  pen.times(shown);
  const isHeld = held !== null && held.candle < candles.length;
  // Under the names, or the line of the price runs through their numbers.
  if (!isHeld) pen.last();
  // Off the timeframe they were made on, the marks stand close together, and their names would cover the candles.
  const areShort = shown !== chart.ask.span || (!look.isBig && drawings.length > 3);
  pen.inside(() => pen.write(names, marks.dots, drawings, reveal, areShort));
  if (isHeld) pen.cross(held.candle, held.y);
}

const soft = (reveal: number) => 1 - (1 - reveal) ** 3;

class Pen {
  private readonly c: CanvasRenderingContext2D;
  private readonly all: readonly Candle[];
  private readonly view: Viewport;
  private readonly range: Range;
  private readonly plot: Size;
  private readonly axis: number;
  private readonly look: Look;

  constructor(c: CanvasRenderingContext2D, all: readonly Candle[], view: Viewport, range: Range, plot: Size, axis: number, look: Look) {
    this.c = c;
    this.all = all;
    this.view = view;
    this.range = range;
    this.plot = plot;
    this.axis = axis;
    this.look = look;
  }

  private x = (candle: number) => middleOf(this.view, candle, this.plot.width);
  private y = (price: number) => yOf(this.range, this.plot.height, price);
  /** A time anywhere on the chart, between two candles or past the last one. */
  private at = (time: number): number => {
    const { all, view, plot } = this, first = all[0]!, last = all.at(-1)!;
    if (all.length < 2 || time <= first.time || time >= last.time) {
      const step = all.length > 1 ? (last.time - first.time) / (all.length - 1) : 1000, [place, from] = time <= first.time ? [0, first.time] : [all.length - 1, last.time];
      return xOf(view, place + 0.5 + (time - from) / Math.max(step, 1000), plot.width);
    }
    let low = 0, high = all.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (all[middle]!.time <= time) low = middle;
      else high = middle;
    }
    return xOf(view, low + 0.5 + (time - all[low]!.time) / Math.max(1000, all[high]!.time - all[low]!.time), plot.width);
  };

  inside(draw: () => void): void {
    const { c, plot } = this;
    c.save();
    c.beginPath();
    c.rect(0, 0, plot.width, plot.height);
    c.clip();
    draw();
    c.restore();
  }
  private stroke(points: readonly (readonly [number, number])[], color: string, width = 1): void {
    const { c } = this;
    c.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  private round({ x, y, width, height }: Box, radius: number, color: string): void {
    const { c } = this;
    c.beginPath();
    c.roundRect(x, y, width, height, radius);
    c.fillStyle = color;
    c.fill();
  }
  private font(size: number, weight: 400 | 500 | 600): void {
    this.c.font = `${weight} ${size}px Geist, system-ui, sans-serif`;
  }
  private say(text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left"): void {
    const { c } = this;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = "middle";
    c.fillText(text, x, y + 0.5);
  }

  // Candles

  private get seen(): readonly [number, number] {
    return inSight(this.view, this.plot.width, this.all.length);
  }
  private get body(): number {
    return Math.max(1, Math.min(this.view.spacing * 0.7, this.view.spacing - 1));
  }
  /** Two colors, so two shapes and two lines, however many candles there are. */
  candles(): void {
    const { c, body } = this, [from, to] = this.seen, corner = Math.min(1.5, body / 4);
    for (const isUp of [true, false]) {
      const wicks = new Path2D(), bodies = new Path2D();
      for (let i = from; i < to; i += 1) {
        const { open, close, high, low } = this.all[i]!, x = this.x(i);
        if (close >= open !== isUp) continue;
        const top = this.y(Math.max(open, close)), bottom = this.y(Math.min(open, close));
        wicks.moveTo(x, this.y(high));
        wicks.lineTo(x, this.y(low));
        bodies.roundRect(x - body / 2, top, body, Math.max(1, bottom - top), corner);
      }
      c.strokeStyle = c.fillStyle = isUp ? colors.up : colors.down;
      c.lineWidth = 1;
      c.stroke(wicks);
      c.fill(bodies);
    }
  }
  /** Where the candles in sight are, from high to low, with a little air. */
  private get boxes(): Box[] {
    const [from, to] = this.seen, { body } = this;
    return this.all.slice(from, to).map(({ high, low }, i) => ({ x: this.x(from + i) - body / 2 - 2, y: this.y(high) - 2, width: body + 4, height: this.y(low) - this.y(high) + 4 }));
  }

  // What the agent drew

  marks(drawings: readonly ChartDrawing[]) {
    return marksOf(drawings, this.plot, this.x(this.all.length - 1), this.planStart, this.at, this.y);
  }
  /** A plan belongs to now: it starts a little before the newest candle, and leaves with it. */
  private get planStart(): number {
    return Math.max(0, this.x(this.all.length - 1) - this.view.spacing * 16);
  }

  fill({ shape }: ChartDrawing, reveal: number): void {
    const { c, plot } = this;
    const band = (a: number, b: number, from: number, color: string, strength: number) => {
      const top = this.y(Math.max(a, b));
      c.globalAlpha = strength * reveal;
      c.fillStyle = color;
      c.fillRect(from, top, plot.width - from, Math.max(1, this.y(Math.min(a, b)) - top));
      c.globalAlpha = 1;
    };
    if (shape.kind === "zone") band(shape.low, shape.high, 0, colors.ink, 0.08);
    if (shape.kind !== "plan" || this.planStart >= plot.width) return;
    band(shape.entry, shape.target, this.planStart, colors.up, 0.14);
    band(shape.entry, shape.stop, this.planStart, colors.down, 0.14);
  }

  /** Lines draw themselves from left to right. Gives back where the name goes. */
  line({ shape }: ChartDrawing, index: number, reveal: number): Name {
    const { plot } = this, share = soft(reveal), members = [index];
    const rule = (price: number, from = 0, color: string = colors.ink) => this.stroke([[from, this.y(price)], [from + (plot.width - from) * share, this.y(price)]], color, 1.25);
    switch (shape.kind) {
      case "level":
        rule(shape.price);
        return { members, x: 8, y: this.y(shape.price) };
      case "zone": {
        const [a, b] = [shape.low, shape.high].map((price) => Math.min(Math.max(this.y(price), 0), plot.height)) as [number, number];
        return { members, x: 8, y: (a + b) / 2 };
      }
      case "line": {
        const start = [this.at(shape.from.time), this.y(shape.from.price)] as const, end = [this.at(shape.to.time), this.y(shape.to.price)] as const;
        this.c.lineCap = "round";
        this.stroke([start, [start[0] + (end[0] - start[0]) * share, start[1] + (end[1] - start[1]) * share]], colors.ink, 1.5);
        this.c.lineCap = "butt";
        // At the start of the line, or at the edge while that is out of sight.
        const [left, right] = start[0] <= end[0] ? [start, end] : [end, start], place = Math.max(left[0], 0);
        const part = right[0] > left[0] ? Math.min(1, Math.max(0, (place - left[0]) / (right[0] - left[0]))) : 0;
        return { members, x: place + 8, y: left[1] + (right[1] - left[1]) * part };
      }
      case "plan":
        rule(shape.entry, this.planStart);
        rule(shape.target, this.planStart, colors.up);
        rule(shape.stop, this.planStart, colors.down);
        return { members, x: this.planStart + 8, y: this.y(shape.entry) };
      case "marker":
        return { members, x: this.at(shape.at.time), y: this.y(shape.at.price) };
    }
  }
  /** A marker, or what is too small here to be more than one. */
  dot({ x, y, members }: Dot, reveal: number): Name {
    this.c.globalAlpha = soft(reveal);
    this.round({ x: x - 4, y: y - 4, width: 8, height: 8 }, 4, colors.ink);
    this.c.globalAlpha = 1;
    return { members, x: x - 12, y: y - 18, lift: 18 };
  }

  /** The number is the one under "Why". A name for several marks has only their numbers. */
  write(names: readonly Name[], dots: readonly Dot[], drawings: readonly ChartDrawing[], reveal: number, areShort: boolean): void {
    if (names.length === 0) return;
    const { c, plot, look: { size, ground } } = this, round = size + 4, tall = round + 4;
    const wordsOf = (members: readonly number[]) => (members.length === 1 && !areShort ? Array.from(drawings[members[0]!]!.label).slice(0, 24).join("") : "");
    const numbersOf = (members: readonly number[]) => members.map((index) => index + 1).join(", ");
    const numberFont = () => this.font(size - 1, 600), wordFont = () => this.font(size, 500);
    const signOf = (members: readonly number[]) => (members.length === 1 ? round : (numberFont(), c.measureText(numbersOf(members)).width + 10));
    const wide = ({ members }: Name) => {
      const words = wordsOf(members);
      return signOf(members) + 4 + (words ? (wordFont(), c.measureText(words).width + 8) : 0);
    };
    c.globalAlpha = soft(reveal);
    const avoiding = [...this.boxes, ...dots.map(({ x, y }) => ({ x: x - 4, y: y - 4, width: 8, height: 8 }))];
    for (const { members, box, far } of placed(names, tall, plot, wide, avoiding)) {
      const middle = box.y + box.height / 2, words = wordsOf(members), sign = signOf(members);
      if (far !== null) this.stroke([[box.x + 2 + round / 2, middle], [box.x + 2 + round / 2, far]], colors.ink);
      this.round(box, tall / 2, ground);
      this.round({ x: box.x + 2, y: box.y + 2, width: sign, height: round }, round / 2, colors.ink);
      numberFont();
      this.say(numbersOf(members), box.x + 2 + sign / 2, middle, ground, "center");
      if (!words) continue;
      wordFont();
      this.say(words, box.x + 2 + sign + 5, middle, colors.ink);
    }
    c.globalAlpha = 1;
  }

  // Around the plot

  private get ticks() {
    return priceTicks(this.range, Math.max(2, Math.floor(this.plot.height / 36)));
  }
  prices(): void {
    const { plot, look: { size } } = this, { values, digits } = this.ticks, now = Math.min(Math.max(this.y(this.all.at(-1)!.close), size), plot.height - size);
    this.font(size, 400);
    for (const value of values) {
      const y = this.y(value);
      // Not half under the price of now.
      if (y <= size / 2 || y >= plot.height - size / 2 || Math.abs(y - now) <= size * 1.5) continue;
      this.say(written(value, digits), plot.width + 8, y, colors.dim);
    }
  }
  times(span: CandleSpan): void {
    const { plot, look: { size } } = this;
    this.font(size, 400);
    for (const tick of timeTicks(this.all, this.seen, this.view.spacing, span)) {
      const x = this.x(tick.candle);
      if (x > 20 && x < plot.width - 8) this.say(tickText(tick), x, plot.height + times / 2 + 2, tick.unit === "time" ? colors.dim : colors.ink, "center");
    }
  }
  /** The price now, at its height on the right. */
  last(): void {
    const { plot, look: { size } } = this, { open, close } = this.all.at(-1)!, y = this.y(close);
    this.inside(() => this.stroke([[Math.max(0, this.x(this.all.length - 1)), y], [plot.width, y]], colors.faint));
    this.tag(this.price(close), Math.min(Math.max(y, size), plot.height - size), close >= open ? colors.up : colors.down);
  }
  cross(index: number, raw: number): void {
    const { plot, look: { size } } = this, { close } = this.all[index]!, x = this.x(index), y = raw < 0 ? this.y(close) : Math.min(Math.max(raw, 0), plot.height);
    this.stroke([[x, 0], [x, plot.height]], colors.faint);
    this.stroke([[0, y], [plot.width, y]], colors.faint);
    this.round({ x: x - 4, y: this.y(close) - 4, width: 8, height: 8 }, 4, colors.ink);
    this.tag(this.price(priceAt(this.range, plot.height, y)), Math.min(Math.max(y, size), plot.height - size), colors.ink);
  }
  private tag(text: string, y: number, color: string): void {
    const { c, plot, axis, look: { size } } = this;
    this.font(size, 500);
    const width = Math.min(c.measureText(text).width, axis - 10);
    this.round({ x: plot.width + 4, y: y - size * 0.8, width: width + 8, height: size * 1.6 }, 5, color);
    c.fillStyle = "#ffffff";
    c.textAlign = "left";
    c.textBaseline = "middle";
    c.fillText(text, plot.width + 8, y + 0.5, width + 1);
  }
  /** As many decimals as the axis has, and one more to tell the price from its neighbours. */
  private price(value: number): string {
    const { digits } = this.ticks;
    return written(value, Math.min(digits + (digits < 2 && Math.abs(value) < 10_000 ? 1 : 0), 10));
  }
}

/** Made once for each language and number of decimals: the axis is written every frame. */
const formats = new Map<number, Intl.NumberFormat>();
let formatsIn = "";
export function written(value: number, digits: number): string {
  if (formatsIn !== intl()) (formats.clear(), (formatsIn = intl()));
  let format = formats.get(digits);
  if (!format) formats.set(digits, (format = new Intl.NumberFormat(formatsIn, { minimumFractionDigits: digits, maximumFractionDigits: digits })));
  return format.format(value);
}
/** As a person reads it in the header of the chart. */
export const readable = (value: number): string => written(value, Math.abs(value) >= 1000 ? 0 : digitsOf(value));
