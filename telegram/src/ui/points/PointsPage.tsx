import { type CSSProperties, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { telegram } from "../../telegram/webapp";
import type { PointsTask, WalletProblem } from "../../wallet";
import { useApp, useWallet } from "../context";
import { digits, dollarsAndCents } from "../format";
import { glide, reducedMotion } from "../glide";
import { t, tn, tp } from "../i18n";
import { PasswordSheet } from "../kit/Approve";
import { Button } from "../kit/Button";
import { Fold } from "../kit/Fold";
import { RollingNumber } from "../kit/Rolling";
import { Spinner } from "../kit/Spinner";
import { problemOf } from "../problems";
import { sight, succeeded, useSight } from "../shell";
import { useStore } from "../store";
import { consent } from "../words";
import { CubeScene, landing } from "./CubeScene";
import { EarnRow } from "./EarnRow";
import type { PointsModel } from "./model";
import { Sweep } from "./Sweep";
import { TaskSheet } from "./TaskSheet";
import { butGram, everyDollarRules, wayTitle, wordsFor } from "./tasks";
import { fine, full, hundredths, one, pointsText, secondsTo, smallest } from "./units";
import "../styles/points.css";

export { prepareCubes } from "./CubeScene";

const wait = (seconds: number) => new Promise<void>((resolve) => setTimeout(resolve, seconds * 1000));

/** What you have, what fills by itself, and what earns more. Black on top, so it feels like another room. */
export function PointsPage() {
  const { model } = useApp(), { points } = model;
  const { isOn, state, trouble, isAsking, came } = useStore(points, (s) => s);
  const isCovered = useWallet((s) => s.page !== null);
  const [claim, setClaim] = useState<{ cubes: number; at: number } | null>(null);
  const [isClaiming, setClaiming] = useState(false);
  const [claims, setClaims] = useState(0);
  const [isScrolled, setScrolled] = useState(false);
  const [asksPassword, setAsksPassword] = useState(false);
  const page = useRef<HTMLElement>(null);
  /** Whether the white part has come up to the bar, whose fade takes its colour. */
  const [isWhite, setWhite] = useState(false);
  const look = () => {
    const room = page.current;
    if (room) setWhite(room.querySelector(".points-earn")!.getBoundingClientRect().top < room.getBoundingClientRect().bottom - 70);
  };
  useLayoutEffect(look);
  useBlackHeader(page, !isCovered);
  useTicks(5_000);
  const visit = () => void points.visit();
  useEffect(visit, [points, isOn]);
  useSight(() => undefined, visit);

  const { drip, extra, ready } = points;
  /** The small cubes: one for something, more for a fuller drip, and more again for what swaps and tasks brought. */
  const waiting = isOn && ready >= smallest ? Math.min(8, 1 + Math.floor((drip * 3) / full) + Math.floor(Math.log2(hundredths(extra) + 1))) : 0;

  /** The server first. Then the small cubes go in, and the number only moves once they have landed. */
  const take = async () => {
    if (isClaiming || claim) return;
    setClaiming(true);
    const claimed = await points.claim();
    setClaiming(false);
    if (!claimed) return;
    const isStill = reducedMotion();
    setClaim({ cubes: waiting, at: performance.now() });
    telegram()?.HapticFeedback.impactOccurred("soft");
    if (!isStill) await wait(landing);
    points.show(claimed);
    succeeded();
    if (!isStill) {
      setClaims((count) => count + 1);
      await wait(1.2);
    }
    setClaim(null);
  };

  const canClaim = !claim && ready >= smallest, isKnown = isOn && state !== null;
  let foot: ReactNode = null;
  if (!points.isOpen || trouble === "tomorrow") foot = null;
  else if (isOn === false) foot = <Button id="points-start" onClick={() => points.turn(true)}>{t("Start earning")}</Button>;
  else if (trouble === "locked") foot = <Button id="points-password" onClick={() => setAsksPassword(true)}>{t("Enter my password")}</Button>;
  else if (trouble && !isClaiming) {
    foot = (
      <>
        {state && <p className="points-line" data-testid="points-trouble">{trouble === "refused" ? t("Ryme's server can't count right now.") : t("No connection. Your points keep filling.")}</p>}
        <Button look="white" id="points-again" isBusy={isAsking} onClick={visit}>{t("Try again")}</Button>
      </>
    );
  } else if (!came) {
    foot = (
      <div className="points-looking" role="status" aria-label={t("Counting your points")} data-testid="points-looking">
        <Spinner />
      </div>
    );
  } else {
    foot = (
      <>
        <Drip points={points} extra={extra} />
        <div className="points-claim">
          <div className="points-take" data-on={canClaim || undefined} inert={!canClaim}>
            <Button id="claim" isBusy={isClaiming} onClick={() => void take()}>
              <span>{tn("Claim {amount} {points}", { amount: pointsText(ready), points: <span className="spoken">{t("unit|points")}</span> })}</span>
            </Button>
          </div>
          <p className="points-none" data-on={(!canClaim && !claim) || undefined} aria-hidden={canClaim || claim !== null} data-testid="nothing-to-claim">
            {state!.balance >= smallest
              ? t("All claimed. Come back in a day for {points} more.", { points: pointsText(full) })
              : t("It fills by itself. The first {points} is ready in {minutes} min.", { points: pointsText(smallest), minutes: Math.max(1, Math.ceil(secondsTo(smallest, drip) / 60)) })}
          </p>
        </div>
      </>
    );
  }

  const balance = pointsText(state?.balance ?? 0);
  return (
    <>
      <main className="points-page" ref={page} data-testid="points" onScroll={(event) => (setScrolled(event.currentTarget.scrollTop > 60), look())}>
        <div className="points-clock" data-on={isScrolled || undefined} />
        <section className="points-hero">
          <CubeScene waiting={claim?.cubes ?? waiting} claimedAt={claim?.at ?? null} />
          <h1 className="points-title">{t("Points")}</h1>
          {isKnown ? (
            <>
              <p className="points-balance" data-testid="points-balance" style={{ "--letters": balance.length } as CSSProperties}>
                <span aria-hidden="true">
                  <RollingNumber value={hundredths(state.balance)} places={2} />
                  {claims > 0 && <Sweep key={claims} />}
                </span>
                <span className="spoken">{tp(hundredths(state.balance), { one: "{points} points", other: "{points} points" }, { points: balance })}</span>
              </p>
              <p className="points-under" aria-hidden="true">
                {t("Your points")}
              </p>
            </>
          ) : (
            <Note {...noteFor(points.isOpen, isOn, trouble)} />
          )}
          <div className="points-foot">{foot}</div>
        </section>
        <Earn page={page} />
        {asksPassword && (
          <PasswordSheet
            title={t("Your password")}
            text={t("Enter your wallet password once, so that your points can be counted on this phone.")}
            action={t("Continue")}
            submit={(password) => model.service.unlock({ kind: "password", password }).then(() => (visit(), null), (error: unknown): WalletProblem => problemOf(error))}
            close={() => setAsksPassword(false)}
          />
        )}
      </main>
      <div className="tab-fade dark" data-off={isWhite || undefined} />
      <div className="tab-fade" data-off={!isWhite || undefined} />
    </>
  );
}

/** Where the number would be, when there is none. */
function Note({ title, text }: { title: string; text: string }) {
  return (
    <div className="points-note" data-testid="points-note">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}

function noteFor(isOpen: boolean, isOn: boolean | null, trouble: string | null): { title: string; text: string } {
  if (!isOpen) return { title: t("Opening soon"), text: t("Points aren't open yet. What you swap until then counts too.") };
  if (isOn === false) return { title: t("Earn points"), text: consent() };
  if (trouble === "locked") return { title: t("Your password, once"), text: t("Your points belong to your seed phrase, and Face ID doesn't open that in Telegram. Your password does, and once is enough.") };
  if (trouble === "refused") return { title: t("Can't count right now"), text: t("Ryme's server doesn't take this wallet at the moment. Your money is fine.") };
  if (trouble === "tomorrow") return { title: t("Try again tomorrow"), text: t("This Telegram account has started points for enough new wallets today. Your wallet works as always, and what you swap until then counts too.") };
  if (trouble) return { title: t("No connection"), text: t("Your points are safe, and they keep filling.") };
  return { title: t("One moment"), text: t("Counting your points.") };
}

/** How full the day is. It only shows what the server's clock says. */
function Drip({ points, extra }: { points: PointsModel; extra: number }) {
  // About ten times a second, so the last digit runs.
  useTicks(100);
  const { drip } = points, minutes = Math.ceil(secondsTo(full, drip) / 60);
  return (
    <div className="drip" data-testid="drip">
      <span className="drip-bar" data-some={drip > 0 || undefined} style={{ "--share": drip / full } as CSSProperties} />
      <p>
        <span>{t("{reached} of {goal}", { reached: digits(fine(drip)), goal: digits(fine(full)) })}</span>
        <span>{minutes <= 0 ? t("Full") : minutes < 60 ? t("Full in {minutes} min", { minutes }) : t("Full in {hours} h", { hours: Math.round(minutes / 60) })}</span>
      </p>
      {extra >= smallest && (
        <p>
          <span>{t("From swaps and tasks")}</span>
          <span>+{pointsText(extra)}</span>
        </p>
      )}
    </div>
  );
}

function Earn({ page }: { page: RefObject<HTMLElement | null> }) {
  const { model } = useApp(), { points } = model;
  const { state, trouble, came, checking, checked } = useStore(points, (s) => s);
  const [showsRest, setShowsRest] = useState(false);
  const [showsRules, setShowsRules] = useState(false);
  const tasks = (state?.tasks ?? []).filter((task) => wordsFor(task));
  // The three on top are picked when the first answer is here, so a row that gets done stays where it is.
  const first = useRef<readonly string[]>([]);
  if (first.current.length === 0) first.current = tasks.filter(({ isDone }) => !isDone).slice(0, 3).map(({ id }) => id);
  const rest = tasks.filter(({ id }) => !first.current.includes(id));
  // What can still be done before what is done.
  const folded = [...rest.filter(({ isDone }) => !isDone), ...rest.filter(({ isDone }) => isDone)];
  useEffect(() => {
    if (!showsRules) return;
    // Once it is as tall as it gets, or its end stays under the tab bar.
    const timer = setTimeout(() => page.current?.scrollTo({ top: page.current.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" }), 80);
    return () => clearTimeout(timer);
  }, [showsRules, page]);

  const ways = {
    swap: () => model.startSwap(),
    receive: () => model.go({ at: "receive", coin: null }),
    send: () => model.go({ at: "send", coin: null }),
    top: () => page.current?.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }),
  };
  // Which sheet is up: a task by its id, or every dollar. It reads the task from the latest answer, so a check shows in it.
  const [shown, setShown] = useState<string | null>(null);
  const show = (which: string | null) => glide(() => setShown(which));
  const checkOf = (task: PointsTask) => (came && !trouble ? () => void points.check(task.id) : undefined);
  const row = (task: PointsTask, isOnCard = false) => {
    const { icon, title, note, parts } = wordsFor(task, checked.includes(task.id))!, check = checkOf(task);
    return (
      <EarnRow
        key={task.id} id={task.id} icon={icon} title={title} note={note} parts={parts} points={task.points} share={task.reached / task.goal} isDone={task.isDone} isChecking={checking.includes(task.id)} isOnCard={isOnCard}
        open={() => show(task.id)} {...(check ? { check } : {})}
      />
    );
  };
  const swapped = state?.swapped ?? 0, dollarNote = swapped > 0 ? t("{amount} so far", { amount: dollarsAndCents(swapped) }) : butGram();
  const sheet = () => {
    // The sheet goes first, then the page it leads to comes.
    const leave = (go: () => void) => () => (show(null), go());
    if (shown === "every") {
      return <TaskSheet icon="swap" title={t("Every dollar you swap")} note={dollarNote} points={one / 10} share={null} isDone={false} isChecking={false} rules={everyDollarRules()} way={wayTitle("swap")} go={leave(ways.swap)} close={() => show(null)} />;
    }
    const task = tasks.find(({ id }) => id === shown), words = task && wordsFor(task, checked.includes(task.id));
    if (!task || !words) return null;
    const check = checkOf(task);
    return (
      <TaskSheet
        icon={words.icon} title={words.title} note={words.note} points={task.points} share={task.reached / task.goal} isDone={task.isDone} isChecking={checking.includes(task.id)}
        rules={words.rules} way={wayTitle(words.way)} go={leave(ways[words.way])} {...(check ? { check } : {})} close={() => show(null)}
      />
    );
  };
  return (
    <section className="points-earn">
      <h2>{t("Earn more")}</h2>
      <EarnRow icon="swap" title={t("Every dollar you swap")} note={dollarNote} points={one / 10} open={() => show("every")} />
      {tasks.filter(({ id }) => first.current.includes(id)).map((task) => row(task))}
      {folded.length > 0 && (
        <Fold title={tp(folded.length, { one: "{count} more way", other: "{count} more ways" })} id="more-tasks" isOpen={showsRest} turn={setShowsRest}>
          {folded.map((task) => row(task, true))}
        </Fold>
      )}
      <Fold title={t("How points work")} id="rules" isOpen={showsRules} turn={setShowsRules}>
        <div className="fold-text">
          <p>{t("One third of a point fills up in a day, then it waits until you claim. Swaps add 0.1 for every dollar, once they are done. GRAM goes over its own network and doesn't count.")}</p>
          <p>{t("Ryme's server counts, with its own clock, from what really happened on NEAR Intents. Your seed phrase brings the same points back on any phone, also in Ryme for iPhone.")}</p>
          <p>{t("Points are not money, and Ryme promises nothing for them.")}</p>
        </div>
      </Fold>
      {shown !== null && sheet()}
    </section>
  );
}

/** The drip moves on while the page is open and somebody looks. */
function useTicks(every: number): void {
  const [, setTurns] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => !sight.state.isAway && setTurns((turns) => turns + 1), every);
    return () => clearInterval(timer);
  }, [every]);
}

/** Telegram's bar is this page's clock: black while the page can be seen, and white again under anything else. */
function useBlackHeader(page: RefObject<HTMLElement | null>, isOn: boolean): void {
  useEffect(() => {
    if (!isOn) return;
    const paint = (isBlack: boolean) => telegram()?.setHeaderColor(isBlack ? "#0b0b0c" : "#ffffff");
    const seen = new IntersectionObserver(([entry]) => paint(entry!.isIntersecting));
    seen.observe(page.current!);
    return () => {
      seen.disconnect();
      paint(false);
    };
  }, [page, isOn]);
}
