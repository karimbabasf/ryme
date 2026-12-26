import { useEffect, useState } from "react";
import type { ChartRange, Coin, PricePoint } from "../../wallet";
import { isZero } from "../../amount";
import { useApp } from "../context";
import { dollars, movedBy, percent, signedDollars, signedPercent, tint } from "../format";
import { fitting } from "../kit/AmountInput";
import { Icon } from "../kit/Icon";
import { RollingDollars } from "../kit/Rolling";
import { Segments } from "../kit/Segments";
import { t } from "../i18n";
import { revealing } from "../motion";
import { ActivityList } from "./ActivityList";
import { changeOver, chartTime, PriceChart, spokenRange } from "./PriceChart";

const ranges: ChartRange[] = ["1H", "1D", "1W", "1M", "1Y"];
const since = (range: ChartRange): string =>
  ({ "1H": t("past hour"), "1D": t("today"), "1W": t("past week"), "1M": t("past month"), "1Y": t("past year") })[range];

/** What appears under a coin's name when it opens: the price and its chart, or everything that happened to it. */
export function OpenCoin({ coin, shows, scrub, onScrub }: { coin: Coin; shows: "chart" | "activity"; scrub: PricePoint | null; onScrub: (point: PricePoint | null) => void }) {
  const { model } = useApp();
  const card = `card-${coin.id}`;
  const turn = () => {
    onScrub(null);
    model.show({ at: "coin", id: coin.id, shows: shows === "chart" ? "activity" : "chart" });
  };
  return (
    <div className="open">
      {shows === "chart" ? <Price coin={coin} card={card} scrub={scrub} onScrub={onScrub} /> : <ActivityList coin={coin} card={card} />}
      <button type="button" className="open-turn" data-glide={`turn-${coin.id}`} data-enter="fade" data-enter-wait={revealing} data-leave="" data-within={card} data-ride={`row-${coin.id}`} data-testid="turn" onClick={turn}>
        <span key={shows} className="turn-label" data-enter="fade" data-enter-wait={revealing} data-leave="">
          {shows === "chart" ? t("View all activity") : t("Show chart")}
          <Icon name={shows === "chart" ? "chevronRight" : "chevronUp"} size={16} />
        </span>
      </button>
    </div>
  );
}

function Price({ coin, card, scrub, onScrub }: { coin: Coin; card: string; scrub: PricePoint | null; onScrub: (point: PricePoint | null) => void }) {
  const { model } = useApp();
  const [range, setRange] = useState<ChartRange>("1D");
  const { points, failed, retry } = useChart(coin, range);
  const drawn = points?.range ?? range;
  // A finger reads the chart that is drawn. What it read from another one, or before the coin was closed, is no price of this one.
  const read = scrub && points?.points.includes(scrub) ? scrub : null;
  const price = read?.price ?? coin.price;
  const overall = drawn === "1D" && coin.dayChange !== null ? coin.dayChange : changeOver(points?.points, null);
  const change = read ? changeOver(points?.points, read) : overall;
  const owns = !isZero(coin.balance);
  const enter = { "data-enter": "drop", "data-enter-wait": revealing, "data-leave": "up", "data-within": card, "data-ride": `row-${coin.id}` } as const;
  return (
    <>
      <p className="price fits" style={fitting(price === null ? t("No price") : dollars(price))} data-glide={`under-${coin.id}`} data-glide-as="cross" data-enter="fade" data-enter-wait={0} data-leave="up" data-within={card} data-ride={`row-${coin.id}`} data-testid="price">
        {price === null ? t("No price") : <RollingDollars value={price} isStill={read !== null} />}
      </p>
      <p className="price-change" {...enter} data-testid="price-change">
        {price !== null && change !== null && (
          <>
            <span className={tint(change)}>
              {/* Nobody counts in hundredths of a cent. */}
              {coin.isDollar ? signedPercent(change) : `${signedDollars(movedBy(price, change))} (${percent(change)})`}
            </span>{" "}
            {read ? chartTime(drawn, read.date) : since(drawn)}
          </>
        )}
      </p>
      {coin.hasChart && (
        <div {...enter}>
          <PriceChart
            name={coin.symbol}
            range={drawn}
            least={coin.isDollar ? 0.004 : 0}
            points={points?.points ?? null}
            tint={tint(overall ?? 0)}
            failed={failed}
            retry={retry}
            scrub={read}
            onScrub={onScrub}
          />
        </div>
      )}
      {coin.hasChart && (
        <div {...enter}>
          <Segments
            className="ranges"
            label={t("Chart range")}
            options={ranges}
            value={range}
            spoken={spokenRange}
            onPick={(next) => {
              onScrub(null);
              setRange(next);
            }}
          />
        </div>
      )}
      <div className="doors" {...enter}>
        {coin.isOffered && <Door icon="up" name="Send" label={t("button|Send")} onClick={() => model.go({ at: "send", coin: coin.id })} />}
        {coin.isOffered && <Door icon="down" name="Receive" label={t("button|Receive")} isMain={!owns} onClick={() => model.go({ at: "receive", coin: coin.id })} />}
        {(coin.isOffered || owns) && <Door icon="swap" name="Swap" label={t("button|Swap")} isMain={owns} onClick={() => model.startSwap(coin.id)} />}
      </div>
    </>
  );
}

function Door({ icon, name, label, isMain = false, onClick }: { icon: "up" | "down" | "swap"; name: string; label: string; isMain?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="door" data-main={isMain || undefined} data-guide={name === "Swap" ? "swap" : undefined} data-testid={`coin-${name.toLowerCase()}`} onClick={onClick}>
      <span className="door-face">
        <Icon name={icon} size={24} />
      </span>
      {label}
    </button>
  );
}

/** The last good chart stays until the next one is here. */
function useChart(coin: Coin, range: ChartRange) {
  const { model } = useApp();
  const [points, setPoints] = useState<{ range: ChartRange; points: PricePoint[] } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // What failed is one question. Asked for another chart, that is over in the same frame, not one frame later.
  const question = `${range} ${attempt}`;
  const [lost, setLost] = useState<string | null>(null);
  const failed = lost === question;
  useEffect(() => {
    if (!coin.hasChart) return;
    let isOver = false;
    model.service.chart(coin.id, range).then(
      (found) => {
        if (isOver) return;
        if (found.length > 1) setPoints({ range, points: found });
        else setLost(question);
      },
      () => {
        if (!isOver) setLost(question);
      },
    );
    return () => {
      isOver = true;
    };
  }, [model, coin.id, coin.hasChart, range, question]);
  return { points: failed ? null : points, failed, retry: () => setAttempt((n) => n + 1) };
}
