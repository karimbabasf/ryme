import { type ReactNode, useEffect, useRef } from "react";

/**
 * A page that scrolls. What goes on past its lower edge fades out there instead of being cut, so a card under the button does not look broken. Not while
 * the keyboard is up: the field somebody types in stands right there.
 */
export function Scroller({ className = "form", id, children }: { className?: string; id?: string; children: ReactNode }) {
  const room = useRef<HTMLDivElement>(null), end = useRef<HTMLElement>(null);
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => room.current?.toggleAttribute("data-more", !entry!.isIntersecting), { root: room.current });
    seen.observe(end.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={room} className={`scroller ${className}`} data-testid={id}>
      {children}
      <i ref={end} className="scroll-end" aria-hidden="true" />
    </div>
  );
}
