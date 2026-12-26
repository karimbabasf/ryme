import { useEffect, useRef, useState } from "react";
import { type Amount, isZero, toNumber } from "../../amount";
import type { Coin } from "../../wallet";
import { useApp, useWallet } from "../context";
import { amountOf, dayAndTime, dollars, dollarsAndCents, exactOf, rate, ratePercent, worth } from "../format";
import { AmountInput, fitting } from "../kit/AmountInput";
import { Approve } from "../kit/Approve";
import { CoinIcon } from "../kit/CoinIcon";
import { Icon } from "../kit/Icon";
import { GetSome, type Known, unread, useKnown } from "../kit/Nothing";
import { Foot, PageTitle } from "../kit/PageFrame";
import { RollingDollars, RollingNumber } from "../kit/Rolling";
import { Scroller } from "../kit/Scroller";
import { Segments } from "../kit/Segments";
import { WayOnButton } from "../kit/wayOn";
import { pick } from "../shell";
import { useStore } from "../store";
import { asProblem, stopsSwap } from "../outages";
import { isAboutAmount, sentence, unreadNote, waitingFor } from "../words";
import { type SwapModel, slippages } from "./model";
import { MovedSheet } from "./MovedSheet";
import { SwapOutcome } from "./SwapOutcome";
import { intl, t } from "../i18n";

/** The open coin after it rises to "You pay". */
export function SwapForm({ swap }: { swap: SwapModel }) {
  const { model } = useApp();
  const state = useStore(swap, (s) => s);
  const from = useWallet((s) => s.snapshot?.coins.find((c) => c.id === swap.from)) ?? swap.coin;
  const to = useWallet((s) => s.snapshot?.coins.find((c) => c.id === state.to));
  const isHolding = useStore(swap.approving, (s) => s.isUnderWay || s.isAsking);
  const known = useKnown(from);
  const outage = stopsSwap(useWallet((s) => s.outages), from, to), closed = outage && !swap.isReady ? asProblem(outage, from, to) : null;
  if (state.tracked) return <SwapOutcome swap={swap} activity={state.tracked} />;

  const { problem, quote, isQuoting } = state;
  // Nothing to tap while NEAR Intents has it closed: the page asks again by itself.
  const stop = problem?.kind === "paused" ? problem : closed;
  const blocks = problem !== null && !isAboutAmount(problem) && problem.kind !== "paused";
  return (
    <>
      <PageTitle text={t("Swap")} />
      <Scroller>
        <PayCard swap={swap} coin={from} known={known} />
        <GetCard swap={swap} from={from} to={to} />
        {quote && to && !problem && <Details swap={swap} from={from} to={to} />}
      </Scroller>
      <Foot>
        {known !== "some" && !isHolding ? (
          <GetSome coin={from} known={known} />
        ) : blocks ? (
          <WayOnButton problem={problem} again={() => swap.retry()} seeActivity={() => model.seeActivity()} id="swap-retry" />
        ) : (
          <Approve
            approving={swap.approving}
            verb={t("button|Swap")}
            going={t("Swapping")}
            first={t("Getting the final price")}
            waitsFor={stop ? waitingFor(stop) : waitsFor(swap, from)}
            isBusy={isQuoting}
            purpose={quote && to ? t("Enter your wallet password to swap {pay} for at least {minimum}.", { pay: exactOf(from, quote.request.pay), minimum: amountOf(to, quote.minimum) }) : ""}
            submit={(approval) => swap.submit(approval)}
          />
        )}
      </Foot>
      {state.moved && to && <MovedSheet swap={swap} to={to} />}
    </>
  );
}

function waitsFor(swap: SwapModel, from: Coin): string | null {
  const { problem, to, pay, isQuoting } = swap.state;
  if (problem?.kind === "notEnough") return t("Not enough {coin}", { coin: from.symbol });
  if (problem?.kind === "needsFee") return t("Leave some for the fee");
  if (problem?.kind === "belowMinimum") return t("Too small to swap");
  if (!to) return t("Pick a coin");
  if (isZero(pay)) return t("Enter an amount");
  if (swap.isReady) return null;
  return isQuoting ? t("Getting a price") : t("Waiting for a price");
}

function PayCard({ swap, coin, known }: { swap: SwapModel; coin: Coin; known: Known }) {
  const { text, pay, unread: pasted, problem, isOpen } = useStore(swap, (s) => s);
  const last = useWallet((s) => s.snapshot);
  const value = worth(coin, pay);
  const isWrong = (pasted !== null || isAboutAmount(problem)) && known !== "unread";
  const have = (amount: Amount) => (isZero(amount) ? `0 ${coin.symbol}` : amountOf(coin, amount));
  const note =
    known === "unread"
      ? unread(last)
      : pasted
        ? unreadNote(pasted)
        : problem?.kind === "notEnough"
        ? t("You only have {amount}", { amount: have(problem.have) })
        : problem?.kind === "needsFee"
          ? t("Keep {amount} for the fee", { amount: amountOf(coin, problem.keep) })
          : problem?.kind === "belowMinimum"
            ? problem.minimum
              ? t("The smallest is {amount}", { amount: amountOf(coin, problem.minimum) })
              : t("Too small to swap")
            : t("You have {amount}", { amount: have(coin.balance) });
  const enter = { "data-enter": "fade", "data-leave": "" } as const;
  return (
    <section className="card pay" data-glide="pay">
      <span className="ground" data-glide={swap.grounds.pay} data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
      <div className="card-line" {...enter}>
        <h2 className="card-label">{t("You pay")}</h2>
        <span className={isWrong ? "card-note wrong" : "card-note"} role={isWrong ? "alert" : undefined} data-testid="pay-note">
          {note}
        </span>
      </div>
      <div className="card-line">
        <span className="amount-room" {...enter}>
          <AmountInput text={text} label={t("Amount of {coin} to pay", { coin: coin.symbol })} isWrong={isWrong} onType={(raw) => swap.type(raw)} />
        </span>
        <span className="pill">
          <span className="pill-ground" {...enter} />
          <span className="pill-mark" data-glide={`icon-${coin.id}`} data-glide-as="size" data-enter="fade" data-enter-wait={120} data-leave="">
            <CoinIcon coin={coin} />
          </span>
          <span className="pill-name" data-glide={`name-${coin.id}`} data-enter="fade" data-enter-wait={120} data-leave="">
            {coin.symbol}
          </span>
        </span>
      </div>
      <p className="card-worth" {...enter}>
        {value === null ? t("No price") : dollars(value)}
      </p>
      {!isOpen && <Share swap={swap} coin={coin} />}
    </section>
  );
}

/** Slide, tap a share or type. Max is everything, down to the last unit. */
function Share({ swap, coin }: { swap: SwapModel; coin: Coin }) {
  const { percent } = swap;
  const take = (share: number) => {
    if (Math.floor(share / 25) !== Math.floor(percent / 25) || share === 100) pick();
    swap.take(share);
  };
  return (
    <div className="share" data-enter="fade" data-leave="" data-within={swap.grounds.pay}>
      <input
        type="range"
        className="slider"
        min={0}
        max={100}
        step={1}
        value={percent}
        style={{ "--share": percent / 100 } as React.CSSProperties}
        aria-label={t("Share of your {coin}", { coin: coin.symbol })}
        aria-valuetext={`${ratePercent(percent / 100)}, ${amountOf(coin, swap.state.pay)}`}
        disabled={isZero(coin.spendable)}
        data-testid="slider"
        onChange={(event) => take(Number(event.target.value))}
      />
      <div className="shares">
        {[25, 50, 100].map((share) => (
          <button key={share} type="button" className="share-tile" disabled={isZero(coin.spendable)} data-testid={share === 100 ? "max" : `share-${share}`} onClick={() => take(share)}>
            {share === 100 ? t("Max") : ratePercent(share / 100)}
          </button>
        ))}
      </div>
    </div>
  );
}

function GetCard({ swap, from, to }: { swap: SwapModel; from: Coin; to: Coin | undefined }) {
  const { model, face } = useApp();
  const { quote, problem, pay } = useStore(swap, (s) => s);
  const isFirm = swap.isReady;
  const guess = to && !isZero(pay) ? estimate(from, to, pay) : 0;
  const get = quote && !problem ? toNumber(quote.get) : guess;
  const value = quote && !problem && to ? worth(to, quote.get) : guess !== null && to?.price != null ? guess * to.price : null;
  const outage = stopsSwap(useWallet((s) => s.outages), from, to);
  // Said before anybody types, and not only once a price fails to come. A price that does come takes its place.
  const stop = problem && !isAboutAmount(problem) ? problem : outage && !isFirm ? asProblem(outage, from, to) : null;
  const message = stop && sentence(stop, face, swap.state.hasTried);
  // With the keyboard up a small phone has no room for it, and what is wrong with the amount is what they need while they type.
  const why = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // Its answer is nothing to hand back: a newer browser gives a promise here.
    void why.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  const places = get === null || get < 1 ? 6 : get >= 1000 ? 2 : 4;
  const enter = { "data-enter": "fade", "data-leave": "" } as const;
  const label = (
    <h2 className="card-label" {...enter}>
      {t("You get")}
    </h2>
  );
  const pill = (
    <button type="button" className="pill" aria-label={to ? t("You get {coin}. Pick another coin", { coin: to.symbol }) : t("Pick a coin")} data-testid="get-coin" onClick={() => model.show({ at: "swap", picking: true })}>
      <span className="pill-ground" {...enter} />
      {to ? (
        <>
          <span className="pill-mark" data-glide={`icon-${to.id}`} data-glide-as="size" data-enter="fade" data-enter-wait={120} data-leave="">
            <CoinIcon coin={to} />
          </span>
          <span className="pill-name" data-glide={`name-${to.id}`} data-enter="fade" data-enter-wait={120} data-leave="">
            {to.symbol}
          </span>
        </>
      ) : (
        <span className="pill-name">{t("Pick a coin")}</span>
      )}
      <span className="pill-turn" {...enter}>
        <Icon name="chevronDown" size={18} />
      </span>
    </button>
  );
  return (
    <section className="card get" data-guide="get" data-glide="get" data-firm={isFirm || undefined}>
      <span className="ground" data-glide={swap.grounds.get} data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
      <FlipButton isOn={model.canFlipSwap} flip={() => model.flipSwap()} />
      {message ? (
        <>
          <div className="card-line">
            {label}
            {pill}
          </div>
          {/* All of the card's width: beside the coin the same words take twice the lines. */}
          <p ref={why} className="card-message" role="alert" data-testid="get-note" {...enter}>
            {message}
          </p>
        </>
      ) : (
        <>
          {label}
          <div className="card-line">
            <span className="amount-room" {...enter}>
              <span className="get-number fits" style={fitting(get === null ? "..." : new Intl.NumberFormat(intl(), { maximumFractionDigits: places }).format(get))} data-testid="get">
                {get === null ? "..." : <RollingNumber value={get} places={places} />}
              </span>
            </span>
            {pill}
          </div>
        </>
      )}
      {(!message || (stop?.kind === "paused" && outage?.since)) && (
        <p className="card-worth" {...enter}>
          {message ? t("Paused since {time}", { time: dayAndTime(new Date(outage!.since!)) }) : value === null ? t("No price") : <RollingDollars value={value} />}
        </p>
      )}
    </section>
  );
}

/** Between the two cards, over the gap: the coins trade places. It turns half a turn each time. */
function FlipButton({ isOn, flip }: { isOn: boolean; flip: () => void }) {
  const [turns, setTurns] = useState(0);
  return (
    <button
      type="button"
      className="flip"
      style={{ "--turns": turns } as React.CSSProperties}
      aria-label={t("Swap the other way")}
      disabled={!isOn}
      data-enter="fade"
      data-leave=""
      data-testid="swap-flip"
      onClick={() => {
        setTurns(turns + 1);
        flip();
      }}
    >
      <Icon name="swap" size={18} />
    </button>
  );
}

/** Shown in grey until the real price is here. Never what is approved. Null when a price is missing, which is not the same as nothing. */
const estimate = (from: Coin, to: Coin, pay: Amount): number | null => (from.price !== null && to.price ? (toNumber(pay) * from.price) / to.price : null);

function Details({ swap, from, to }: { swap: SwapModel; from: Coin; to: Coin }) {
  const { quote, isOpen, slippage } = useStore(swap, (s) => s);
  if (!quote) return null;
  const least = amountOf(to, quote.minimum);
  if (!isOpen) {
    return (
      <button type="button" className="details-line" aria-expanded={false} data-enter="fade" data-enter-wait={0} data-leave="" data-testid="details" onClick={() => swap.fold(true)}>
        <span className="details-least">{t("You'll get at least {amount}", { amount: least })}</span>
        <span className="details-turn">
          {t("Details")} <Icon name="chevronDown" size={18} />
        </span>
      </button>
    );
  }
  const { fee, share, shareRate } = quote;
  return (
    <section className="card details" data-enter="rise" data-enter-wait={60} data-leave="down">
      <button type="button" className="details-head" aria-expanded={true} data-testid="details" onClick={() => swap.fold(false)}>
        {t("Details")} <Icon name="chevronUp" size={20} />
      </button>
      <dl className="facts">
        <div>
          <dt>{t("Price may slip")}</dt>
          <dd>
            <Segments label={t("Price may slip")} options={slippages} value={slippage} show={(s) => ratePercent(s)} onPick={(s) => swap.slip(s)} />
          </dd>
        </div>
        <div>
          <dt>{t("You'll get at least")}</dt>
          <dd data-testid="minimum">{least}</dd>
        </div>
        <div>
          <dt>{t("Rate")}</dt>
          <dd>{rate(from, quote.request.pay, to, quote.get)}</dd>
        </div>
        {/* By what this very quote takes, and not by what it should. */}
        {share && shareRate ? (
          <>
            <div>
              <dt>{t("Ryme's fee, {percent}", { percent: ratePercent(shareRate) })}</dt>
              <dd data-testid="ryme-fee">{dollarsAndCents(share)}</dd>
            </div>
            <div>
              <dt>{t("Swap service")}</dt>
              <dd>{fee === null ? t("Unknown") : dollarsAndCents(Math.max(0, fee - share))}</dd>
            </div>
          </>
        ) : (
          <div>
            <dt>{t("Fee")}</dt>
            <dd data-testid="fee">{fee === null ? t("Unknown") : dollarsAndCents(fee)}</dd>
          </div>
        )}
        <div>
          <dt>{t("Time")}</dt>
          <dd>{t("About 10 seconds")}</dd>
        </div>
      </dl>
    </section>
  );
}
