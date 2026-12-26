import type { PricePoint } from "../../wallet";

export const count = 80;

/** A fixed number of heights from 0 to 1, so any two ranges can bend into each other. */
export function heights(points: PricePoint[], least: number): number[] {
  const prices = points.map((p) => p.price);
  let low = Math.min(...prices);
  let high = Math.max(...prices);
  const missing = Math.max(0, high * least - (high - low));
  if (high > low) [low, high] = [low - missing / 2, high + missing / 2];
  if (!(high > low)) return Array.from({ length: count }, () => 0.5);
  return Array.from({ length: count }, (_, i) => {
    const spot = (i / (count - 1)) * (prices.length - 1);
    const left = Math.floor(spot);
    const right = Math.min(left + 1, prices.length - 1);
    return (prices[left]! + (prices[right]! - prices[left]!) * (spot - left) - low) / (high - low);
  });
}
