import { useEffect, useState } from "react";
import type { Coin } from "../../wallet";
import { isZero } from "../../amount";
import { useApp, useWallet } from "../context";
import { ago, amountOf, dollarsAndCents, floorCents, signedDollars, tint } from "../format";
import { CoinIcon } from "../kit/CoinIcon";
import { Icon } from "../kit/Icon";
import { RollingDollars } from "../kit/Rolling";
import { revealing } from "../motion";
import { held, listed, type Stage, total } from "../model";
import { t, tn, tp } from "../i18n";
import { CoinRow } from "./CoinRow";
import { MoveCards } from "./MoveCards";
import { Unread } from "./Unread";
import { warmUp } from "./warm";

export function Home({ stage }: { stage: Exclude<Stage, { at: "swap" }> }) {
  const app = useApp();
  const { model } = app;
  const snapshot = useWallet((s) => s.home);
  const isStale = useWallet((s) => s.isStale);
  const first = snapshot?.coins.find((coin) => coin.hasChart);
  useEffect(() => {
    if (first) warmUp(app, first);
  }, [app, first]);
  const isList = stage.at === "list";
  const rows = listed(snapshot, stage.at === "coin" ? stage.id : null);
  // Nothing in it yet, so Receive is the thing to do.
  const hasNone = snapshot !== null && held(snapshot).length === 0;
  const isEmpty = hasNone && snapshot.moving.size === 0;

  return (
    <main className="home" data-open={!isList || undefined}>
      {isList && <Balance isEmpty={isEmpty} />}
      {isList && !(snapshot === null && isStale) && (
        <div className="actions" data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list">
          <button type="button" className={hasNone ? "button grey" : "button yellow"} data-guide="send" data-testid="send" disabled={snapshot === null} data-waiting={snapshot === null || undefined} onClick={() => model.go({ at: "send", coin: null })}>
            <Icon name="up" /> {t("button|Send")}
          </button>
          <button type="button" className={hasNone ? "button yellow" : "button grey"} data-guide="receive" data-testid="receive" onClick={() => model.go({ at: "receive", coin: null })}>
            <Icon name="down" /> {t("button|Receive")}
          </button>
        </div>
      )}
      {isList && <MoveCards />}
      {snapshot && <WaitingNear coins={snapshot.coins} isHidden={!isList} />}
      {isList && !(snapshot === null && isStale) && (
        <h2 className="list-title" data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list">
          {isEmpty ? t("Prices today") : t("Your coins")}
        </h2>
      )}
      {snapshot === null && <Unread />}
      <ul className="coins" data-glide="list">
        {rows.map((coin) => (
          <CoinRow key={coin.id} coin={coin} shows={stage.at === "coin" && stage.id === coin.id ? stage.shows : null} isStale={isStale} />
        ))}
      </ul>
      {isList && !!snapshot?.unlisted?.length && <Unlisted count={snapshot.unlisted.length} />}
    </main>
  );
}

/** Nothing that is held is left out in silence. No name is shown: anybody can send a thing with any name. */
function Unlisted({ count }: { count: number }) {
  return (
    <p className="unlisted" data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list" data-testid="unlisted">
      {count === 1
        ? t("Also here: one thing Ryme does not know. It has no price and is not counted. Anybody can send such a thing.")
        : tp(count, {
            one: "Also here: {count} thing Ryme does not know. They have no price and are not counted. Anybody can send such a thing.",
            other: "Also here: {count} things Ryme does not know. They have no price and are not counted. Anybody can send such a thing.",
          })}
    </p>
  );
}

function Balance({ isEmpty }: { isEmpty: boolean }) {
  const snapshot = useWallet((s) => s.home);
  const isStale = useWallet((s) => s.isStale);
  useMinutes(isStale);
  if (!snapshot) {
    if (isStale) return null;
    return (
      <section className="balance" data-enter="fade" data-enter-wait={revealing} data-leave="" role="status" aria-label={t("Reading your balance")} data-testid="balance-loading">
        <p className="balance-label">{t("Your balance")}</p>
        <span className="bone bone-total" />
        <span className="bone bone-change" />
      </section>
    );
  }
  const { value, change, unpriced } = total(snapshot);
  return (
    <section className="balance" data-stale={isStale || undefined} data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list">
      <p className="balance-label">
        {label(unpriced, value)}
        {isStale && (
          <span className="chip" data-testid="stale">
            <Icon name="offline" size={14} /> {t("Offline")}
          </span>
        )}
      </p>
      {value === null ? (
        <p className="balance-none" data-testid="no-total">
          {t("No prices right now")}
        </p>
      ) : (
        <p className="total" data-testid="total" data-long={value >= 1_000_000 || undefined}>
          <span aria-hidden="true">
            <RollingDollars value={floorCents(value)} />
          </span>
          <span className="spoken">{dollarsAndCents(value)}</span>
        </p>
      )}
      {isStale ? (
        <p className="balance-change">{t("Prices from {time}", { time: ago(snapshot.readAt) })}</p>
      ) : change !== null ? (
        <p className="balance-change">
          {tn("{change} today", { change: <span className={tint(change)}>{signedDollars(change)}</span> })}
        </p>
      ) : (
        isEmpty && (
          <p className="balance-change" data-testid="first-run">
            {t("Tap Receive to add your first coins")}
          </p>
        )
      )}
    </section>
  );
}

/** Says which coins the number leaves out. */
function label(missing: Coin[], value: number | null): string {
  if (missing.length === 0) return t("Your balance");
  if (value === null) return t("Your coins are below");
  return missing.length === 1
    ? t("Without {coin}, which has no price", { coin: missing[0]!.symbol })
    : tp(missing.length, { one: "Without {count} coin that has no price", other: "Without {count} coins that have no price" });
}

/** Draws an age again while it grows. */
function useMinutes(isOn: boolean): void {
  const [, setTurns] = useState(0);
  useEffect(() => {
    if (!isOn) return;
    const timer = setInterval(() => setTurns((turns) => turns + 1), 30_000);
    return () => clearInterval(timer);
  }, [isOn]);
}

/** NEAR lands at the wallet's own address first. Without this row it would look lost. */
function WaitingNear({ coins, isHidden }: { coins: Coin[]; isHidden: boolean }) {
  const { model } = useApp();
  const waiting = useWallet((s) => s.home?.waitingNear);
  const near = coins.find((coin) => coin.symbol === "NEAR" && coin.isOffered);
  if (isHidden || !waiting || isZero(waiting) || !near) return null;
  return (
    <button type="button" className="waiting" data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list" data-testid="waiting-near" onClick={() => model.go({ at: "receive", coin: near.id })}>
      <CoinIcon coin={near} />
      <span className="waiting-words">
        <b>{t("{amount} arrived", { amount: amountOf(near, waiting) })}</b>
        <span>{t("Tap to bring it into your balance")}</span>
      </span>
      <Icon name="chevronRight" size={18} />
    </button>
  );
}
