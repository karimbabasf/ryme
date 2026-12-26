import { type ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { reducedMotion, springOffset, springSample } from "../glide";
import { springSpan } from "../motion";
import { useBack } from "../shell";

let open = 0;

/**
 * A question over the page. It comes up from below on the app's spring, and the page behind it stops answering. `canDrag`: a sheet that only
 * tells something also goes when it is pulled down, as on iPhone. A sheet that asks for a yes waits for a button.
 */
export function Sheet({ title, icon, under, isSmall = false, canDrag = false, close, children }: { title: string; icon?: ReactNode; under?: ReactNode; isSmall?: boolean; canDrag?: boolean; close: () => void; children: ReactNode }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const asked = useRef(title);
  useBack(close);
  usePullDown(panel, canDrag, close);
  // Another question on the same sheet: whoever listens starts at its title.
  useEffect(() => {
    if (asked.current === title) return;
    asked.current = title;
    panel.current?.focus({ preventScroll: true });
  }, [title]);
  useEffect(() => {
    const frame = document.getElementById("frame");
    const before = document.activeElement as HTMLElement | null;
    open += 1;
    if (frame) frame.inert = true;
    const wants = panel.current?.querySelector<HTMLElement>("input") ?? panel.current;
    wants?.focus({ preventScroll: true });
    return () => {
      open -= 1;
      if (open === 0 && frame) frame.inert = false;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="sheet-room" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="scrim" data-enter="fade" data-enter-wait={0} data-leave="" onClick={close} />
      <div ref={panel} className="sheet" tabIndex={-1} data-glide="sheet" data-enter="sheet" data-leave="sheet" data-testid="sheet">
        <span className="grabber" />
        <h2 id={id} className={icon ? "sheet-title with-icon" : isSmall ? "sheet-title small" : "sheet-title"}>
          {icon}
          {under === undefined ? (
            title
          ) : (
            <span className="sheet-title-words">
              {title}
              <span className="sheet-under">{under}</span>
            </span>
          )}
        </h2>
        {children}
      </div>
    </div>,
    document.getElementById("sheets")!,
  );
}

/** A finger this far down before the sheet follows it, so that a tap stays a tap. */
const slop = 8;

/** Follows a finger down from the top of the sheet. Let go far enough or fast enough and it goes from where it is, otherwise it springs back. */
function usePullDown(panel: React.RefObject<HTMLDivElement | null>, isOn: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const sheet = panel.current, scrim = sheet?.previousElementSibling as HTMLElement | null | undefined;
    if (!isOn || !sheet) return;
    let start: { y: number; time: number } | null = null, pulled = 0, speed = 0, last = { y: 0, time: 0 };
    const follow = (by: number) => {
      sheet.style.transform = by > 0 ? `translateY(${by}px)` : "";
      if (scrim) scrim.style.opacity = by > 0 ? String(Math.max(0, 1 - by / sheet.offsetHeight)) : "";
    };
    const begin = (event: TouchEvent) => {
      const touch = event.touches[0];
      // A sheet scrolled down scrolls back first.
      start = event.touches.length === 1 && touch && sheet.scrollTop <= 0 ? { y: touch.clientY, time: event.timeStamp } : null;
      [pulled, speed] = [0, 0];
      if (start) last = start;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const by = touch.clientY - start.y;
      if (pulled === 0 && by < slop) {
        // Up first is a scroll of the sheet.
        if (by < -slop) start = null;
        return;
      }
      event.preventDefault();
      pulled = Math.max(0, by - slop);
      speed = (touch.clientY - last.y) / Math.max(1, event.timeStamp - last.time);
      last = { y: touch.clientY, time: event.timeStamp };
      follow(pulled);
    };
    const end = () => {
      if (!start) return;
      start = null;
      if (pulled === 0) return;
      // The glide that takes it away measures it where it is, and lets it fall on from there.
      if (pulled > Math.min(120, sheet.offsetHeight / 3) || speed > 0.5) return latest.current();
      const from = pulled;
      follow(0);
      if (reducedMotion()) return;
      sheet.animate({ transform: springOffset.map((_, i) => `translateY(${springSample({ from, speed: 0 }, i).toFixed(2)}px)`), offset: springOffset }, { duration: springSpan * 1000 });
    };
    sheet.addEventListener("touchstart", begin, { passive: true });
    sheet.addEventListener("touchmove", move, { passive: false });
    sheet.addEventListener("touchend", end);
    sheet.addEventListener("touchcancel", end);
    return () => {
      sheet.removeEventListener("touchstart", begin);
      sheet.removeEventListener("touchmove", move);
      sheet.removeEventListener("touchend", end);
      sheet.removeEventListener("touchcancel", end);
    };
  }, [panel, isOn]);
}
