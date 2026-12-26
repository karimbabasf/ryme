import { type RefObject, useEffect, useRef } from "react";
import { reducedMotion, springOffset, springSample } from "../glide";
import { springSpan } from "../motion";
import { leaves } from "../tabs/swipe";

/** A finger this far before the page follows it, so that a tap stays a tap. */
const slop = 8;
/** A swipe back starts at the left edge, as everywhere on iPhone. */
const edge = 24;

/** Whether anything between the finger and the page is scrolled down: then a pull down scrolls back first. */
function isScrolled(target: EventTarget | null, room: HTMLElement): boolean {
  for (let at = target instanceof Element ? target : null; at && at !== room.parentElement; at = at.parentElement) if (at.scrollTop > 0) return true;
  return false;
}

/**
 * A page that is done goes when it is pulled down, or pulled aside from the left edge. It follows the finger; let go far enough or fast enough
 * and `leave` takes it from where it is, otherwise it springs back. Telegram's own swipe down is off for the whole app (shell.ts), so the
 * Mini App never closes under it.
 */
export function useSwipeAway(page: RefObject<HTMLElement | null>, leave: () => void): void {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    const outcome = page.current, room = outcome?.parentElement;
    if (!outcome || !room) return;
    // A page over the wallet moves whole, so the wallet shows under it. The swap's own page has nothing under it.
    const element = outcome.closest<HTMLElement>(".page") ?? outcome;
    type Drag = { x: number; y: number; isEdge: boolean; isScrolled: boolean; way: "down" | "side" | null; by: number; speed: number; along: number; time: number };
    let drag: Drag | null = null;
    const place = (way: Drag["way"], by: number) => {
      element.style.transform = by > 0 ? (way === "down" ? `translate3d(0, ${by}px, 0)` : `translate3d(${by}px, 0, 0)`) : "";
    };
    const begin = (event: TouchEvent) => {
      const touch = event.touches[0];
      drag = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY, isEdge: touch.clientX <= edge, isScrolled: isScrolled(event.target, room), way: null, by: 0, speed: 0, along: 0, time: event.timeStamp } : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!drag || !touch) return;
      const across = touch.clientX - drag.x, down = touch.clientY - drag.y;
      if (!drag.way) {
        if (Math.hypot(across, down) < slop) return;
        if (drag.isEdge && across > Math.abs(down)) drag.way = "side";
        else if (!drag.isScrolled && down > Math.abs(across) * 1.2) drag.way = "down";
        else return void (drag = null);
      }
      event.preventDefault();
      const along = drag.way === "down" ? down : across;
      drag.speed = (along - drag.along) / Math.max(1, event.timeStamp - drag.time);
      drag.along = along;
      drag.time = event.timeStamp;
      drag.by = Math.max(0, along - slop);
      place(drag.way, drag.by);
    };
    const end = (event: TouchEvent) => {
      const now = drag;
      drag = null;
      if (!now?.way) return;
      // No tap on a button under the finger once the page has moved.
      if (event.cancelable) event.preventDefault();
      if (event.type === "touchend" && now.by > 0 && leaves(now.by, now.speed)) return latest.current();
      place(now.way, 0);
      if (reducedMotion() || now.by === 0) return;
      const axis = now.way === "down" ? (by: number) => `translate3d(0, ${by.toFixed(2)}px, 0)` : (by: number) => `translate3d(${by.toFixed(2)}px, 0, 0)`;
      element.animate({ transform: springOffset.map((_, i) => axis(springSample({ from: now.by, speed: 0 }, i))), offset: springOffset }, { duration: springSpan * 1000 });
    };
    room.addEventListener("touchstart", begin, { passive: true });
    room.addEventListener("touchmove", move, { passive: false });
    room.addEventListener("touchend", end, { passive: false });
    room.addEventListener("touchcancel", end, { passive: false });
    return () => {
      room.removeEventListener("touchstart", begin);
      room.removeEventListener("touchmove", move);
      room.removeEventListener("touchend", end);
      room.removeEventListener("touchcancel", end);
    };
  }, [page]);
}
