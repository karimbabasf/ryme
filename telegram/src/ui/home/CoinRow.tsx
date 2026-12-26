import { memo, useState } from "react";
import type { Coin, PricePoint } from "../../wallet";
import { isZero } from "../../amount";
import { useApp } from "../context";
import { amountOf, dollars, dollarsAndCents, percent, signedPercent, tint, valueOf } from "../format";
import { CoinIcon } from "../kit/CoinIcon";
import { Icon } from "../kit/Icon";
import { t } from "../i18n";
import { OpenCoin } from "./OpenCoin";

interface Props {
  coin: Coin;
  /** Null while it is a row. */
  shows: "chart" | "activity" | null;
  isStale: boolean;
}

/** One coin, as a row and as the open card. It stays the same element in both, so its icon and name travel instead of being redrawn. */
export const CoinRow = memo(function CoinRow({ coin, shows, isStale }: Props) {
  const { model } = useApp();
  const [scrub, setScrub] = useState<PricePoint | null>(null);
  const isOpen = shows !== null;
  const owns = !isZero(coin.balance);
  const value = valueOf(coin);
  const toggle = () => {
    setScrub(null);
    model.show(isOpen ? { at: "list" } : { at: "coin", id: coin.id, shows: "chart" });
  };
  return (
    <li className="coin" data-coin={coin.id} data-glide={`row-${coin.id}`} data-leave="" data-open={isOpen || undefined}>
      <span className="ground" data-glide={`card-${coin.id}`} data-glide-as="box" />
      <button type="button" className="coin-head" aria-expanded={isOpen} aria-label={spoken(coin, value)} data-testid={`coin-${coin.symbol}`} onClick={toggle}>
        <span className="coin-mark" data-glide={`icon-${coin.id}`} data-glide-as="size">
          <CoinIcon coin={coin} />
        </span>
        <span className="coin-words">
          <span className="coin-name" data-glide={`name-${coin.id}`}>
            {coin.symbol}
          </span>
          {!isOpen && (
            <span className="coin-under" data-glide={`under-${coin.id}`} data-glide-as="source" data-enter="fade" data-leave="" data-ride={`row-${coin.id}`}>
              {owns ? holding(coin, value) : coin.name}
            </span>
          )}
        </span>
        {isOpen ? (
          <span key="close" className="coin-close" data-enter="fade" data-leave="" data-ride={`row-${coin.id}`}>
            <Icon name="chevronUp" size={14} />
          </span>
        ) : (
          <span key="worth" className="coin-worth" data-enter="fade" data-leave="" data-ride={`row-${coin.id}`}>
            <span className="coin-value">{coin.price === null ? t("No price") : dollars(coin.price)}</span>
            {coin.dayChange !== null && !isStale && <span className={`coin-change ${tint(coin.dayChange)}`}>{signedPercent(coin.dayChange)}</span>}
          </span>
        )}
      </button>
      {shows && <OpenCoin coin={coin} shows={shows} scrub={scrub} onScrub={setScrub} />}
    </li>
  );
});

/** 24.4713 SOL · $1,439.84: what you hold and what it is worth. The price of one coin is on the right. */
function holding(coin: Coin, value: number | null): string {
  const amount = amountOf(coin, coin.balance);
  return value === null ? amount : `${amount} \u00b7 ${dollarsAndCents(value)}`;
}

function spoken(coin: Coin, value: number | null): string {
  const parts = [coin.symbol === coin.name ? coin.name : `${coin.symbol}, ${coin.name}`];
  if (!isZero(coin.balance)) {
    parts.push(t("you own {amount}", { amount: amountOf(coin, coin.balance) }));
    if (value !== null) parts.push(t("worth {amount}", { amount: dollarsAndCents(value) }));
  }
  if (coin.price !== null) parts.push(t("price {price}", { price: dollars(coin.price) }));
  if (coin.dayChange !== null) {
    const change = percent(coin.dayChange);
    parts.push(tint(coin.dayChange) === "flat" ? t("flat today") : coin.dayChange < 0 ? t("down {change} today", { change }) : t("up {change} today", { change }));
  }
  return parts.join(", ");
}
