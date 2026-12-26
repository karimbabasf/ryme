/** An exact number of coins: `units` of 10^-`scale`. Money never goes through a JavaScript number. */
export interface Amount {
  readonly units: bigint;
  readonly scale: number;
}

export const amount = (units: bigint, scale: number): Amount => ({ units, scale });
export const zero: Amount = { units: 0n, scale: 0 };

/** Reads "12.5" exactly. Null when it is not a plain positive decimal. Never rounds. */
export function parseAmount(text: string): Amount | null {
  if (!/^(?:\d{1,39}(?:\.\d{0,36})?|\.\d{1,36})$/.test(text)) return null;
  const [whole = "", part = ""] = text.split(".");
  return { units: BigInt((whole || "0") + part), scale: part.length };
}

/** The same amount with another scale. Null when digits would be lost. */
export function rescale(a: Amount, scale: number): Amount | null {
  if (scale >= a.scale) return { units: a.units * 10n ** BigInt(scale - a.scale), scale };
  const by = 10n ** BigInt(a.scale - scale);
  return a.units % by === 0n ? { units: a.units / by, scale } : null;
}

/**
 * A share of a balance, as a fraction: all of it is the balance itself, a part is cut off at the coin's last unit. The swap page's 25%, 50% and Max and the agent's "half" or "all"
 * come to this one sum.
 */
export function part(share: { readonly n: bigint; readonly d: bigint }, of: Amount, decimals: number): Amount {
  if (share.n >= share.d) return of;
  return { units: (of.units * share.n * 10n ** BigInt(decimals)) / (share.d * 10n ** BigInt(of.scale)), scale: decimals };
}

/** The same amount with another scale, cut off toward zero. */
export function floorTo(a: Amount, scale: number): Amount {
  if (scale >= a.scale) return { units: a.units * 10n ** BigInt(scale - a.scale), scale };
  return { units: a.units / 10n ** BigInt(a.scale - scale), scale };
}

function align(a: Amount, b: Amount): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  return [floorTo(a, scale).units, floorTo(b, scale).units, scale];
}

export function compare(a: Amount, b: Amount): -1 | 0 | 1 {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function add(a: Amount, b: Amount): Amount {
  const [x, y, scale] = align(a, b);
  return { units: x + y, scale };
}

export function subtract(a: Amount, b: Amount): Amount {
  const [x, y, scale] = align(a, b);
  return { units: x - y, scale };
}

export const isZero = (a: Amount): boolean => a.units === 0n;

/** Every digit, no trailing zeros: "0.00149". What is typed, signed and shown on a review. */
export function exactText(a: Amount): string {
  const negative = a.units < 0n;
  const digits = (negative ? -a.units : a.units).toString().padStart(a.scale + 1, "0");
  const whole = digits.slice(0, digits.length - a.scale);
  const part = a.scale > 0 ? digits.slice(-a.scale).replace(/0+$/, "") : "";
  return (negative ? "-" : "") + whole + (part ? "." + part : "");
}

/** For dollars and bars only. Never feed the result back into money. */
export const toNumber = (a: Amount): number => Number(exactText(a));
