import { type RefObject, useEffect, useRef, useState } from "react";
import { reducedMotion } from "../glide";
import { stiffness } from "../motion";
import { armed, landed } from "../shell";

/** As on iPhone: let go past 72 points it reads again, and the list rests 60 points down on the cubes while it does. */
export const enough = 72, resting = 60;

/** How far the list follows a finger that pulls it past its top: less and less, as iOS lets a page bounce. */
export const rubber = (by: number, height: number): number => (by <= 0 ? 0 : (1 - 1 / ((by * 0.55) / height + 1)) * height);

/** One spring, the app's own, critically damped. A new goal takes over the speed it had, so the list never stops to turn. */
export function springStep(at: number, speed: number, goal: number, seconds: number): { at: number; speed: number } {
  const from = at - goal, pull = speed + stiffness * from, decay = Math.exp(-stiffness * seconds);
  return { at: goal + (from + pull * seconds) * decay, speed: (pull - stiffness * (from + pull * seconds)) * decay };
}

/** How many of the three cubes have come in: with the finger on the way down, all while it reads, and on the way back as the list goes up. */
export const shown = (at: number, isReading: boolean, isLeaving: boolean): number => (isReading ? 1 : Math.min(1, at / (isLeaving ? resting : enough)));

/**
 * Pull to refresh on the wallet's page. One motion: the finger moves the list, letting go hands it to one spring that rests it on the cubes and,
 * once the numbers are read, takes it back up with the same speed. The new numbers come in while it goes, not after. The page's own bounce is held
 * off while a finger pulls, so no second gap grows under it.
 */
export function usePull(scroller: RefObject<HTMLDivElement | null>, mark: RefObject<HTMLDivElement | null>, isOn: boolean, read: () => Promise<void>): boolean {
  const [isReading, setReading] = useState(false);
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    const view = scroller.current;
    if (!isOn || !view) return;
    const list = () => view.querySelector<HTMLElement>(".home");
    let at = 0, speed = 0, goal = 0, frame = 0, last = 0, reading = false, leaving = false, isLive = true;
    let finger: { x: number; y: number; isOn: boolean | null } | null = null;
    const draw = () => {
      const home = list();
      if (home) home.style.transform = at > 0.25 ? `translate3d(0, ${at.toFixed(2)}px, 0)` : "";
      mark.current?.style.setProperty("--p", shown(at, reading, leaving).toFixed(3));
    };
    const tick = (now: number) => {
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      ({ at, speed } = springStep(at, speed, goal, seconds));
      const isStill = Math.abs(at - goal) < 0.25 && Math.abs(speed) < 5;
      if (isStill) [at, speed] = [goal, 0];
      draw();
      frame = isStill ? 0 : requestAnimationFrame(tick);
      if (isStill && goal === 0) leaving = false;
    };
    const toward = (target: number) => {
      goal = target;
      cancelAnimationFrame(frame);
      if (reducedMotion()) {
        [at, speed] = [target, 0];
        if (target === 0) leaving = false;
        return draw();
      }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      finger = event.touches.length === 1 && touch && view.scrollTop <= 0 && !reading ? { x: touch.clientX, y: touch.clientY, isOn: null } : null;
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!finger || !touch) return;
      const by = touch.clientY - finger.y, side = touch.clientX - finger.x;
      if (finger.isOn === null) {
        if (Math.hypot(by, side) < 6) return;
        // Up the page, or to the side for the next page: not a pull.
        finger.isOn = by > 0 && by > Math.abs(side) && view.scrollTop <= 0;
        if (!finger.isOn) return void (finger = null);
        cancelAnimationFrame(frame);
        leaving = false;
      }
      if (!finger.isOn) return;
      event.preventDefault();
      const was = at;
      [at, speed] = [rubber(by, view.clientHeight), 0];
      if (was < enough && at >= enough) armed();
      draw();
    };
    const end = () => {
      if (!finger?.isOn) return void (finger = null);
      finger = null;
      if (at < enough) return toward(0);
      reading = true;
      setReading(true);
      toward(resting);
      void latest.current().finally(() => {
        if (!isLive) return;
        reading = false;
        leaving = true;
        setReading(false);
        landed();
        toward(0);
      });
    };
    view.addEventListener("touchstart", start, { passive: true });
    view.addEventListener("touchmove", move, { passive: false });
    view.addEventListener("touchend", end);
    view.addEventListener("touchcancel", end);
    return () => {
      view.removeEventListener("touchstart", start);
      view.removeEventListener("touchmove", move);
      view.removeEventListener("touchend", end);
      view.removeEventListener("touchcancel", end);
      isLive = false;
      cancelAnimationFrame(frame);
      [at, speed, reading, leaving] = [0, 0, false, false];
      draw();
      setReading(false);
    };
  }, [isOn, mark, scroller]);
  return isReading;
}
