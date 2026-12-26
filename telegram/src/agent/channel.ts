/**
 * What one side puts in and the other reads when it has time. Whoever stops reading ends it, and `onStop` hears of that at once. Not a generator: the `return()` of one waits for the piece that is
 * being waited for, so a stop would come only with the next word.
 */
export class Channel<T> implements AsyncIterable<T> {
  private waiting: T[] = [];
  private readonly onStop: () => void;
  private wakes: (() => void)[] = [];
  private isOver = false;

  constructor(onStop: () => void = () => undefined) {
    this.onStop = onStop;
  }

  push(one: T): void {
    if (this.isOver) return;
    this.waiting.push(one);
    this.wake();
  }
  end(): void {
    this.isOver = true;
    this.wake();
  }
  private wake(): void {
    for (const wake of this.wakes.splice(0)) wake();
  }

  [Symbol.asyncIterator](): AsyncIterator<T, undefined> {
    const next = async (): Promise<IteratorResult<T, undefined>> => {
      while (this.waiting.length === 0 && !this.isOver) await new Promise<void>((resolve) => this.wakes.push(resolve));
      return this.waiting.length > 0 ? { done: false, value: this.waiting.shift()! } : { done: true, value: undefined };
    };
    const stop = (): Promise<IteratorResult<T, undefined>> => {
      this.waiting = [];
      this.end();
      this.onStop();
      return Promise.resolve({ done: true, value: undefined });
    };
    return { next, return: stop };
  }
}
