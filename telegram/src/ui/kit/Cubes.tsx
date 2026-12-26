import type { CSSProperties } from "react";

/**
 * The three cubes: they land on the first page, and trade places while something is on its way, as on iPhone. Each
 * is a part of its own on one circle, so the browser moves them without drawing them again.
 */
export function Cubes({ size, className = "", isWorking = false, isPulled = false }: { size: number; className?: string; isWorking?: boolean; isPulled?: boolean }) {
  // Pulled in by a finger, they come down one by one as `--p` on a parent goes from 0 to 1: the two below, then the one on top.
  const fall = isPulled ? ({ "--fall": `${size * 0.6}px` } as CSSProperties) : {};
  return (
    <span className={`cubes ${className}`} data-working={isWorking || undefined} data-pulled={isPulled || undefined} style={{ width: size, height: size, ...fall }} aria-hidden="true">
      {[0, 120, 240].map((angle, index) => (
        <svg key={angle} className="cube" viewBox="0 0 33.5 38.3" style={{ "--at": `${angle}deg`, "--order": (index + 2) % 3 } as CSSProperties}>
          <path fill="#fff7c9" d="M16.75 0 33.5 9.6v18.9l-16.75 9.8L0 28.5V9.6Z" />
          <path fill="#ffe169" d="m16.75 0 16.2 9.3-16.2 9.3L.55 9.3Z" />
          <path fill="#ffd028" d="m0 10.6 16 9.2v18L0 28.5Z" />
          <path fill="#f2b705" d="m33.5 10.6-16 9.2v18l16-9.3Z" />
        </svg>
      ))}
    </span>
  );
}
