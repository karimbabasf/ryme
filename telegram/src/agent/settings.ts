import type { AgentLimits, AgentSettings } from "./contract";
import { type ChatKey, sealing } from "./memory";
import { noteNames, type Notes } from "./store";

/**
 * Open by default, because Face ID or the password has the last word on every move, but at most $10 a move on a new phone and after a log out, as on
 * iPhone. The yes is not: without it nobody is asked anything.
 */
export const usualLimits: AgentLimits = { isAgreed: false, maySwap: true, maySend: true, mostPerMove: 10, onlyKnownPeople: false };
const amounts: readonly unknown[] = [10, 100, 1000, null];

/**
 * Their yes to words and balances going to the model, and what the agent may set up. Kept on this phone with the mark of the wallet whose owner gave them, so a yes never passes to whoever logs in next,
 * also not from another copy of the app that still has the old one in memory. Without a wallet they live in memory only.
 */
export class Settings implements AgentSettings {
  now: AgentLimits = usualLimits;
  /** Once what was kept is known. */
  readonly ready: Promise<void>;
  private readonly notes: Notes;
  private readonly heard = new Set<() => void>();
  /** What they chose before the rest was read. Null once it is known, or of no use any more. */
  private early: Partial<AgentLimits> | null = {};
  /** One after the other, so an older choice never lands on a newer one, and none after a log out. */
  private queue: Promise<unknown> = Promise.resolve();
  private readonly key: ChatKey;
  /** The mark of the wallet these belong to, once one was there. */
  private own: string | null = null;

  constructor(notes: Notes, key: ChatKey) {
    [this.notes, this.key] = [notes, key];
    this.ready = Promise.all([notes.get(noteNames.settings).catch(() => null), sealing(key)]).then(([text, found]) => {
      const { early } = this;
      this.early = null;
      // Logged out meanwhile.
      if (early === null) return;
      this.own ??= found?.print ?? null;
      const kept = text === null || found === null ? null : read(text, found.print);
      if (kept) {
        this.now = { ...kept, ...early };
        this.tell();
      }
      if (Object.keys(early).length > 0) this.keep();
    });
  }

  change(change: Partial<AgentLimits>): void {
    this.now = { ...this.now, ...change };
    this.tell();
    // Written once the rest is known, or a limit they had set would be gone with it.
    if (this.early) this.early = { ...this.early, ...change };
    else this.keep();
  }
  private keep(): void {
    const limits = this.now;
    this.queue = this.queue.then(async () => {
      const found = await sealing(this.key);
      if (found && (this.own ??= found.print) === found.print) await this.notes.set(noteNames.settings, JSON.stringify({ ...limits, owner: found.print }));
    }).catch(() => undefined);
  }

  /** Not a method: React calls it without the object it belongs to. */
  readonly subscribe = (heard: () => void): (() => void) => {
    this.heard.add(heard);
    return () => this.heard.delete(heard);
  };

  /** Back to how it was, for whoever uses this phone next. */
  async reset(): Promise<void> {
    [this.now, this.early, this.own] = [usualLimits, null, null];
    this.tell();
    const gone = this.queue.then(() => this.notes.remove(noteNames.settings));
    this.queue = gone.catch(() => undefined);
    await gone;
  }

  private tell(): void {
    for (const one of this.heard) one();
  }
}

/**
 * Null for another wallet's. Whatever can't be read counts as the stricter of the two: no yes, and the usual limits. $500, a choice from before, is
 * $100 now, the nearest below, so nobody gets more than they chose. Any other amount nobody offers is the lowest.
 */
function read(text: string, owner: string): AgentLimits | null {
  try {
    const kept = JSON.parse(text) as Partial<Record<keyof AgentLimits | "owner", unknown>>, most = kept.mostPerMove;
    if (kept.owner !== owner) return null;
    return {
      isAgreed: kept.isAgreed === true, maySwap: kept.maySwap !== false, maySend: kept.maySend !== false, onlyKnownPeople: kept.onlyKnownPeople === true,
      mostPerMove: amounts.includes(most) ? (most as AgentLimits["mostPerMove"]) : most === 500 ? 100 : 10,
    };
  } catch {
    return usualLimits;
  }
}
