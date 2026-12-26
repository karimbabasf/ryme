import { type Amount, compare } from "../amount";

/**
 * What to show when a new price came by itself. One that is as good takes the old one's place. Under a worse one the old one
 * stays for as long as its minimum can be had, because the approval is held to that. Past that it is `worse`, and has to be said.
 */
export function renewed<Quote extends { readonly minimum: Amount }>(old: Quote, fresh: Quote, gets: (quote: Quote) => Amount, costs?: (quote: Quote) => Amount): Quote | "worse" {
  const isAsGood = compare(gets(fresh), gets(old)) >= 0 && compare(fresh.minimum, old.minimum) >= 0 && (!costs || compare(costs(fresh), costs(old)) <= 0);
  if (isAsGood) return fresh;
  return compare(gets(fresh), old.minimum) > 0 ? old : "worse";
}
