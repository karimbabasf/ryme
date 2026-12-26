import { type Amount, amount, floorTo, toNumber } from "../amount";
import { maxUnits } from "./json";

/** `value` times `share` over `whole`, cut to a whole unit. */
export const part = (value: bigint, share: bigint, whole: bigint): bigint => (value * share) / whole;

export const tenTo = (exponent: number): bigint => 10n ** BigInt(exponent);

/** The sum in one scale. Null when it is more than intents.near can count. */
export function total(amounts: readonly Amount[], scale: number): Amount | null {
  const units = amounts.reduce((sum, next) => sum + floorTo(next, scale).units, 0n);
  return units <= maxUnits ? amount(units, scale) : null;
}

/** Dollars, for looking at. Null when there is no price, which is not the same as worthless. */
export const worth = (a: Amount | null, price: number | null): number | null =>
  a === null || price === null ? null : toNumber(a) * price;

export const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b);
export const larger = (a: bigint, b: bigint): bigint => (a > b ? a : b);
