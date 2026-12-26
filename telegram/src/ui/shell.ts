import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { telegram, type TelegramWebApp } from "../telegram/webapp";
import { isMac } from "./device";
import { Store } from "./store";

/** What Telegram puts around the page: its back button, its edges, its haptics, its scanner. */
export const ground = "#ffffff";

export function startShell(): void {
  const app = telegram();
  // iOS shows :active only on a page that listens for touches.
  document.addEventListener("touchstart", () => {}, { passive: true });
  fitKeyboard(app);
  tapAwayFromKeyboard();
  fitText(app?.platform);
  fitEnd(app?.platform);
  // A window on a Mac is shorter than a phone, and start.css sets the first pages for it.
  document.documentElement.toggleAttribute("data-mac", app?.platform === "macos");
  watchSight(app);
  if (!app) return;
  app.setHeaderColor(ground);
  app.setBackgroundColor(ground);
  app.setBottomBarColor(ground);
  app.expand();
  app.disableVerticalSwipes();
  app.ready();
}

/**
 * Who can see the page. `isAway`: nobody, because another app is in front or Telegram put this one aside, where the page
 * may go on running. `isCovered`: also when something only lies over it, like the app switcher. Nothing secret shows then. `isHidden`: the phone
 * itself says that the page is out of sight.
 */
export const sight = new Store({ isAway: document.hidden, isCovered: document.hidden, isHidden: document.hidden });

function watchSight(app: TelegramWebApp | null): void {
  let isAside = false, isBlurred = false;
  const look = () => {
    const isHidden = document.hidden, isAway = isHidden || isAside, isCovered = isAway || isBlurred, was = sight.state;
    if (isAway !== was.isAway || isCovered !== was.isCovered || isHidden !== was.isHidden) sight.set({ isAway, isCovered, isHidden });
  };
  const blurred = (now: boolean) => () => {
    isBlurred = now;
    look();
  };
  const aside = (now: boolean) => () => {
    isAside = now;
    look();
  };
  app?.onEvent("deactivated", aside(true));
  app?.onEvent("activated", aside(false));
  document.addEventListener("visibilitychange", look);
  for (const event of ["blur", "pagehide"]) window.addEventListener(event, blurred(true));
  // A web view does not always hear that it has the focus again. Whoever touches the page is back.
  for (const event of ["focus", "pageshow", "pointerdown"]) window.addEventListener(event, blurred(false), true);
}

/** Runs `away` when nobody can see the page any more, and `back` when somebody can. */
export function useSight(away: () => void, back?: () => void): void {
  const latest = useRef({ away, back });
  latest.current = { away, back };
  useEffect(() => {
    let { isAway } = sight.state;
    return sight.subscribe(() => {
      if (sight.state.isAway === isAway) return;
      isAway = sight.state.isAway;
      // At once: a page that is put away may be stopped before the next turn.
      flushSync(() => (isAway ? latest.current.away() : latest.current.back?.()));
    });
  }, []);
}

/**
 * The page is exactly as tall as what the keyboard leaves free, so the button at its end is never covered, and otherwise as tall as the screen.
 * A smaller sight of the page alone is no keyboard: only one that came for a field of this page, while it has the cursor, counts. An iPhone's
 * own Face ID and passcode screens tell the web view of their keyboard and never take it back, and a keyboard can go without a word: the page
 * then stopped halfway down, with the scrim of the password sheet over the top half and white under it (2026-12-20).
 */
function fitKeyboard(app: TelegramWebApp | null): void {
  const view = window.visualViewport;
  if (!view) return;
  // Some phones shrink the whole page for the keyboard, some only what is seen of it. Both are less than the tallest so far.
  let tallest = { width: 0, height: 0 };
  // From the moment a field takes the cursor until none has it. `isTapped`: a finger put it there, so a keyboard comes even if the phone
  // already spoke of one and says nothing new. `hasShrunk`: what is seen got smaller since.
  let typing: { isTapped: boolean; hasShrunk: boolean } | null = null;
  let touchedAt = -Infinity;
  const fit = () => {
    if (view.width !== tallest.width || view.height > tallest.height) tallest = { width: view.width, height: view.height };
    if (!isField(document.activeElement)) typing = null;
    const isShrunk = tallest.height - view.height > 120;
    const isKeyboard = !isMac() && !!typing && (typing.isTapped || typing.hasShrunk) && isShrunk;
    // The layout's height, which a keyboard on an iPhone leaves as it is. Where the keyboard shrinks the whole page, it is the same as the sight.
    const screen = document.documentElement.clientHeight;
    const top = isKeyboard ? Math.round(view.offsetTop) : 0, height = isKeyboard ? Math.round(view.height) : screen;
    const style = document.documentElement.style;
    style.setProperty("--view-height", `${height}px`);
    style.setProperty("--view-top", `${top}px`);
    // What lies under the page, behind the keyboard: the scrims reach over it, so no keyboard that went without a word leaves white.
    style.setProperty("--view-under", `${Math.max(0, screen - top - height)}px`);
    document.documentElement.toggleAttribute("data-keyboard", isKeyboard);
  };
  view.addEventListener("resize", () => {
    if (typing && tallest.height - view.height > 120) typing.hasShrunk = true;
    fit();
  });
  view.addEventListener("scroll", fit);
  window.addEventListener("resize", fit);
  // A finger on a field, or on its label, asks for the keyboard, also when the field has the cursor already.
  document.addEventListener("pointerdown", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!isField(target?.closest(typingIn)) && !isField(target?.closest("label")?.control)) return;
    touchedAt = performance.now();
    if (typing) typing.isTapped = true;
    setTimeout(fit, 300);
  }, true);
  document.addEventListener("focusin", (event) => {
    if (!typing && isField(event.target as Element)) typing = { isTapped: performance.now() - touchedAt < 1000, hasShrunk: false };
    fit();
  });
  // Between two fields nothing has the cursor for a moment: the keyboard stays.
  document.addEventListener("focusout", () => setTimeout(fit));
  for (const event of ["viewportChanged", "activated"]) app?.onEvent(event, fit);
  fit();
}

/** What takes typing. A tap in one of these moves the cursor and keeps the keyboard. */
const typingIn = 'input:not([type="button"],[type="submit"],[type="reset"],[type="checkbox"],[type="radio"],[type="range"],[type="color"],[type="file"],[type="image"],[type="hidden"]), textarea, [contenteditable]:not([contenteditable="false"])';
const isField = (element: Element | null | undefined): boolean => !!element?.matches(typingIn);
/** The pages that are there to type keep the keyboard, the seed phrase and every password, and so do the controls that work on a field while it is typed in. */
const keeps = "[data-keeps-keyboard], [data-keeps-keyboard] *, input[type=\"password\"], .field-input";

/**
 * A tap outside a text field puts the keyboard away, on every page, as on the iPhone. The tap itself goes through to what is under it.
 * Only a tap counts: a drag scrolls. A control that keeps the keyboard on purpose is marked `data-keeps-keyboard`, or prevents its pointerdown.
 */
function tapAwayFromKeyboard(): void {
  let down: { x: number; y: number; id: number } | null = null;
  // Bubbling to the document, after the page's own handlers, so a control that prevented the default is seen.
  document.addEventListener("pointerdown", (event) => {
    const field = document.activeElement, target = event.target instanceof Element ? event.target : null;
    // A tap on a field's label moves the cursor into it. A button inside that label is a button.
    const label = target?.closest("button, a, [role=button]") ? null : target?.closest("label");
    const isKept = !target || target.matches(keeps) || isField(target.closest(typingIn)) || isField(label?.control);
    down = !field || !isField(field) || field.matches(keeps) || event.defaultPrevented || isKept ? null : { x: event.clientX, y: event.clientY, id: event.pointerId };
  });
  // Android and a Mac let go of a field by themselves when the tap lands on anything else. On a page there to type, it stays.
  document.addEventListener("mousedown", (event) => {
    const field = document.activeElement, target = event.target instanceof Element ? event.target : null;
    if (field && isField(field) && field.matches(keeps) && target && !isField(target.closest(typingIn))) event.preventDefault();
  });
  document.addEventListener("pointercancel", () => (down = null));
  document.addEventListener("pointerup", (event) => {
    const was = down;
    down = null;
    if (!was || was.id !== event.pointerId || Math.hypot(event.clientX - was.x, event.clientY - was.y) > 10) return;
    (document.activeElement as HTMLElement | null)?.blur();
  });
}

/**
 * How much the end of the page stays free where Telegram does not say. An iPhone without a home button is more than twice as tall
 * as wide, and its home indicator takes 34 points. A window on a Mac has round corners and nothing under it.
 */
function fitEnd(platform: string | undefined): void {
  const isTall = screen.height > screen.width * 2;
  const free = platform === "ios" && isTall ? 34 : platform === "macos" ? 26 : 0;
  document.documentElement.style.setProperty("--home-bar", `${free}px`);
}

/** iPhone text size: the web view does not scale text by itself, Android's does. */
function fitText(platform: string | undefined): void {
  if (platform !== "ios" || !CSS.supports("font", "-apple-system-body")) return;
  const probe = document.createElement("span");
  probe.style.font = "-apple-system-body";
  document.body.append(probe);
  const size = parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  // Under 14 it is not an iPhone's body text, whatever the platform says.
  if (size >= 14) document.documentElement.style.fontSize = `${Math.min(1.75, size / 17) * 100}%`;
}

export const tap = (): void => telegram()?.HapticFeedback.impactOccurred("light");
export const pick = (): void => telegram()?.HapticFeedback.selectionChanged();
export const succeeded = (): void => telegram()?.HapticFeedback.notificationOccurred("success");
export const warned = (): void => telegram()?.HapticFeedback.notificationOccurred("warning");
/** Pulled far enough to read again, and done reading: as the iPhone's list does. */
export const armed = (): void => telegram()?.HapticFeedback.impactOccurred("medium");
export const landed = (): void => telegram()?.HapticFeedback.impactOccurred("soft");

const backs: { current: () => void }[] = [];
const goBack = () => backs.at(-1)?.current();

/** Telegram's own back button. The newest thing on screen answers it. */
export function useBack(handler: (() => void) | null): void {
  const latest = useRef<() => void>(() => {});
  latest.current = handler ?? (() => {});
  const isOn = handler !== null;
  useEffect(() => {
    if (!isOn) return;
    const button = telegram()?.BackButton;
    if (backs.length === 0) {
      button?.onClick(goBack);
      button?.show();
    }
    backs.push(latest);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && backs.at(-1) === latest) {
        event.stopImmediatePropagation();
        latest.current();
      }
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      backs.splice(backs.indexOf(latest), 1);
      if (backs.length === 0) {
        button?.offClick(goBack);
        button?.hide();
      }
    };
  }, [isOn]);
}

/** Telegram asks before it closes the app, while a move is being handed over. */
export function useClosingGuard(isOn: boolean): void {
  useEffect(() => {
    if (!isOn) return;
    telegram()?.enableClosingConfirmation();
    return () => telegram()?.disableClosingConfirmation();
  }, [isOn]);
}

export function scan(text: string, onText: (text: string) => boolean): void {
  telegram()?.showScanQrPopup({ text }, onText);
}
export const canScan = (): boolean => {
  const platform = telegram()?.platform;
  return platform === "ios" || platform === "android";
};

/** Reads the words out to someone who is not looking. */
export function say(text: string): void {
  const live = document.getElementById("live");
  if (!live) return;
  live.textContent = "";
  setTimeout(() => (live.textContent = text), 60);
}
