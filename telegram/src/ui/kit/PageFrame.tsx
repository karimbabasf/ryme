import { type ReactNode, useEffect, useRef } from "react";

/** The title of a page, where his is. Telegram's own button goes back, so there is none here. */
export function PageTitle({ text, glide }: { text: string; glide?: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  // A screen reader starts where the page starts.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  return (
    <header className="bar title-bar">
      <h1 ref={title} tabIndex={-1} key={text} className="page-title" data-glide={glide} data-glide-as={glide && "cross"} data-enter="fade" data-enter-wait={120} data-leave="">
        {text}
      </h1>
    </header>
  );
}

export function Foot({ children }: { children: ReactNode }) {
  return (
    <div className="foot" data-enter="fade" data-leave="">
      {children}
    </div>
  );
}
