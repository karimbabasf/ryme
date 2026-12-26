import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { sight, tap, warned } from "../shell";
import { Spinner } from "./Spinner";

const holdFor = 2_000;
/** A finger may roll this far and still hold. */
const reach = 60;

/** Fills while it is held, and lets go when the finger does, when it slides off, and when anything comes over the page. A tap does nothing. */
export function HoldButton({ children, busy, isBusy, onHeld, id }: { children: string; busy: string; isBusy: boolean; onHeld: () => void; id?: string }) {
  const [isHeld, setHeld] = useState(false);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; by: number | "key" } | null>(null);
  const start = (by: number | "key", x = 0, y = 0) => {
    if (hold.current || isBusy || sight.state.isCovered) return;
    tap();
    setHeld(true);
    const timer = setTimeout(() => {
      end();
      warned();
      onHeld();
    }, holdFor);
    hold.current = { timer, x, y, by };
  };
  const end = () => {
    if (!hold.current) return;
    clearTimeout(hold.current.timer);
    hold.current = null;
    setHeld(false);
  };
  useEffect(() => {
    const stop = sight.subscribe(() => sight.state.isCovered && end());
    // A second finger is no longer one that holds.
    const other = (event: globalThis.PointerEvent) => event.pointerId !== hold.current?.by && end();
    window.addEventListener("pointerdown", other, true);
    return () => {
      stop();
      window.removeEventListener("pointerdown", other, true);
      end();
    };
  }, []);
  return (
    <button
      type="button"
      className="button hold"
      data-testid={id}
      data-held={isHeld || isBusy || undefined}
      aria-busy={isBusy || undefined}
      aria-label={isBusy ? busy : t("{name}. Press and keep pressing for two seconds", { name: children })}
      onPointerDown={(event: PointerEvent) => event.isPrimary && event.button === 0 && start(event.pointerId, event.clientX, event.clientY)}
      onPointerMove={(event: PointerEvent) => hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > reach && end()}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={end}
      onBlur={end}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        if (!event.repeat) start("key");
      }}
      onKeyUp={end}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-name">
        {isBusy && <Spinner size={20} />}
        {isBusy ? busy : children}
      </span>
    </button>
  );
}
