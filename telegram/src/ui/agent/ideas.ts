import type { AgentLimits } from "../../agent/contract";
import type { Coin } from "../../wallet";
import { dollars, valueOf } from "../format";
import { t } from "../i18n";
import type { IconName } from "../kit/Icon";

/**
 * Three things to tap that fit this wallet and what the agent may do in it. A swap of a coin nobody holds, or of more than the limit every new wallet starts with,
 * would be the first thing a new owner sees fail. With a limit it is half of that in dollars, and where the coin has no price nobody can hold it to one.
 */
export function ideasFor(own: readonly Coin[], { maySwap, mostPerMove: most }: Pick<AgentLimits, "maySwap" | "mostPerMove">): { icon: IconName; text: string }[] {
  const biggest = own[0];
  if (!biggest) return [{ icon: "down", text: t("How do I add money?") }, { icon: "activity", text: t("What is Bitcoin worth today?") }, { icon: "bot", text: t("What can you do?") }];
  const can = own.filter((coin) => most === null || coin.price !== null);
  // With nothing but dollars, the other way around.
  const coin = can.find((one) => !one.isDollar) ?? can[0], values = { coin: coin?.symbol ?? "" };
  const isHalf = most === null || (coin !== undefined && (valueOf(coin) ?? 0) / 2 <= most);
  // "$5" and not "$5.00", as people say it.
  const amount = most === null ? "" : dollars(most / 2).replace(/[.,]00(?=\D*$)/, "");
  const toDollars = () => (isHalf ? t("Swap half my {coin} to USDC", values) : t("Swap {amount} of my {coin} to USDC", { ...values, amount }));
  const toBitcoin = () => (isHalf ? t("Swap half my {coin} to BTC", values) : t("Swap {amount} of my {coin} to BTC", { ...values, amount }));
  const swap = !coin || !maySwap ? null : coin.isDollar ? toBitcoin() : toDollars();
  return [{ icon: "wallet", text: t("What do I own right now?") }, { icon: "activity", text: t("What changed today?") }, swap ? { icon: "swap", text: swap } : { icon: "bot", text: t("What can you do?") }];
}
