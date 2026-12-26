/** The yellow puck of the bar: two edges, each on a spring of its own. Both land without a bounce. */
export const circle = 52, inset = 5;
const pull = (seconds: number) => (2 * Math.PI) / seconds;
export const springs = { front: pull(0.26), back: pull(0.42) };

/** How far an edge still is from its place, and how fast that changes, in pixels and pixels per second. */
export interface Edge {
  from: number;
  speed: number;
  pull: number;
}
export const offsetAt = ({ from, speed, pull }: Edge, t: number): number => (from + (speed + pull * from) * t) * Math.exp(-pull * t);
export function speedAt({ from, speed, pull }: Edge, t: number): number {
  const push = speed + pull * from;
  return (push - pull * (from + push * t)) * Math.exp(-pull * t);
}

/** Until what is left of the longest way is under half a pixel. */
const span = 0.66;
const frames = 32;
const offset = Array.from({ length: frames + 1 }, (_, i) => (i / frames) ** 1.5);

/** A circle at rest. On its way it is as long as its two edges are apart, and a little flatter for it. It never leaves `ends`. */
export function puckPath(start: number, left: Edge, right: Edge, ends: [number, number]): { keyframes: PropertyIndexedKeyframes; duration: number } {
  const shapes = offset.map((share, i) => {
    const t = share * span, isThere = i === frames;
    const from = start + (isThere ? 0 : offsetAt(left, t)), to = start + circle + (isThere ? 0 : offsetAt(right, t));
    const width = Math.max(to - from, circle), height = circle - Math.min((width - circle) * 0.07, 8);
    return { width, height, x: Math.max(ends[0], Math.min((from + to - width) / 2, ends[1] - width)), y: inset + (circle - height) / 2 };
  });
  return {
    keyframes: {
      transform: shapes.map(({ x, y }) => `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`),
      width: shapes.map(({ width }) => `${width.toFixed(2)}px`),
      height: shapes.map(({ height }) => `${height.toFixed(2)}px`),
      offset,
    },
    duration: span * 1000,
  };
}
