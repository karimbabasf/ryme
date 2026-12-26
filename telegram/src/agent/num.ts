import { type Amount, amount } from "../amount";

/** An exact fraction, for sums about money: "$25 of ETH" is 25 over a price, and "a third" of something has no last digit. Nothing is rounded before the end. */
export interface Num {
  readonly n: bigint;
  /** Always above zero. */
  readonly d: bigint;
}

const ten = (exponent: number): bigint => 10n ** BigInt(exponent);

export const ofAmount = ({ units, scale }: Amount): Num => ({ n: units, d: ten(scale) });
export const over = (a: Num, b: Num): Num => (b.n < 0n ? { n: -a.n * b.d, d: a.d * -b.n } : { n: a.n * b.d, d: a.d * b.n });
export const times = (a: Num, b: Num): Num => ({ n: a.n * b.n, d: a.d * b.d });
export const plus = (a: Num, b: Num): Num => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
export const minus = (a: Num, b: Num): Num => ({ n: a.n * b.d - b.n * a.d, d: a.d * b.d });
export const size = (a: Num): Num => (a.n < 0n ? { n: -a.n, d: a.d } : a);
export const compare = (a: Num, b: Num): number => {
  const gap = a.n * b.d - b.n * a.d;
  return gap < 0n ? -1 : gap > 0n ? 1 : 0;
};
export const same = (a: Num, b: Num): boolean => compare(a, b) === 0;
export const isMore = (a: Num, b: Num): boolean => compare(a, b) > 0;
export const most = (all: readonly Num[]): Num | null => all.reduce<Num | null>((best, one) => (best === null || isMore(one, best) ? one : best), null);
export const sum = (all: readonly Num[]): Num => all.reduce(plus, none);

/** "0.35", "1e-7": plain ASCII digits, or null. */
export function read(text: string): Num | null {
  const found = /^(-?)(\d{1,400})(?:\.(\d{1,400}))?(?:[eE]([+-]?\d{1,3}))?$/.exec(text);
  if (!found) return null;
  const [, sign, whole = "", part = "", power = "0"] = found, shift = Number(power) - part.length;
  const n = BigInt(`${sign}${whole}${part}`);
  return shift >= 0 ? { n: n * ten(shift), d: 1n } : { n, d: ten(-shift) };
}

/** A price or a share, by its shortest spelling, so 0.1 stays 0.1. Never for an amount of a coin. */
export const ofNumber = (value: number): Num => read(String(value)) ?? none;
export const num = (value: number): Num => ofNumber(value);
export const none: Num = { n: 0n, d: 1n };

/** Whole units of a coin, cut off and never rounded up. */
export function cut(a: Num, scale: number): Amount {
  const units = (a.n * ten(scale)) / a.d;
  return amount(units, scale);
}

/** The same without the zeros behind it. */
export function shortest({ units, scale }: Amount): Amount {
  while (scale > 0 && units % 10n === 0n) [units, scale] = [units / 10n, scale - 1];
  return amount(units, scale);
}

/** Within a hundredth of `b`. */
export const isAbout = (a: Num, b: Num): boolean => compare(times(size(minus(a, b)), num(100)), b) <= 0;
export const toNumber = (a: Num): number => {
  // Both sides can be far past what a number holds, so only as many digits go in as it can keep.
  const extra = Math.max(0, Math.min(a.n.toString().length, a.d.toString().length) - 40);
  return Number(a.n / ten(extra)) / Number(a.d / ten(extra));
};
