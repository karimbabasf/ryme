import { expect } from "vitest";
import { type Move, stateOf } from "../src/engine/activity";
import type { Outside } from "../src/engine/build";
import { coin } from "../src/engine/coins";
import type { Offer } from "../src/engine/offer";
import { place, type Spend } from "../src/engine/spend";
import type { Unlock } from "../src/engine/vault";
import { PretendNetwork, usdcNear } from "./pretend-network";
import { PretendPhone } from "./pretend-phone";
import { friend, password, phraseWords, some } from "./support";

export const byFace: Unlock = { kind: "face", reason: "Test" };
export const usdc = coin("USDC")!, ether = coin("ETH")!, nearCoin = coin("NEAR")!, gram = coin("GRAM")!;

/** The engine with the sample wallet in it and 100 USDC in the balance. */
export async function engine(net = new PretendNetwork(), phone = new PretendPhone(), more: Partial<Outside> = {}) {
  const app = net.app(phone, more);
  const account = await app.vault.restore(phraseWords, password);
  await app.wallet.use(account);
  if (net.holdings.size === 0) net.holdings.set(usdcNear, 100_000_000n);
  return { ...app, account };
}
export type Engine = Awaited<ReturnType<typeof engine>>;

export const swap = (typed: string | null = "10", from = usdc, into = ether): Spend => ({
  from: from.symbol, amount: typed === null ? null : some(typed, 18), goal: { kind: "swap", into }, slippage: 50,
});
export const send = (typed: string | null = "10", to = friend, network: "base" | "near" | "xrp" | "arb" | "ton" = "base", comment = ""): Spend => ({
  from: "USDC", amount: typed === null ? null : some(typed, 18), goal: { kind: "send", to, network, comment }, slippage: 50,
});

/** The way the screens do it: a price to look at, then the approval of that price. */
export const go = async ({ wallet }: Engine, spend: Spend, unlock: Unlock = byFace): Promise<Move> => wallet.approve(await wallet.estimate(spend), unlock);
export const live = async ({ wallet }: Engine, spend: Spend): Promise<Offer> => wallet.prepare(await wallet.estimate(spend));
export const newest = async ({ wallet }: Engine): Promise<Move> => (await wallet.refresh())[0]!;
export const states = (moves: Move[]) => moves.map(stateOf);
export const spendRefused = (kind: string, more: object = {}) => expect.objectContaining({ trouble: { kind, ...more } });
export const isUnsettled = expect.objectContaining({ trouble: expect.objectContaining({ kind: "unsettled" }) });
export { place };
