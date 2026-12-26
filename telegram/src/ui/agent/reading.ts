import { flushSync } from "react-dom";
import { Store } from "../store";
import { Slide } from "./slide";

/** Where somebody is in the chat. It keeps every number to itself and only says when the end went out of sight, so neither a scroll nor a new line draws the page again. */
export class Reading extends Store<{ isBehind: boolean }> {
  private view: HTMLElement | null = null;
  private slide: Slide | null = null;
  private follows = false;
  /** The room under the last answer that is still blank. */
  private blank = 0;

  constructor() {
    super({ isBehind: false });
  }

  /** `view` scrolls, and `page` is all that is in it. */
  attach(view: HTMLElement, page: HTMLElement): () => void {
    this.view = view;
    this.slide = new Slide(page);
    return () => {
      this.view = this.slide = null;
    };
  }

  private get below(): number {
    const { view } = this;
    return view ? view.scrollHeight - view.clientHeight - view.scrollTop - this.blank : 0;
  }
  get seesTheEnd(): boolean {
    return this.below < 20;
  }

  look(): void {
    const isBehind = !this.follows && this.below > 56 && !this.liesOnButton();
    if (isBehind !== this.state.isBehind) this.set({ isBehind });
  }
  /** Whether the way to the end would lie on a card's button (.agent-latest: 36 tall, 8 over the edge). A tap there is meant for the button, and the button waits for it. */
  private liesOnButton(): boolean {
    const { left, width, bottom } = this.view!.getBoundingClientRect(), x = left + width / 2;
    return [4, 26, 48].some((up) => document.elementsFromPoint(x, bottom - up).some((one) => one.classList.contains("button")));
  }
  /** Any touch, and the page is the reader's again. */
  letGo(): void {
    if (!this.follows) return;
    this.follows = false;
    this.look();
  }
  /** The last turn got taller, or less tall, in a page of this height. */
  grew(height: number, page: number): void {
    this.blank = Math.max(0, page - height);
    if (this.follows && this.blank === 0) this.toEnd();
    this.look();
  }

  /** To the end, and it stays with it until a finger lands. */
  follow(): void {
    this.follows = true;
    this.toEnd();
    this.look();
  }
  private toEnd(): void {
    const { view } = this;
    if (view) this.go(view.scrollHeight - view.clientHeight - this.blank);
  }
  /** This far down, on the app's spring. `isAtOnce` for a page that was not there before. */
  go(top: number, isAtOnce = false): void {
    const { view } = this;
    if (!view) return;
    const before = view.scrollTop;
    view.scrollTop = top;
    if (!isAtOnce) this.slide?.by(view.scrollTop - before);
    this.look();
  }
  /** Something above got another height, and what is being read stays where it is. */
  keep(change: () => void): void {
    const { view } = this, last = view?.querySelector<HTMLElement>("[data-turn]:last-child"), before = last?.offsetTop ?? 0, top = view?.scrollTop ?? 0;
    flushSync(change);
    // From where it was: a page that got shorter has been scrolled up by the browser already, and would go twice as far.
    if (view && last) view.scrollTop = top + last.offsetTop - before;
  }
}
