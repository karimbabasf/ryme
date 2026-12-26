import type { Activity, Coin, CoinId } from "../../wallet";
import { amountOf, dateFormat, isCalled, minus, searched, time } from "../format";
import { t } from "../i18n";
import { isBack } from "../words";

type Find = (id: CoinId) => Coin | undefined;

/** One kind at a time. Four words, and nothing to set up. */
export const filters = ["All", "Received", "Sent", "Swaps"] as const;
export type Filter = (typeof filters)[number];
export const filterName = (filter: Filter): string =>
  ({ All: t("filter|All"), Received: t("filter|Received"), Sent: t("filter|Sent"), Swaps: t("filter|Swaps") })[filter];
const kinds = { Received: "received", Sent: "sent", Swaps: "swap" } as const;
export const lets = (filter: Filter, { what }: Activity): boolean => filter === "All" || kinds[filter] === what.kind;

/** By a coin's letters or name, or any part of the address it went to. */
export function matches({ what }: Activity, search: string, find: Find): boolean {
  const wanted = searched(search);
  if (!wanted) return true;
  const coins = (what.kind === "swap" ? [what.from, what.to] : [what.coin]).map(find);
  return (what.kind === "sent" && searched(what.to).includes(wanted)) || coins.some((coin) => coin !== undefined && isCalled(coin, wanted));
}

export const isLive = ({ status }: Activity): boolean => status.kind === "checking" || status.kind === "moving";

/** What happened, in two or three words. */
export function summary({ what }: Activity, find: Find): string {
  if (what.kind === "swap") return t("{from} to {to}", { from: find(what.from)?.symbol ?? "?", to: find(what.to)?.symbol ?? "?" });
  return what.kind === "sent" ? t("Sent") : t("Received");
}

/** How much it was about, without saying which way it went. */
export function amountIn({ what }: Activity, find: Find): string | null {
  const coin = find(what.kind === "swap" ? what.from : what.coin), amount = what.kind === "swap" ? what.paid : what.amount;
  return coin && amount ? amountOf(coin, amount) : null;
}

/** What it did to the balance, or to one coin of it. Nothing for money that came back. */
export function change(move: Activity, find: Find, of?: CoinId): string | null {
  const { what, status } = move;
  if (isBack(move)) return null;
  if (what.kind === "swap" && what.from === of) {
    const paid = amountIn(move, find);
    return paid && `${minus}${paid}`;
  }
  const coin = find(what.kind === "swap" ? what.to : what.coin);
  if (!coin) return null;
  switch (what.kind) {
    case "swap": return status.kind === "done" ? `+${amountOf(coin, what.got)}` : null;
    case "sent": return `${minus}${amountOf(coin, what.amount)}`;
    case "received": return what.amount && `+${amountOf(coin, what.amount)}`;
  }
}

const month = { month: "long" } as const;
const monthYear = { month: "long", year: "numeric" } as const;
const weekday = { weekday: "short", month: "short", day: "numeric" } as const;
const daysAgo = (days: number) => {
  const day = new Date();
  day.setDate(day.getDate() - days);
  return day.toDateString();
};
const isNear = (date: Date) => [daysAgo(0), daysAgo(1)].includes(date.toDateString());

/** The hour while it is today or yesterday, then the day. */
export const when = ({ date }: Activity): string => (isNear(date) ? time(date) : dateFormat(weekday).format(date));

function dayOf(date: Date): string {
  if (date.toDateString() === daysAgo(0)) return t("Today");
  if (date.toDateString() === daysAgo(1)) return t("Yesterday");
  if (date.getTime() > Date.now() - 7 * 86_400_000) return t("Past week");
  return dateFormat(date.getFullYear() === new Date().getFullYear() ? month : monthYear).format(date);
}

export interface Day {
  name: string;
  moves: Activity[];
}
/** Today, yesterday, the past week, then by month. */
export function days(history: readonly Activity[]): Day[] {
  const all: Day[] = [];
  for (const move of history) {
    const name = dayOf(move.date), last = all.at(-1);
    if (last?.name === name) last.moves.push(move);
    else all.push({ name, moves: [move] });
  }
  return all;
}
