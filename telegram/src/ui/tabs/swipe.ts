import { useEffect, useRef } from "react";
import type { Tab } from "../model";

/** The bar's order. */
export const order: readonly Tab[] = ["wallet", "agent", "activity", "points"];

/** Where a swipe to `side` goes: to the left is the next page. To the right on the agent is its list of chats, so nowhere. Null at either end. */
export function besideOf(tab: Tab, side: number, showsChats: boolean): Tab | null {
  if (tab === "agent" && (side > 0 || showsChats)) return null;
  return order[order.indexOf(tab) + (side < 0 ? 1 : -1)] ?? null;
}

/** As on iPhone: it goes after 90 points, or after 24 when it was thrown, at 600 points a second. */
export const leaves = (by: number, speed: number): boolean => Math.abs(by) > 90 || (Math.abs(by) > 24 && Math.abs(speed) > 0.6 && Math.sign(speed) === Math.sign(by));

/** Telegram goes back from the left edge, and that is its own. */
const edge = 20;
/** What has a drag of its own wins: a chart, a card that slides away, the cubes, a slider, and the agent with its list of chats. */
const owners = "[data-pulls], .agent, input, textarea";

/** Whether something under the finger scrolls sideways, like a row of filters wider than the screen. */
function scrollsSideways(target: Element): boolean {
  for (let at: Element | null = target; at; at = at.parentElement) {
    if (at.scrollWidth > at.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(at).overflowX)) return true;
  }
  return false;
}

/**
 * A swipe to the side on one of the four pages, told by `go` with how far it went once it was let go far or fast enough. It is decided once, when
 * the finger has gone 10 points: mostly sideways, or not at all. The page does not follow the finger, as on iPhone.
 */
export function useSideSwipe(isOn: boolean, go: (side: number) => void): void {
  const latest = useRef(go);
  latest.current = go;
  useEffect(() => {
    if (!isOn) return;
    let drag: { id: number; x: number; y: number; by: number; speed: number; at: number; isOn: boolean } | null = null;
    const down = (event: PointerEvent) => {
      drag = null;
      const { target, clientX: x, clientY: y } = event;
      // A mouse marks words.
      if (!event.isPrimary || event.pointerType === "mouse" || x < edge || !(target instanceof Element)) return;
      if (!target.closest(".stage, .tab-page, .tab-bar") || target.closest(owners) || scrollsSideways(target)) return;
      drag = { id: event.pointerId, x, y, by: 0, speed: 0, at: event.timeStamp, isOn: false };
    };
    const move = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const by = event.clientX - drag.x, down = event.clientY - drag.y;
      if (!drag.isOn) {
        if (Math.hypot(by, down) < 10) return;
        if (Math.abs(by) <= Math.abs(down) * 1.2) return void (drag = null);
        drag.isOn = true;
      }
      drag.speed = (by - drag.by) / Math.max(1, event.timeStamp - drag.at);
      drag.at = event.timeStamp;
      drag.by = by;
    };
    const up = (event: PointerEvent) => {
      const now = drag;
      if (!now || event.pointerId !== now.id) return;
      drag = null;
      if (now.isOn && leaves(now.by, now.speed)) latest.current(now.by);
    };
    const cancel = () => void (drag = null);
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [isOn]);
}
