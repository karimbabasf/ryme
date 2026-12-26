import { reducedMotion, springOffset, springSample, springSpeed } from "../glide";
import { springSpan, stiffness } from "../motion";

/**
 * Moves one part on the app's spring, up and down. The page is put where it belongs at once, and the part starts from where it was seen: so it runs on
 * `transform` alone, and a new way takes over the speed of the last one.
 */
export class Slide {
  private readonly element: HTMLElement;
  private flight: { animation: Animation; from: number; speed: number } | null = null;

  constructor(element: HTMLElement) {
    this.element = element;
  }

  by(distance: number): void {
    if (reducedMotion() || Math.abs(distance) < 0.5) return;
    const { flight } = this, t = flight ? Number(flight.animation.currentTime ?? 0) / 1000 : springSpan;
    const left = flight && t < springSpan ? { from: springAt(flight, t), speed: springSpeed(flight, t) } : { from: 0, speed: 0 };
    flight?.animation.cancel();
    const from = left.from + distance, { speed } = left;
    const transform = springOffset.map((_, i) => `translate3d(0, ${springSample({ from, speed }, i).toFixed(2)}px, 0)`);
    const animation = this.element.animate({ transform, offset: springOffset }, { duration: springSpan * 1000 }), mine = { animation, from, speed };
    this.flight = mine;
    animation.onfinish = () => {
      if (this.flight === mine) this.flight = null;
    };
  }
}

const springAt = (way: { from: number; speed: number }, t: number): number => {
  const pull = way.speed + stiffness * way.from;
  return (way.from + pull * t) * Math.exp(-stiffness * t);
};

const way = { from: 1, speed: 0 }, rest = springOffset.map((_, i) => springSample(way, i));
/** A card or a question comes up into its place. Its room is there at once, so nothing around it moves. */
export function arrive(element: HTMLElement, from: number): void {
  if (reducedMotion()) return void element.animate({ opacity: [0, 1] }, { duration: 180, easing: "ease-out" });
  element.animate({ opacity: rest.map((share) => (1 - share).toFixed(3)), transform: rest.map((share) => `translate3d(0, ${(share * from).toFixed(2)}px, 0)`), offset: springOffset }, { duration: springSpan * 1000 });
}
