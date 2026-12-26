import type { ChartDrawing } from "../../agent/contract";

/**
 * What of the agent's drawings still makes sense at this zoom. They were made on one timeframe. On a longer one a line of three hours is a few points wide and
 * every mark of a day lies on one spot. What is too small to be read is left as a dot, dots on one spot become one, and names that would cover each other
 * become one name with all their numbers. So nothing goes missing without a trace: "Why" has the same numbers, all of them.
 */
export interface Dot {
  readonly x: number;
  readonly y: number;
  /** Places in the list of drawings, which are the numbers under "Why" less one. */
  readonly members: number[];
}
export interface Name {
  readonly members: readonly number[];
  /** Where its mark is. */
  readonly x: number;
  readonly y: number;
  /** How far over its mark it stands. A line has its name on it, a dot under it. */
  readonly lift?: number;
}
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface Placed {
  readonly members: readonly number[];
  readonly box: Box;
  /** The height of its mark, for a name that stands off it. One step is enough to look lost. */
  readonly far: number | null;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The least width of a line, and the least height of a plan, that still reads as one. Two dots nearer than `apart` are one. */
export const shortest = 36, flattest = 28, apart = 16;

/** `whole` is drawn as it is: the levels, zones, lines and plans that are big enough. `newest` is where the newest candle is, and `plansFrom` where a plan begins, a little before it. */
export function marksOf(drawings: readonly ChartDrawing[], plot: Size, newest: number, plansFrom: number, x: (time: number) => number, y: (price: number) => number): { whole: Set<number>; dots: Dot[] } {
  const whole = new Set<number>(), dots: Dot[] = [];
  const add = (index: number, x: number, y: number) => {
    if (!(x > -4 && x < plot.width + 4 && y > -4 && y < plot.height + 4)) return;
    const near = dots.find((dot) => Math.abs(dot.x - x) < apart && Math.abs(dot.y - y) < apart);
    if (near) near.members.push(index);
    else dots.push({ x, y, members: [index] });
  };
  drawings.forEach(({ shape }, index) => {
    switch (shape.kind) {
      case "level":
        if (y(shape.price) >= 0 && y(shape.price) <= plot.height) whole.add(index);
        return;
      case "zone":
        if (y(Math.min(shape.low, shape.high)) >= 0 && y(Math.max(shape.low, shape.high)) <= plot.height) whole.add(index);
        return;
      case "plan": {
        const top = Math.min(y(shape.stop), y(shape.target)), bottom = Math.max(y(shape.stop), y(shape.target));
        if (plansFrom >= plot.width || bottom < 0 || top > plot.height) return;
        if (bottom - top >= flattest) whole.add(index);
        else add(index, Math.min(newest, plot.width), y(shape.entry));
        return;
      }
      case "line": {
        const start = x(shape.from.time), end = x(shape.to.time);
        if (Math.max(start, end) <= 0 || Math.min(start, end) >= plot.width) return;
        if (Math.abs(end - start) >= shortest) whole.add(index);
        else add(index, (start + end) / 2, (y(shape.from.price) + y(shape.to.price)) / 2);
        return;
      }
      case "marker":
        add(index, x(shape.at.time), y(shape.at.price));
    }
  });
  return { whole, dots };
}

export const meets = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const middle = ({ y, height }: Box) => y + height / 2;

/**
 * Every name beside its mark, or up to three steps up or down until it covers none of `avoiding`, which is the candles and the dots. With no such place it goes
 * where it covers no other name, and joins the one in its way when that doesn't help. No two ever lie over each other.
 */
export function placed(names: readonly Name[], tall: number, plot: Size, wide: (name: Name) => number, avoiding: readonly Box[] = []): Placed[] {
  const all: Placed[] = [], step = tall + 2;
  const isClear = (box: Box) => !avoiding.some((other) => meets(other, box));
  const isFree = (box: Box) => box.y >= 0 && box.y + box.height <= plot.height && !all.some((other) => meets(other.box, box));
  const boxOf = (name: Name, moved = 0): Box => {
    const width = Math.min(wide(name), plot.width - 4);
    return { x: Math.min(Math.max(name.x, 2), Math.max(2, plot.width - width - 2)), y: Math.min(Math.max(name.y - tall / 2, 0), plot.height - tall) + moved, width, height: tall };
  };
  /** From a name that stands off its mark back to it. */
  const wayOf = (name: Name, box: Box): Box | null => {
    const lift = name.lift ?? 0, mark = name.y + lift;
    if (name.members.length !== 1 || Math.abs(middle(box) - mark) <= Math.max(tall / 2, lift) + 2) return null;
    const bottom = box.y + box.height;
    return { x: box.x + tall / 2 - 0.5, y: Math.min(mark, bottom), width: 1, height: Math.abs(mark - (mark > middle(box) ? bottom : box.y)) };
  };
  const put = (name: Name, box: Box) => {
    // No line through the candles either.
    const way = wayOf(name, box);
    all.push({ members: name.members, box, far: way && isClear(way) ? name.y + (name.lift ?? 0) : null });
  };
  for (const name of names) {
    // Under a dot is as near as over it. One step down would be on it.
    const down = name.lift ? name.lift * 2 : step, close = [0, down, -step];
    const free = [...close, down + step, -2 * step, down + 2 * step, -3 * step].map((moved) => boxOf(name, moved)).filter(isFree);
    const spot = free.find((box) => isClear(box) && (wayOf(name, box) === null || isClear(wayOf(name, box)!))) ?? close.map((moved) => boxOf(name, moved)).find(isFree);
    if (spot) {
      put(name, spot);
      continue;
    }
    // Into the one it would cover, and that into the next, until nothing is covered.
    let joined = name, home = boxOf(name);
    for (let index = all.findIndex(({ box }) => meets(box, home)); index >= 0; index = all.findIndex(({ box }) => meets(box, home))) {
      const [other] = all.splice(index, 1) as [Placed];
      joined = { members: [...other.members, ...joined.members].sort((a, b) => a - b), x: Math.min(other.box.x, joined.x), y: middle(other.box) };
      home = boxOf(joined);
    }
    put(joined, home);
  }
  return all;
}
