import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { glide } from "../glide";
import { Icon, type IconName } from "../kit/Icon";
import { tap, useBack } from "../shell";

export interface MenuItem {
  name: string;
  icon: IconName;
  isRed?: boolean;
  run: () => void;
}

/** How long a finger holds, and how far it may slip. */
const holds = 350, slips = 10;

/** Press and hold for what can be done with it. `more` is the same as a button, for who can't hold. It grows out of the corner that the thing held has on this side. */
export function useMenu(name: string, items: () => readonly MenuItem[], isTrailing = false): { hold: object; more: ReactNode; menu: ReactNode; isOpen: boolean } {
  const [at, setAt] = useState<{ place: DOMRect; element: Element; items: readonly MenuItem[] } | null>(null);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const wasHeld = useRef(false);
  const drop = () => {
    clearTimeout(press.current?.timer);
    press.current = null;
  };
  useEffect(() => drop, []);
  const open = (element: Element) => {
    drop();
    tap();
    setAt({ place: element.getBoundingClientRect(), element, items: items() });
  };
  const hold = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      wasHeld.current = false;
      if (!event.isPrimary || event.button !== 0) return;
      const element = event.currentTarget;
      const timer = setTimeout(() => {
        wasHeld.current = true;
        open(element);
      }, holds);
      press.current = { x: event.clientX, y: event.clientY, timer };
    },
    onPointerMove: (event: PointerEvent) => {
      const now = press.current;
      if (now && Math.hypot(event.clientX - now.x, event.clientY - now.y) > slips) drop();
      // The page does not go along with a finger that opened the menu.
      if (wasHeld.current) event.stopPropagation();
    },
    onPointerUp: drop,
    onPointerCancel: drop,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      if (!at) open(event.currentTarget);
    },
    onClickCapture: (event: MouseEvent) => {
      if (wasHeld.current && event.detail > 0) event.stopPropagation();
    },
  };
  return {
    hold,
    isOpen: at !== null,
    more: (
      <button type="button" className="agent-more" aria-haspopup="menu" aria-label={name} onClick={(event) => open(event.currentTarget.previousElementSibling ?? event.currentTarget)}>
        More
      </button>
    ),
    menu: at && <Menu name={name} items={at.items} at={at.place} element={at.element} isTrailing={isTrailing} close={() => glide(() => setAt(null))} />,
  };
}

function Menu({ name, items, at, element, isTrailing, close }: { name: string; items: readonly MenuItem[]; at: DOMRect; element: Element; isTrailing: boolean; close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  /** The finger that held is still on the glass when the menu comes. Only a new touch counts. */
  const isTouched = useRef(false);
  useBack(close);
  useLayoutEffect(() => {
    const frame = document.getElementById("frame"), before = document.activeElement as HTMLElement | null;
    const menu = panel.current!, room = menu.parentElement!.getBoundingClientRect(), { offsetHeight: height } = menu;
    // Under it, or over it near the end of the page.
    const below = at.bottom - room.top + 6, isBelow = below + height <= room.height - 12;
    menu.style.top = `${Math.max(12, isBelow ? below : Math.min(at.top - room.top - 6 - height, room.height - 12 - height))}px`;
    menu.style.left = `${Math.max(12, isTrailing ? at.right - room.left - menu.offsetWidth : at.left - room.left)}px`;
    menu.style.transformOrigin = `${isTrailing ? "100%" : "0"} ${isBelow ? "0" : "100%"}`;
    // The others step back.
    const list = element.closest("[data-holds]");
    element.toggleAttribute("data-held", true);
    list?.toggleAttribute("data-holding", true);
    if (frame) frame.inert = true;
    menu.focus({ preventScroll: true });
    return () => {
      element.removeAttribute("data-held");
      list?.removeAttribute("data-holding");
      if (frame) frame.inert = false;
      before?.focus?.({ preventScroll: true });
    };
  }, [at]);
  const turn = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...panel.current!.querySelectorAll("button")], place = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[place < 0 ? (step > 0 ? 0 : buttons.length - 1) : (place + step + buttons.length) % buttons.length]?.focus();
  };
  return createPortal(
    <div
      className="agent-menu-room"
      onPointerDownCapture={() => (isTouched.current = true)}
      onPointerDown={(event) => event.stopPropagation()}
      onClickCapture={(event) => !isTouched.current && event.detail > 0 && event.stopPropagation()}
    >
      <div className="agent-scrim" data-leave="" onClick={close} onContextMenu={(event) => event.preventDefault()} />
      <div ref={panel} className="agent-menu" role="menu" aria-label={name} tabIndex={-1} data-leave="" onKeyDown={turn}>
        {items.map((item) => (
          <button
            key={item.name}
            type="button"
            role="menuitem"
            className={item.isRed ? "agent-menu-item fall" : "agent-menu-item"}
            onClick={() => {
              close();
              item.run();
            }}
          >
            <Icon name={item.icon} size={18} />
            {item.name}
          </button>
        ))}
      </div>
    </div>,
    document.getElementById("sheets")!,
  );
}
