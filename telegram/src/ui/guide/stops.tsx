import type { ReactNode } from "react";
import { isMac } from "../device";
import { t } from "../i18n";
import { Icon, type IconName } from "../kit/Icon";
import { listed, type WalletModel } from "../model";

export interface Stop {
  id: string;
  title: string;
  text: ReactNode;
  /** The part of the page it speaks about, by its `data-guide`. */
  part: string;
  /** A ring around a round button and its name. Otherwise it keeps the corners of the part. */
  isRound?: boolean;
  /** Brings the page to where that part is. */
  show: (model: WalletModel) => void;
}

const list = (model: WalletModel) => {
  if (model.state.stage.at !== "list") model.show({ at: "list" });
};
/** The one a swap can start from: the biggest held, else the first on the list. */
const first = (model: WalletModel) => listed(model.state.snapshot).find((coin) => coin.isOffered);

/** Six at most, and what a loss hangs on is said where the button is. */
export const stops = (): Stop[] => [
  { id: "receive", part: "receive", show: list, title: t("Receive"), text: t("Add coins to your wallet. Ryme gives you an address to send them to. Use only the network shown with it. Coins sent on another network are lost.") },
  { id: "send", part: "send", show: list, title: t("Send"), text: t("Send coins to a person or to another wallet. Check the address before you approve. A send can't be undone.") },
  {
    id: "swap", part: "swap", isRound: true, title: t("Swap"), text: t("Swap changes one coin into another. Open any coin in your list and tap Swap."),
    show: (model) => {
      const coin = first(model);
      if (coin) model.show({ at: "coin", id: coin.id, shows: "chart" });
    },
  },
  {
    id: "swapping", part: "get", title: t("How a swap works"), text: t("Enter how much you pay and pick the coin you get. Ryme shows the least you will receive and the fees. Check both before you approve."),
    show: (model) => {
      const coin = first(model);
      if (coin) model.startSwap(coin.id);
    },
  },
  {
    id: "pages", part: "pages", show: list, title: t("Your other pages"),
    text: (
      <ul className="guide-pages">
        <Page icon="bot" name={t("tab|Agent")} text={t("Answers your questions and prepares swaps and sends.")} />
        <Page icon="activity" name={t("tab|Activity")} text={t("Lists everything you received, sent and swapped.")} />
        <Page icon="boxes" name={t("tab|Points")} text={t("You earn them when you use Ryme.")} />
      </ul>
    ),
  },
  {
    id: "phrase", part: "settings", isRound: true, show: list, title: t("Your seed phrase"),
    text: isMac()
      ? t("Your seed phrase is the 12 words that open this wallet. Keep it on paper and never share it. Ryme never shows it on a Mac. To see it again, open Backup in Ryme on your iPhone.")
      : t("Your seed phrase is 12 words that open this wallet on any phone. Without it, a lost phone means lost money. Write it on paper and never share it. It is in Settings, under Backup."),
  },
];

function Page({ icon, name, text }: { icon: IconName; name: string; text: string }) {
  return (
    <li>
      <Icon name={icon} size={20} />
      <span>
        <b>{name}</b>
        {text}
      </span>
    </li>
  );
}
