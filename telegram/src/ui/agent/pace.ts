import type { AgentSignal } from "../../agent/contract";

/** How fast words come out, however they arrive. The numbers are from vercel/aix (MIT). */
export const tick = 32;
/** Once the brain is done, the rest is out within 300 ms. */
export const lastTicks = 9;

export function wordsNow(waiting: number, ticksLeft?: number): number {
  const steady = waiting <= 0 ? 0 : waiting <= 5 ? 1 : waiting <= 10 ? 2 : Math.min(5, Math.floor((waiting + 3) / 4));
  if (ticksLeft === undefined) return steady;
  return Math.max(steady, ticksLeft > 0 ? Math.ceil(waiting / ticksLeft) : waiting);
}

/** Chinese and Japanese write without spaces, so every sign is a word. */
const isWithoutSpaces = (letter: string) => /[\u3000-\u30ff\u3400-\u9fff\uff00-\uff60\u{20000}-\u{2ffff}]/u.test(letter);

/** Cuts what arrives into words, each with the space after it. Half a word waits for its other half. */
export class WordCutter {
  private half = "";

  feed(chunk: string): string[] {
    const words: string[] = [];
    for (const letter of chunk) {
      this.half += letter;
      // A line break ends the word before it, and the spaces that start the next line go with the next word.
      if (/\s/u.test(letter) || isWithoutSpaces(letter) || this.half.length > 80) words.push(this.rest());
    }
    return words;
  }

  rest(): string {
    const { half } = this;
    this.half = "";
    return half;
  }
}

const isUnseen = () => typeof document !== "undefined" && document.hidden;

/**
 * Puts what the brain sends on the page, in order and at a pace that can be read. Words wait in here, so a burst from the network never lands as a burst.
 */
export class AnswerPlayer {
  private queue: (string | AgentSignal)[] = [];
  private waiting = 0;
  private readonly cutter = new WordCutter();
  private hasEnded = false;

  take(signal: AgentSignal): void {
    if (signal.kind === "text") return this.add(this.cutter.feed(signal.text));
    this.add([this.cutter.rest()]);
    this.queue.push(signal);
  }
  end(): void {
    this.add([this.cutter.rest()]);
    this.hasEnded = true;
  }
  private add(words: string[]): void {
    const some = words.filter((word) => word !== "");
    this.queue.push(...some);
    this.waiting += some.length;
  }

  /** Runs until everything is out, or until it is called off. */
  async play(write: (words: string) => void, show: (signal: AgentSignal) => void, signal: AbortSignal): Promise<void> {
    let next = performance.now(), ticksLeft: number | undefined;
    while (!signal.aborted && !(this.hasEnded && this.queue.length === 0)) {
      if (this.hasEnded) ticksLeft = Math.max(1, (ticksLeft ?? lastTicks + 1) - 1);
      // Out of sight the phone lets this run once a second, and nobody reads along.
      this.step(isUnseen() ? this.waiting : wordsNow(this.waiting, ticksLeft), write, show);
      next = Math.max(next + tick, performance.now());
      await new Promise((resolve) => setTimeout(resolve, next - performance.now()));
    }
  }

  private step(count: number, write: (words: string) => void, show: (signal: AgentSignal) => void): void {
    let left = count, words = "", taken = 0;
    const finish = () => {
      if (words !== "") write(words);
      words = "";
    };
    for (const item of this.queue) {
      if (typeof item !== "string") {
        finish();
        show(item);
      } else if (left > 0) {
        words += item;
        left -= 1;
        this.waiting -= 1;
      } else break;
      taken += 1;
    }
    finish();
    this.queue = this.queue.slice(taken);
  }
}
