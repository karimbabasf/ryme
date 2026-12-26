import { useEffect, useState } from "react";
import type { AddressStory, ChainChange, ChainStory, NewsItem } from "../../../agent/contract";
import { type Amount, isZero } from "../../../amount";
import type { Coin, PricePoint } from "../../../wallet";
import { ChartFull } from "../../chart/ChartView";
import { useApp, useWallet } from "../../context";
import { ago, coins, dollars, dollarsAndCents, shortAddress, signedDollars, signedPercent, tint, valueOf } from "../../format";
import { glide } from "../../glide";
import { intl, t, tn, tp } from "../../i18n";
import { chartTime, PriceChart } from "../../home/PriceChart";
import { CoinIcon } from "../../kit/CoinIcon";
import { Icon } from "../../kit/Icon";
import { NetworkMark } from "../../kit/NetworkMark";
import { RollingDollars } from "../../kit/Rolling";
import { Spinner } from "../../kit/Spinner";
import { held, total } from "../../model";
import { tap } from "../../shell";
import { useStore } from "../../store";
import { when } from "../when";
import { Bone, CardBox, CardFact, CardNote, CoinBones, CopyLine, Fold, shortened } from "./parts";
import type { PriceCardModel } from "./price";

/** What there is: the total, the three biggest, and the rest behind one line. On the page itself, as on Home. */
export function BalanceCard() {
  const snapshot = useWallet((s) => s.snapshot), isStale = useWallet((s) => s.isStale);
  const [showsMore, setShowsMore] = useState(false);
  if (!snapshot) return <div className="talk-balance" aria-label={t("Loading")}><CoinBones /><CoinBones /><CoinBones /></div>;
  const own = held(snapshot), rest = own.slice(3), { value, change } = total(snapshot);
  if (own.length === 0) return <CardNote>{t("Nothing in here yet.")}</CardNote>;
  return (
    <div className="talk-balance" data-testid="balance-card">
      <p className="talk-total">
        <span className="talk-amount" data-testid="card-total">{value === null ? t("No price") : <RollingDollars value={value} />}</span>
        {isStale ? (
          <span className="talk-caption" data-testid="card-old">{t("from {time}", { time: ago(snapshot.readAt) })}</span>
        ) : (
          change !== null && <span className={`talk-small ${tint(change)}`}>{t("{change} today", { change: signedDollars(change) })}</span>
        )}
      </p>
      {own.slice(0, 3).map((coin) => <CoinLine key={coin.id} coin={coin} />)}
      {rest.length > 0 && (
        <Fold isInCard={false} title={tp(rest.length, { one: "{count} more, {amount}", other: "{count} more, {amount}" }, { amount: dollarsAndCents(rest.reduce((sum, coin) => sum + (valueOf(coin) ?? 0), 0)) })} isOpen={showsMore} setOpen={setShowsMore}>
          {rest.map((coin) => <CoinLine key={coin.id} coin={coin} />)}
        </Fold>
      )}
    </div>
  );
}

function CoinLine({ coin }: { coin: Coin }) {
  const { model } = useApp(), value = valueOf(coin);
  const open = () => {
    model.turn("wallet");
    model.show({ at: "coin", id: coin.id, shows: "chart" });
  };
  return (
    <button type="button" className="talk-holding" data-testid={`card-coin-${coin.id}`} onClick={open}>
      <span className="talk-coin"><CoinIcon coin={coin} /></span>
      <b>{coin.symbol}</b>
      <span className="talk-small dim">{coins(coin.balance)}</span>
      <span className="talk-end">{value === null ? t("No price") : dollarsAndCents(value)}</span>
    </button>
  );
}

/** One price with its day. A finger reads the line, and one tap turns it into candles. */
export function PriceCard({ card, id }: { card: PriceCardModel; id: string }) {
  const { model } = useApp();
  const snapshot = useWallet((s) => s.snapshot), isStale = useWallet((s) => s.isStale), coin = snapshot?.coins.find((one) => one.id === card.coin);
  const { points, hasFailed, day, candles } = useStore(card, (s) => s);
  const [scrub, setScrub] = useState<PricePoint | null>(null), [showsMore, setShowsMore] = useState(false), [isFull, setFull] = useState(false);
  const isHere = coin !== undefined;
  useEffect(() => {
    if (coin) card.prepare(coin, model.service);
  }, [card, isHere]);
  if (!coin) return <CardBox card={id}>{snapshot ? <CardNote look="ink">{t("No price for that one.")}</CardNote> : <CoinBones />}</CardBox>;
  const price = scrub?.price ?? coin.price, prices = points?.map((point) => point.price) ?? [];
  return (
    <CardBox card={id} id="price-card" gap={6}>
      <div className="talk-row">
        <span className="talk-coin"><CoinIcon coin={coin} /></span>
        <span className="talk-price">
          <span className="talk-amount" data-testid="card-price">{price === null ? t("No price") : dollars(price)}</span>
          <span className="talk-caption">
            {coin.symbol}{" "}
            {scrub ? chartTime("1D", scrub.date) : isStale && snapshot ? <span data-testid="card-old">{t("from {time}", { time: ago(snapshot.readAt) })}</span> : coin.dayChange !== null && tn("{change} today", { change: <span className={tint(coin.dayChange)}>{signedPercent(coin.dayChange)}</span> })}
          </span>
        </span>
        {candles && <Expand label={t("Open the chart")} open={() => setFull(true)} />}
      </div>
      <div className="talk-line-chart" data-pulls="">
        {!points && !hasFailed && <Bone height={2} />}
        <PriceChart name={coin.symbol} range="1D" least={coin.isDollar ? 0.004 : 0} points={points} tint={tint(coin.dayChange ?? 0)} failed={hasFailed} retry={() => void card.load(model.service)} scrub={scrub} height={84} onScrub={setScrub} />
      </div>
      <Fold title={t("Today's range")} isOpen={showsMore} setOpen={setShowsMore}>
        <dl className="talk-facts">
          {day ? (
            <>
              <CardFact name={t("Low")}>{dollars(day.low)}</CardFact>
              <CardFact name={t("High")}>{dollars(day.high)}</CardFact>
              <CardFact name={t("Traded")}>{short(day.traded)}</CardFact>
            </>
          ) : (
            prices.length > 0 && (
              <>
                <CardFact name={t("Low")}>{dollars(Math.min(...prices))}</CardFact>
                <CardFact name={t("High")}>{dollars(Math.max(...prices))}</CardFact>
              </>
            )
          )}
        </dl>
      </Fold>
      {isFull && candles && <ChartFull chart={candles} today={coin.dayChange} close={() => glide(() => setFull(false))} />}
    </CardBox>
  );
}
const shorts = new Map<string, Intl.NumberFormat>();
const short = (value: number): string => {
  let format = shorts.get(intl());
  if (!format) shorts.set(intl(), (format = new Intl.NumberFormat(intl(), { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", notation: "compact", maximumFractionDigits: 1 })));
  return format.format(value);
};

export const Expand = ({ label, open }: { label: string; open: () => void }) => (
  <button type="button" className="round talk-round" aria-label={label} data-testid="card-expand" onClick={() => (tap(), glide(open))}>
    <Icon name="expand" size={18} />
  </button>
);

/** One transaction in one sentence, with what came and went. What proves it is behind one line. */
export function StoryCard({ story, id }: { story: ChainStory; id: string }) {
  const [showsMore, setShowsMore] = useState(false);
  const { status, changes, network, date, fee, feeSymbol, feeWorth, contract, contractName, hash } = story, isFailed = status.kind === "failed", first = changes[0]?.owner;
  /** The account it is about comes first. */
  const mine = isFailed ? [] : changes.filter(({ owner }) => owner === first), others = changes.filter(({ owner }) => owner !== first);
  return (
    <CardBox card={id} id="story-card" gap={8}>
      <div className="talk-place">
        <NetworkMark network={network} />
        <span className="talk-stranger">{[network.name, date === null ? null : when(date)].filter(Boolean).join(", ")}</span>
        <span className={`talk-status ${status.kind === "done" ? "rise" : isFailed ? "fall" : ""}`} data-testid="story-status">
          {status.kind === "pending" ? <Spinner size={13} /> : <Icon name={isFailed ? "close" : "check"} size={13} />}
          {status.kind === "pending" ? t("Pending") : isFailed ? t("Failed") : t("status|Done")}
        </span>
      </div>
      {isFailed && (
        <>
          <p className="talk-title">{t("It failed, and nothing moved but the fee.")}</p>
          {status.reason && <CardNote>{status.reason}</CardNote>}
        </>
      )}
      <p className={isFailed ? "talk-stranger dim" : "talk-stranger talk-title"} data-testid="story-sentence">{story.sentence}</p>
      {mine.map((change, i) => <ChangeRow key={i} change={change} />)}
      <Fold title={t("Details")} isOpen={showsMore} setOpen={setShowsMore}>
        {fee && <dl className="talk-facts"><CardFact name={t("Fee")}>{coins(fee)} {feeSymbol}{feeWorth !== null && ` (${dollars(feeWorth)})`}</CardFact></dl>}
        {others.map((change, i) => <ChangeRow key={i} change={change} showsOwner />)}
        {story.more > 0 && <CardNote>{tp(story.more, { one: "And {count} more account.", other: "And {count} more accounts." })}</CardNote>}
        <CopyLine name={t("Transaction")} text={hash} shown={shortened(hash)} />
        {contract && <CopyLine name={contractName ? t("Contract, {name}", { name: contractName }) : t("Contract")} text={contract} shown={shortened(contract)} />}
        {story.unknowns.map((line) => <CardNote key={line}>{line}</CardNote>)}
      </Fold>
    </CardBox>
  );
}

const signed = (amount: Amount) => `${amount.units < 0n ? "\u2212" : "+"}${coins({ ...amount, units: amount.units < 0n ? -amount.units : amount.units })}`;

function ChangeRow({ change, showsOwner = false }: { change: ChainChange; showsOwner?: boolean }) {
  const { amount, symbol, owner, ownerName, worth } = change;
  return (
    <div className={showsOwner ? "talk-change owned" : "talk-change"}>
      <span className="talk-coin"><CoinIcon coin={{ symbol }} /></span>
      {showsOwner && <span className="talk-stranger dim">{ownerName ?? shortAddress(owner)}</span>}
      <b className={amount.units > 0n ? "rise talk-stranger" : "talk-stranger"}>{signed(amount)} {symbol}</b>
      {!showsOwner && worth !== null && <span className="talk-small dim">{dollars(Math.abs(worth))}</span>}
    </div>
  );
}

/** Who or what is behind an address: what it holds, and what it did last. */
export function AccountCard({ story, id }: { story: AddressStory; id: string }) {
  const [showsMore, setShowsMore] = useState(false), [showsRecent, setShowsRecent] = useState(false);
  const { network, name, address, warnings, holdings, recent, alsoOn, more, unpriced } = story, rest = holdings.slice(3);
  return (
    <CardBox card={id} id="address-card" gap={8}>
      <div className="talk-place">
        <NetworkMark network={network} />
        <span>{[network, ...alsoOn].map((one) => one.name).join(", ")}</span>
      </div>
      <p className="talk-title talk-stranger" data-testid="address-name">{name ?? shortAddress(address)}</p>
      {warnings.map((warning) => (
        <div key={warning} className="talk-warning fall">
          <Icon name="info" size={16} />
          <CardNote look="bad">{warning}</CardNote>
        </div>
      ))}
      {holdings.length === 0 && <CardNote>{story.isUnused ? t("Nothing has ever happened here.") : t("Nothing in it that this app can see.")}</CardNote>}
      {holdings.slice(0, 3).map((holding, i) => <HoldingRow key={i} holding={holding} />)}
      {rest.length > 0 && (
        <Fold title={tp(rest.length, { one: "{count} more coin", other: "{count} more coins" })} isOpen={showsMore} setOpen={setShowsMore}>
          {rest.map((holding, i) => <HoldingRow key={i} holding={holding} />)}
          {more > 0 && <CardNote>{tp(more, { one: "And {count} smaller one.", other: "And {count} smaller ones." })}</CardNote>}
          {unpriced > 0 && <CardNote>{tp(unpriced, { one: "{count} coin has no price anywhere.", other: "{count} coins have no price anywhere." })}</CardNote>}
        </Fold>
      )}
      <Fold title={t("What it did last")} id="card-recent" isOpen={showsRecent} setOpen={setShowsRecent}>
        {recent.slice(0, 5).map((one, i) => (
          <div key={i}>
            <p className="talk-small talk-stranger">{one.sentence}</p>
            {one.date !== null && <p className="talk-caption">{when(one.date)}</p>}
          </div>
        ))}
        {recent.length === 0 && <CardNote>{t("Nothing found.")}</CardNote>}
        <CopyLine name={t("Address")} text={address} />
      </Fold>
    </CardBox>
  );
}

const HoldingRow = ({ holding: { symbol, amount, worth } }: { holding: AddressStory["holdings"][number] }) => (
  <div className="talk-change">
    <span className="talk-coin"><CoinIcon coin={{ symbol }} /></span>
    <span className="talk-stranger">{isZero(amount) ? "0" : coins(amount)} {symbol}</span>
    <span className="talk-small dim">{worth === null ? t("No price") : dollarsAndCents(worth)}</span>
  </div>
);

/** Three headlines. One opens to what it says. No page to go to: Telegram lets no Mini App link to a site about other chains. */
export function NewsCard({ items, id }: { items: readonly NewsItem[]; id: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <CardBox card={id} id="news-card" gap={4}>
      {items.length === 0 && <CardNote id="news-none">{t("No news about this right now.")}</CardNote>}
      {items.slice(0, 3).map((item) => {
        const isOpen = open === item.id, under = <span className="talk-caption talk-stranger">{item.source}, {when(item.date)}</span>;
        if (!item.summary) return <div key={item.id} className="talk-paper" data-testid="news-item"><span className="talk-paper-words"><span className="talk-title talk-stranger">{item.title}</span>{under}</span></div>;
        return (
          <div key={item.id} data-glide={`news-${id}-${item.id}`}>
            <button type="button" className="talk-paper" aria-expanded={isOpen} data-testid="news-item" onClick={() => glide(() => setOpen(isOpen ? null : item.id))}>
              <span className="talk-paper-words">
                <span className="talk-title talk-stranger" data-short={!isOpen || undefined}>{item.title}</span>
                {under}
              </span>
              <Icon name="chevronDown" size={16} />
            </button>
            {isOpen && <div className="talk-paper-more" data-enter="fade" data-enter-wait={90} data-leave="quick" data-within={`card-${id}`}><CardNote>{item.summary}</CardNote></div>}
          </div>
        );
      })}
    </CardBox>
  );
}
