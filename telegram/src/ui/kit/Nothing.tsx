import { isZero } from "../../amount";
import type { Coin, WalletSnapshot } from "../../wallet";
import { useApp, useWallet } from "../context";
import { time } from "../format";
import { t } from "../i18n";
import { Button } from "./Button";
import { Icon } from "./Icon";

/** What is known of a coin that a form would pay with. Nothing at a read that failed says nothing about now. */
export type Known = "some" | "none" | "unread";

export function useKnown(coin: Coin): Known {
  const isRead = useWallet((s) => s.snapshot !== null && !s.isStale);
  return !isZero(coin.balance) ? "some" : isRead ? "none" : "unread";
}

/** Said where "You have 0 BTC" would be a guess. */
export const unread = (last: WalletSnapshot | null): string => (last ? t("Offline · from {time}", { time: time(last.readAt) }) : t("Reading your balance"));

/** The last button of a form that has nothing to pay with: what gets its owner further is some of the coin, or a look that works. */
export function GetSome({ coin, known }: { coin: Coin; known: Known }) {
  const { model } = useApp();
  return known === "unread" ? (
    <Button onClick={() => void model.refresh()} id="read-again">
      {t("Try again")}
    </Button>
  ) : (
    <Button onClick={() => model.go({ at: "receive", coin: coin.id })} id="receive-first">
      <Icon name="down" /> {t("Receive {coin}", { coin: coin.symbol })}
    </Button>
  );
}
