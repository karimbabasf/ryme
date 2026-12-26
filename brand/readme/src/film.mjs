/**
 * The film as numbers: which color every dot has in every frame.
 *
 * One cell in eight of the stage is a step of the dither's own matrix, a lattice of 2,080 dots. Every shape opens into it, and it closes into
 * the next one. The cubes with their word have about as many. A large word has about twice as many, so there two share a cell on the way.
 */
import { dots } from "./letters.mjs";
import { order } from "./shader.mjs";

export const cols = 207, rows = 80, fps = 100 / 3, seconds = 9.99;
/** The shader's four greys and four golds. A name has the lightest gold, what it does has the lightest grey. */
export const colors = [[11, 11, 12], [51, 51, 55], [112, 112, 117], [204, 204, 209], [43, 26, 0], [199, 128, 0], [255, 212, 43], [255, 250, 219]];
/** The words that are objects, in the order of the film. Between them stand the cubes. */
export const large = ["NEAR", "Arcium"];
const count = Math.round(seconds * fps), scale = 19, cubesAt = [77, 42];
/** A large word: two dots to a block of the font, one dot fatter all around, six deep. Both are in the middle. */
const block = 2, fat = 1, deep = 3, top = 13, left = [38, 17];
/** The small words, from the left of the capitals: text, x, y, color. */
const small = [["Ryme", 127, 38, 7], ["Execution", left[0], 61, 3], ["Inference, next", left[1], 61, 3]].map(([text, X, Y, color]) => {
  const { dots: all, wide } = dots(text);
  return { quiet: [X + wide / 2, Y + 4, wide / 2, 4], dots: all.map(([x, y]) => ({ x: x + X, y: y + Y, color })) };
});

/** When a shape opens, when all are in the lattice, and when the next one has closed, in seconds. */
const moves = [
  { from: 0, to: 1, open: 1.0, field: 1.56, shut: 2.52 },
  { from: 1, to: 2, open: 4.2, field: 4.76, shut: 5.72 },
  { from: 2, to: 0, open: 7.52, field: 8.08, shut: 9.04 },
];

const rank = (x, y) => (order[(y & 7) * 8 + (x & 7)] + 0.5) / 64;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, x) => a + (b - a) * x;
const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
/** Settles like the app's springs, without a bounce. From 0 to 1. */
const spring = (x) => { const k = 9 * clamp(x); return (1 - (1 + k) * Math.exp(-k)) / (1 - 10 * Math.exp(-9)); };

/** The cubes turn into the break and out of the return. Seconds from the start of the loop, or before it. */
function spinAt(t) {
  const now = t > seconds / 2 ? t - seconds : t, { open } = moves[0], { field, shut } = moves[2];
  if (now >= 0) return -2.4 * clamp((now - open + 0.45) / 1.0) ** 2;
  return 2.6 * (1 - clamp((now + seconds - field - 0.2) / (shut - field + 0.55))) ** 3;
}

function look(kind, t, words) {
  const turn = (2 * Math.PI * t) / seconds;
  let floorLight = 1, shadow = 1;
  // The floor goes dark for the lattice, and the shadow leaves and comes with its shape.
  for (const { open, field, shut } of moves) {
    if (t <= open || t >= shut + 0.3) continue;
    const gone = 1 - smooth((t - open) / (field - open));
    floorLight = Math.max(gone, smooth((t - field - 0.1) / (shut + 0.2 - field)));
    shadow = Math.max(gone, smooth((t - shut + 0.45) / 0.45));
  }
  const all = {
    time: 0, count: 0, pull: 0, flash: 0, ring: 0, // what only the Points page needs
    kind, scale, floorLight, shadow, isFloorOnly: false, quiet: small[kind].quiet, yaw: Math.sin(turn) * 0.3, spin: spinAt(t),
    block: block / scale, fat: fat / scale, deep: deep / scale, slant: [0.45, 0.45],
  };
  if (kind === 0) return { ...all, middle: cubesAt, bright: 11, lamp: [1.45 + 0.9 * Math.sin(turn + 0.4), 2.7, 3.1] };
  // The lamp goes along a word while it is there.
  const share = (t - moves[kind - 1].field) / (moves[kind].field - moves[kind - 1].field), wide = (words[kind - 1][0].length * block) / 2, high = (words[kind - 1].length * block) / 2;
  return { ...all, middle: [left[kind - 1] + wide, top + high], floorLight: floorLight * 0.85, shadow: shadow * 0.65, bright: 18, lamp: [mix(-0.7, 0.7, share) * (wide / scale), 2, 5] };
}

/** The lattice: one cell in eight, two columns apart, 20 dots in each. */
const lattice = [];
for (let x = 0; x < cols; x += 2) for (let y = x % 4 ? 2 : 0; y < rows; y += 4) lattice.push({ x, y });

/** The lattice has a light of its own: it crosses once, and is drawn with three golds and the same matrix at twice the size. */
function lit({ x, y }, share) {
  const far = (x - mix(-30, cols + 30, share)) / 62, light = 0.25 + 1.5 * Math.exp(-far * far);
  return 5 + Math.min(2, Math.floor(light) + (light % 1 > 2 * rank(x >> 1, y >> 1) ? 1 : 0));
}

/**
 * Pairs a shape with the next one through the lattice, column by column from the left and in each from the top, so that no dot crosses another's
 * way. Every dot of both is in it, and every cell of the lattice.
 */
function pairUp(from, to) {
  const wide = Math.ceil(cols / 2), tall = rows / 4, out = [];
  const columns = (shape) => {
    const all = shape.toSorted((a, b) => a.x - b.x || a.y - b.y), edge = (c) => Math.round((c * all.length) / wide);
    return Array.from({ length: wide }, (_, c) => all.slice(edge(c), edge(c + 1)).sort((a, b) => a.y - b.y));
  };
  const a = columns(from), b = columns(to);
  for (let c = 0; c < wide; c++) {
    const n = Math.max(tall, a[c].length, b[c].length), pick = (list, i) => list[Math.floor((i * list.length) / n)];
    for (let i = 0; i < n; i++) out.push({ s: pick(a[c], i), spot: lattice[c * tall + Math.floor((i * tall) / n)], e: pick(b[c], i) });
  }
  return out;
}

/** `words` are the large ones, block by block (scene.js, spell). */
export async function film(draw, words) {
  const nearest = (rgba, i) => {
    const far = colors.map((color) => color.reduce((sum, c, k) => sum + Math.abs(c - rgba[i + k]), 0));
    return far.indexOf(Math.min(...far));
  };
  /** A shape with its word at one moment: the picture, and the dots that can fly. */
  const read = async (kind, frame) => {
    const rgba = await draw(look(kind, (frame % count) / fps, words)), picture = new Uint8Array(cols * rows), shape = [];
    for (let i = 0; i < picture.length; i++) {
      picture[i] = nearest(rgba, i * 4);
      if (rgba[i * 4 + 3]) shape.push({ x: i % cols, y: (i / cols) | 0, color: picture[i], turns: kind === 0 });
    }
    for (const { x, y, color } of small[kind].dots) picture[y * cols + x] = color;
    return { picture, shape: [...shape, ...small[kind].dots] };
  };

  const flights = [];
  for (const move of moves) {
    const first = Math.round(move.open * fps), half = Math.round(move.field * fps), last = Math.round(move.shut * fps);
    flights.push({ ...move, first, half, last, pairs: pairUp((await read(move.from, first)).shape, (await read(move.to, last)).shape) });
  }

  /** Where a dot of the cubes would be had it stayed, because they go on turning. */
  const carried = (dot, by) => {
    if (!dot.turns) return [dot.x, dot.y];
    const [X, Y] = cubesAt, c = Math.cos(by), s = Math.sin(by), x = dot.x - X, y = dot.y - Y;
    return [X + x * c + y * s, Y - x * s + y * c];
  };

  const frames = [];
  for (let f = 0; f <= count; f++) {
    const flight = flights.find((m) => f >= m.first && f < m.last);
    if (!flight) {
      frames.push((await read(flights.findLast((m) => f >= m.last)?.to ?? 0, f)).picture);
      continue;
    }
    const { pairs, first, half, last, from, to } = flight, t = f / fps;
    const rgba = await draw({ ...look(f < half ? from : to, t, words), isFloorOnly: true }), out = new Uint8Array(cols * rows);
    for (let i = 0; i < out.length; i++) out[i] = nearest(rgba, i * 4);
    const fly = pairs.map(({ s, spot, e }) => {
      const late = spot.x / cols;
      const isGoing = f < half, dot = isGoing ? s : e;
      // How far it is from the lattice: 0 in it, 1 in its shape. The left closes first, towards the word.
      const away = isGoing ? 1 - smooth((f - first) / (half - first)) : spring(((f - half) / fps - 0.12 - 0.12 * late) / ((last - half) / fps - 0.24));
      const [X, Y] = carried(dot, spinAt(t) - spinAt((isGoing ? first : last) / fps)), shine = lit(spot, ((f - first) / (last - first)) * 1.3 - 0.1);
      const x = mix(spot.x, X, away), y = mix(spot.y, Y, away);
      // A grey dot has no steps on its way to gold.
      const color = dot.color < 4 ? (away > 0.5 ? dot.color : shine) : mix(shine, dot.color, away);
      return { i: clamp(Math.round(y), 0, rows - 1) * cols + clamp(Math.round(x), 0, cols - 1), color: Math.round(color) };
    });
    for (const { i } of fly) out[i] = 0;
    for (const { i, color } of fly) out[i] = Math.max(out[i], color);
    frames.push(out);
  }
  return frames;
}
