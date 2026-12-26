import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { telegram } from "../../telegram/webapp";
import { useApp, useWallet } from "../context";
import { isMac } from "../device";
import { settled } from "../glide";
import { t } from "../i18n";
import { Button } from "../kit/Button";
import { ground, say, tap, useBack } from "../shell";
import { type Box, placeOf, ringAround, Springs } from "./spot";
import { type Stop, stops } from "./stops";
import "./guide.css";

/** White under the dark of guide.css: Telegram's own bar goes dark with the page. */
const dark = "#686869";

/**
 * Once around the app, on the app itself: the page goes dark but for the one part that is spoken of, and opens what has to be open for it. Nothing in it
 * can be pressed meanwhile. It ends on the seed phrase, and Skip is always there.
 */
export function Guide() {
  const { model } = useApp();
  const isBackedUp = useWallet((s) => s.isBackedUp);
  const [all] = useState(stops);
  const [at, setAt] = useState(0);
  const [isReady, setReady] = useState(false);
  const stop = all[at]!, isLast = at === all.length - 1, saves = isLast && !isBackedUp && !isMac();

  // Home has to stand still first, or the ring runs after it.
  useEffect(() => {
    let isHere = true;
    void settled().then(() => {
      if (!isHere) return;
      all[0]!.show(model);
      setReady(true);
    });
    return () => void (isHere = false);
  }, [model, all]);

  const go = (next: number) => {
    tap();
    all[next]!.show(model);
    setAt(next);
  };
  const next = () => (isLast ? undefined : go(at + 1));
  const back = () => (at > 0 ? go(at - 1) : model.endGuide());

  useEffect(() => {
    const frame = document.getElementById("frame"), app = telegram();
    if (frame) frame.inert = true;
    app?.setHeaderColor(dark);
    app?.setBottomBarColor(dark);
    return () => {
      if (frame) frame.inert = false;
      app?.setHeaderColor(ground);
      app?.setBottomBarColor(ground);
    };
  }, []);

  if (!isReady) return null;
  return (
    <Spot stop={stop} onTap={next}>
      <Back key={at} back={back} next={next} />
      <Words key={stop.id} stop={stop} at={at} count={all.length} />
      <div className="guide-foot">
        {isLast && !saves ? (
          <Button onClick={() => model.endGuide()} id="guide-done">{t("button|Done")}</Button>
        ) : (
          <>
            <Button look="grey" onClick={() => model.endGuide()} id="guide-skip">{saves ? t("Later") : t("Skip")}</Button>
            {saves ? (
              <Button onClick={() => model.endGuide({ at: "backup", from: { at: "settings" } })} id="guide-back-up">{t("Back up now")}</Button>
            ) : (
              <Button onClick={next} id="guide-next">{t("Next")}</Button>
            )}
          </>
        )}
      </div>
    </Spot>
  );
}

/** Telegram's back button goes one stop back. Mounted anew on each stop, after the page has opened something with a way back of its own. */
function Back({ back, next }: { back: () => void; next: () => void }) {
  useBack(back);
  const latest = useRef({ back, next });
  latest.current = { back, next };
  // On a Mac: the arrows, and Enter where no button has the focus.
  useEffect(() => {
    const press = ({ key, target, repeat }: KeyboardEvent) => {
      if (repeat) return;
      if (key === "ArrowRight" || (key === "Enter" && !(target instanceof HTMLButtonElement))) latest.current.next();
      if (key === "ArrowLeft") latest.current.back();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  return null;
}

function Words({ stop, at, count }: { stop: Stop; at: number; count: number }) {
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => say(words.current?.innerText ?? ""), []);
  return (
    <div ref={words} className="guide-words">
      <div className="guide-head">
        <h2 id="guide-title" className="trade">{stop.title}</h2>
        <span className="guide-steps" role="img" aria-label={t("Step {step} of {steps}", { step: at + 1, steps: count })}>
          {Array.from({ length: count }, (_, i) => <i key={i} data-on={i <= at || undefined} data-now={i === at || undefined} />)}
        </span>
      </div>
      <div className="guide-text trade">{stop.text}</div>
    </div>
  );
}

const edges = ["left", "top", "right", "bottom", "radius"] as const;
type Way = (typeof edges)[number] | "cardTop" | "cardBottom";

/** The dark with its hole, the ring on the edge of it, and the card. All three follow the page on every frame, on the app's spring. */
function Spot({ stop, onTap, children }: { stop: Stop; onTap: () => void; children: React.ReactNode }) {
  const room = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null), shade = useRef<SVGPathElement>(null), ring = useRef<SVGPathElement>(null);
  const [springs] = useState(() => new Springs<Way>());
  useLayoutEffect(() => {
    const part = () => document.querySelector<HTMLElement>(`#frame [data-guide="${stop.part}"]`);
    bringIn(part(), room.current!);
    let frame = 0, drawn = "";
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const now = performance.now(), found = part(), box = found && ringAround(found, stop.isRound === true);
      if (box) for (const edge of edges) springs.aim(edge, box[edge], now, comesFrom(box, edge));
      else springs.forget(...edges);
      const { top, bottom } = placeOf(box, heightOf(card.current!), viewOf(room.current!));
      springs.aim("cardTop", top, now, top + 24);
      springs.aim("cardBottom", bottom, now, bottom + 24);
      const is = (way: Way) => springs.at(way, now), { clientWidth: width, clientHeight: height } = room.current!;
      const hole = box && { left: is("left"), top: is("top"), right: is("right"), bottom: is("bottom"), radius: is("radius") };
      const next = [width, height, is("cardTop"), is("cardBottom"), ...(hole ? Object.values(hole) : [])].join();
      if (next === drawn) return;
      drawn = next;
      shade.current!.setAttribute("d", `M0 0H${width}V${height}H0Z${hole ? outline(hole) : ""}`);
      ring.current!.setAttribute("d", hole ? outline(hole) : "");
      card.current!.style.top = `${is("cardTop").toFixed(2)}px`;
      card.current!.style.height = `${(is("cardBottom") - is("cardTop")).toFixed(2)}px`;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [stop, springs]);
  useEffect(() => card.current?.focus({ preventScroll: true }), []);
  return (
    <div ref={room} className="guide" data-leave="" data-testid="guide" data-stop={stop.id} onClick={onTap}>
      <svg className="guide-dark" aria-hidden="true">
        <path ref={shade} fillRule="evenodd" />
        <path ref={ring} className="guide-ring" data-testid="guide-ring" />
      </svg>
      <div ref={card} className="guide-card" role="dialog" aria-modal="true" aria-labelledby="guide-title" tabIndex={-1} data-testid="guide-card" onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

/** The first ring closes in on its part. */
const comesFrom = (box: Box, edge: keyof Box): number => box[edge] + (edge === "left" || edge === "top" ? -40 : 40);

/** A rounded box, all the way to a circle. */
function outline({ left, top, right, bottom, radius }: Box): string {
  const r = Math.max(0, Math.min(radius, (right - left) / 2, (bottom - top) / 2)), n = (value: number) => value.toFixed(2);
  const turn = (x: number, y: number) => `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`;
  return `M${n(left + r)} ${n(top)}H${n(right - r)}${turn(right, top + r)}V${n(bottom - r)}${turn(right - r, bottom)}H${n(left + r)}${turn(left, bottom - r)}V${n(top + r)}${turn(left + r, top)}Z`;
}

/** All of what is in it, also what does not fit. */
const heightOf = (card: HTMLElement): number => [...card.children].reduce((sum, child) => sum + child.scrollHeight, 0);

/** guide.css says where the card may be, by the padding: `bottom` is over the tab bar, `end` the edge without one. */
function viewOf(room: HTMLElement) {
  const { paddingTop, paddingBottom } = getComputedStyle(room), bottom = room.clientHeight - parseFloat(paddingBottom);
  return { top: parseFloat(paddingTop) + 8, bottom, end: bottom + 72 };
}

/** Under the fold, or behind the bar: the page scrolls until it is in the middle. */
function bringIn(part: HTMLElement | null, room: HTMLElement): void {
  const scroller = part?.closest<HTMLElement>(".scroller");
  if (!part || !scroller) return;
  if (part.dataset.guide === "send" || part.dataset.guide === "receive") scroller.scrollTop = 0;
  const { top, bottom } = ringAround(part, false), view = viewOf(room), from = scroller.getBoundingClientRect().top;
  if (top < from || bottom > view.bottom) scroller.scrollTop += (top + bottom) / 2 - (from + view.bottom) / 2;
}
