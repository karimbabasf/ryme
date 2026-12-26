import { useState } from "react";
import { isZero } from "../../amount";
import type { Coin, CoinId } from "../../wallet";
import { amountOf, dollars, isCalled, searched, signedPercent, tint } from "../format";
import { t, tp } from "../i18n";
import { CoinIcon } from "./CoinIcon";
import { Icon } from "./Icon";
import { PageTitle } from "./PageFrame";
import { Scroller } from "./Scroller";

interface Props {
  title: string;
  /** One line over the list. */
  note?: string;
  coins: Coin[];
  chosen: CoinId | null;
  /** What you hold, for a list to send from. Today's price otherwise. */
  showsBalance?: boolean;
  /** The card it opened from, whose ground the chosen row takes. */
  ground?: string;
  /** NEAR Intents has closed the way to it right now. It can still be picked, and the page says more. */
  isPaused?: (coin: Coin) => boolean;
  choose: (id: CoinId) => void;
}

/** The same list, now for choosing a coin. The chosen one comes first when it opens. */
export function CoinPicker({ title, note, coins, chosen, showsBalance = false, ground = "pick", isPaused = () => false, choose }: Props) {
  const [search, setSearch] = useState("");
  const [top] = useState(chosen);
  const first = coins.find((coin) => coin.id === top);
  const ordered = first ? [first, ...coins.filter((coin) => coin !== first)] : coins;
  const wanted = searched(search);
  const rows = wanted ? ordered.filter((coin) => isCalled(coin, wanted)) : ordered;
  const hint = tp(coins.length, { one: "Search {count} coin", other: "Search {count} coins" });
  return (
    <>
      <PageTitle text={title} />
      <Scroller>
        {note && (
          <p className="lead" data-enter="fade" data-enter-wait={120} data-leave="" data-testid="picks-note">
            {note}
          </p>
        )}
        {coins.length > 6 && (
          <label className="search" data-enter="fade" data-enter-wait={120} data-leave="">
            <Icon name="search" size={20} />
            <input type="search" placeholder={hint} aria-label={hint} value={search} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" data-testid="search" onChange={(event) => setSearch(event.target.value)} />
          </label>
        )}
        <ul className="picks">
          {rows.map((coin) => (
            <Pick key={coin.id} coin={coin} isOn={coin.id === chosen} showsBalance={showsBalance} ground={ground} isPaused={isPaused(coin)} choose={() => choose(coin.id)} />
          ))}
        </ul>
        {rows.length === 0 && (
          <p className="picks-none" role="status">
            {t("No coin here is called \"{name}\".", { name: search.trim() })}
          </p>
        )}
      </Scroller>
    </>
  );
}

function Pick({ coin, isOn, showsBalance, ground, isPaused, choose }: { coin: Coin; isOn: boolean; showsBalance: boolean; ground: string; isPaused: boolean; choose: () => void }) {
  const enter = { "data-enter": "fade", "data-enter-wait": 120, "data-leave": "" } as const;
  return (
    <li className="pick">
      {isOn && <span className="ground" data-glide={ground} data-glide-as="box" {...enter} />}
      <button type="button" className="pick-row" aria-pressed={isOn} data-testid={`pick-${coin.symbol}`} onClick={choose}>
        <span className="pick-mark" data-glide={`icon-${coin.id}`} data-glide-as="size" {...enter}>
          <CoinIcon coin={coin} />
        </span>
        <span className="pick-name" data-glide={`name-${coin.id}`} {...enter}>
          {coin.symbol}
          {coin.formerly && <span className="pick-was">{t("Formerly {name}", { name: coin.formerly })}</span>}
        </span>
        <span className="coin-worth" {...enter}>
          <span className="coin-value">{showsBalance && !isZero(coin.balance) ? amountOf(coin, coin.balance) : coin.price === null ? t("No price") : dollars(coin.price)}</span>
          {isPaused ? <span className="coin-change flat">{t("Paused")}</span> : !showsBalance && coin.dayChange !== null && <span className={`coin-change ${tint(coin.dayChange)}`}>{signedPercent(coin.dayChange)}</span>}
        </span>
        {isOn && (
          <span className="pick-check" data-enter="fade" data-leave="">
            <Icon name="check" size={14} stroke={2.4} />
          </span>
        )}
      </button>
    </li>
  );
}
