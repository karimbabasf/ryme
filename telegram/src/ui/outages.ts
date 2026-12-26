import type { Coin, Network, Outage, WalletProblem } from "../wallet";

/*
 * What NEAR Intents has closed, and whom it stops. Only ever said beforehand, or as the reason for a price that did not come: it takes no button away
 * that a price would open.
 */
const closes = ({ way }: Outage, wanted: "in" | "out"): boolean => way === "both" || way === wanted;
const isOver = ({ of }: Outage, network: string): boolean => (typeof of === "string" ? true : of.id === network);

/** GRAM lives on its own chain here, so a swap of it crosses that one. Every other swap stays inside NEAR Intents and minds only a stop of all of it. */
export const stopsSwap = (outages: readonly Outage[], from: Coin | undefined, to: Coin | undefined): Outage | null =>
  outages.find((one) => one.of === "all" || (from?.crosses && isOver(one, from.crosses) && closes(one, "in")) || (to?.crosses && isOver(one, to.crosses) && closes(one, "out"))) ?? null;

/** A coin on its own chain leaves without NEAR Intents. */
export const stopsSend = (outages: readonly Outage[], coin: Coin, network: Network | null): Outage | null =>
  network === null || coin.crosses === network.id ? null : (outages.find((one) => isOver(one, network.id) && closes(one, "out")) ?? null);

export const stopsReceive = (outages: readonly Outage[], coin: Coin, network: Network | null): Outage | null =>
  network === null || coin.crosses === network.id || (coin.symbol === "NEAR" && network.id === "near") ? null : (outages.find((one) => isOver(one, network.id) && closes(one, "in")) ?? null);

/** The same words as when a price did not come for it. */
export const asProblem = ({ of }: Outage, ...swapped: (Coin | undefined)[]): Extract<WalletProblem, { kind: "paused" }> => {
  if (typeof of === "string") return { kind: "paused", network: null };
  const coin = swapped.find((one) => one?.crosses === of.id)?.symbol;
  return { kind: "paused", network: of.name, ...(coin ? { coin } : {}) };
};

/** Nobody offers a price while the way is closed, and then the closed way is what there is to say. */
export const explained = (problem: WalletProblem, outage: Outage | null, ...swapped: (Coin | undefined)[]): WalletProblem =>
  problem.kind === "noPrice" && outage ? asProblem(outage, ...swapped) : problem;
