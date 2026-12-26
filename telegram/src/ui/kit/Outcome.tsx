import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Activity } from "../../wallet";
import { useApp } from "../context";
import { t } from "../i18n";
import { say, sight } from "../shell";
import { useStore } from "../store";
import { headline, helpAt, isOver, markOf, slow, steps, story, usualTime, wondersAt } from "../words";
import { Cubes } from "./Cubes";
import { Help } from "./Help";
import { Icon } from "./Icon";
import { Step } from "./Step";
import { useSwipeAway } from "./swipeAway";

/** How a move is going. It never says failed while nobody knows. Pulled down, or aside from the left edge, it goes the way `leave` does. */
export function Outcome({ activity, children, actions, leave }: { activity: Activity; children?: ReactNode; actions: ReactNode; leave: () => void }) {
  const { model } = useApp();
  const page = useRef<HTMLElement>(null);
  useSwipeAway(page, leave);
  const { kind } = activity.status;
  // Its words change by the clock alone when no answer comes.
  usePast(wondersAt(activity));
  const head = headline(activity, model.find);
  const text = story(activity, model.find);
  useEffect(() => say(t("{title}. {text}", { title: head, text })), [head, text]);
  useSeen(activity);
  const isSlow = useSlow(activity), needsHelp = usePast(helpAt(activity));
  const mark = markOf(activity);
  const way = kind === "done" ? [] : steps(activity, model.find);
  return (
    <section ref={page} className="outcome" data-testid="outcome" data-status={kind}>
      <div className="outcome-middle">
        <span className="outcome-mark" data-glide="outcome-mark" data-enter="fade" data-enter-wait={120} data-status={kind}>
          {mark ? (
            <span key={mark} className="outcome-icon" data-enter="fade" data-enter-wait={60} data-leave="">
              <Icon name={mark} size={40} />
            </span>
          ) : (
            <span key="cubes" className="outcome-icon" data-leave="">
              <Cubes size={44} isWorking />
            </span>
          )}
        </span>
        <h1 key={head} className="outcome-title" data-enter="rise" data-enter-wait={150} data-leave="up">
          {head}
        </h1>
        <p key={text} className="outcome-text" data-enter="rise" data-enter-wait={200} data-leave="up" data-testid="outcome-text">
          {text}
        </p>
        {way.length > 0 && (
          <ol className="steps" data-glide="steps" data-enter="rise" data-enter-wait={250} data-leave="up" data-testid="steps">
            {way.map((step, i) => (
              <Step key={i} state={step.state}>
                {step.text}
              </Step>
            ))}
          </ol>
        )}
        {isSlow && (
          <p className="outcome-slow" data-testid="slow">
            {slow()}
          </p>
        )}
        {needsHelp && <Help move={activity} />}
        {children}
      </div>
      <div className="foot">{actions}</div>
    </section>
  );
}

/**
 * Home lets go of a move once its owner has seen how it ended, and nobody is warned of one that was seen to have gone. With the
 * app out of sight nobody has seen anything.
 */
export function useSeen(activity: Activity | null): void {
  const { model } = useApp();
  const isAway = useStore(sight, (s) => s.isAway);
  const shown = isAway ? null : activity;
  useEffect(() => {
    if (!shown) return;
    if (isOver(shown)) model.saw(shown);
    else void model.service.told(shown).catch(() => undefined);
  }, [model, shown]);
}

/** A swap or a send that takes longer than it does as a rule. What comes in from a chain has its own speed. */
function useSlow(activity: Activity): boolean {
  const { what, status, date } = activity;
  const isLive = what.kind !== "received" && (status.kind === "checking" || status.kind === "moving");
  return usePast(isLive ? date.getTime() + usualTime(activity) : null);
}

/** Whether that time has come, and it says so when it does. Never for null. */
export function usePast(time: number | null): boolean {
  const [, setTurns] = useState(0);
  const isPast = time !== null && time <= Date.now();
  useEffect(() => {
    if (time === null || isPast) return;
    const timer = setTimeout(() => setTurns((n) => n + 1), time - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [time, isPast]);
  return isPast;
}
