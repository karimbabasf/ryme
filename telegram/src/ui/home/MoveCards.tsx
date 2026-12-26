import { type KeyboardEvent, memo, type MouseEvent, type PointerEvent, useRef } from "react";
import type { Activity } from "../../wallet";
import { useApp, useHasSnapshot, useWallet } from "../context";
import { reducedMotion } from "../glide";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import { leaving, revealing } from "../motion";
import { t } from "../i18n";
import { pick } from "../shell";
import { usePast } from "../kit/Outcome";
import { cardName, cardPlace, markOf, steps, wondersAt } from "../words";

/** Money on its way, above the coins. It stays until it has landed and its owner has seen that, also after the app was closed. */
export function MoveCards() {
  const { model } = useApp();
  const moves = useWallet((s) => s.moves);
  // Names come with the first read, or with the last one this phone kept.
  // A coin gets its name with the first read, and a price changes nothing here.
  useHasSnapshot();
  const shown = moves.filter((move) => cardName(move, model.find) !== "");
  if (shown.length === 0) return null;
  return (
    <ul className="moves" aria-label={t("Money on its way")}>
      {shown.map((move) => (
        <MoveCard key={move.id} move={move} />
      ))}
    </ul>
  );
}

const MoveCard = memo(function MoveCard({ move }: { move: Activity }) {
  const { model } = useApp();
  const { kind } = move.status;
  usePast(wondersAt(move));
  const away = useSwipeAway(() => model.saw(move));
  const mark = markOf(move);
  const open = () => model.look(move);
  return (
    <li data-glide={`move-${move.id}`} data-enter="fade" data-enter-wait={revealing} data-leave="" data-ride="list">
      <button type="button" className="move" data-pulls="" data-testid="move" data-status={kind} aria-keyshortcuts="Delete" onClick={open} {...away}>
        <span className="move-line">
          <span className="move-mark" data-status={kind}>
            {mark ? <Icon name={mark} size={20} /> : <Cubes size={26} isWorking />}
          </span>
          <span className="move-words">
            <b>{cardName(move, model.find)}</b>
            <span>{cardPlace(move, model.find)}</span>
          </span>
          <Icon name="chevronRight" size={18} />
        </span>
        <span className="move-steps" aria-hidden="true">
          {steps(move, model.find).map(({ text, state }) => (
            <span key={text} data-state={state} />
          ))}
        </span>
      </button>
    </li>
  );
});

/** As on iPhone: it goes after 90 points, or after 24 when it was thrown, at 600 points a second. */
const enough = 90, thrown = { by: 24, speed: 0.6 };

/** Swiped to either side it leaves, and less than that brings it back. Delete does the same for who has no finger on it. */
function useSwipeAway(leave: () => void) {
  const drag = useRef<{ x: number; y: number; by: number; speed: number; at: number; isOn: boolean } | null>(null);
  const wasDragged = useRef(false);
  const look = (by: number) => ({ translate: `${by}px`, opacity: String(1 - Math.min(Math.abs(by), 320) / 400) });
  const go = async (card: HTMLElement, from: number, to: number) => {
    if (!reducedMotion()) await card.animate([look(from), look(to)], { ...leaving, duration: 180 }).finished.catch(() => undefined);
    Object.assign(card.style, to === 0 ? { translate: "", opacity: "" } : look(to));
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      wasDragged.current = false;
      if (event.isPrimary && event.button === 0) drag.current = { x: event.clientX, y: event.clientY, by: 0, speed: 0, at: event.timeStamp, isOn: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const now = drag.current;
      if (!now) return;
      const by = event.clientX - now.x;
      if (!now.isOn) {
        // A finger that goes down the page scrolls it.
        if (Math.abs(by) < 10 || Math.abs(by) < Math.abs(event.clientY - now.y)) return;
        now.isOn = true;
        wasDragged.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (Math.abs(by) > enough !== Math.abs(now.by) > enough) pick();
      now.speed = (by - now.by) / Math.max(1, event.timeStamp - now.at);
      now.at = event.timeStamp;
      now.by = by;
      Object.assign(event.currentTarget.style, look(by));
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const now = drag.current;
      drag.current = null;
      if (!now?.isOn) return;
      const isThrown = Math.abs(now.by) > thrown.by && Math.abs(now.speed) > thrown.speed && Math.sign(now.speed) === Math.sign(now.by);
      const isLeaving = Math.abs(now.by) > enough || isThrown;
      void go(event.currentTarget, now.by, isLeaving ? Math.sign(now.by) * window.innerWidth : 0).then(() => isLeaving && leave());
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      const now = drag.current;
      drag.current = null;
      if (now?.isOn) void go(event.currentTarget, now.by, 0);
    },
    onClickCapture: (event: MouseEvent) => {
      if (wasDragged.current) event.stopPropagation();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Delete" || event.key === "Backspace") leave();
    },
  };
}
