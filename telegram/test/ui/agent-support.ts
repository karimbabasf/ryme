import { vi } from "vitest";
import type { AgentBrain, AgentLimits, AgentSignal, SavedChat } from "../../src/agent/contract";
import { sampleWallet, type SampleState } from "../../src/sample/wallet";
import { Store } from "../../src/ui/store";
import { WalletModel } from "../../src/ui/model";

export const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
export async function until(isSo: () => boolean, what = "It never came"): Promise<void> {
  await vi.waitFor(() => {
    if (!isSo()) throw new Error(what);
  }, { timeout: 8_000, interval: 5 });
}

/** The sample wallet, read once and open. */
export async function walletIn(state: SampleState = "full", more: Parameters<typeof sampleWallet>[2] = {}) {
  const service = sampleWallet(state, true, more), wallet = new WalletModel(service);
  wallet.set({ snapshot: await service.snapshot(), history: await service.history(), door: "open" });
  return { service, wallet };
}

/** An agent that only says what the test makes it say, and writes down what it was told. */
export class Puppet implements AgentBrain {
  readonly log: string[] = [];
  readonly settings;
  kept: readonly SavedChat[] = [];
  remembered: string[] = [];
  private stream: { push: (signal: AgentSignal) => void; end: () => void } | null = null;

  constructor(isAgreed = true) {
    const limits = new Store<AgentLimits>({ isAgreed, maySwap: true, maySend: true, mostPerMove: null, onlyKnownPeople: false });
    this.settings = {
      get now() {
        return limits.state;
      },
      change: (change: Partial<AgentLimits>) => limits.set(change),
      subscribe: limits.subscribe,
    };
  }
  warmUp = () => void this.log.push("warm");
  noted: AgentBrain["noted"] = (outcome) => void this.log.push(`noted ${outcome.kind}`);
  changed: AgentBrain["changed"] = (card, id, chat) => void this.log.push(`changed ${card.kind} ${id} ${chat}`);
  rewind: AgentBrain["rewind"] = (_, turns) => void this.log.push(`rewind ${turns}`);
  forget = () => void this.log.push("forget");
  keep: AgentBrain["keep"] = (_, name, isPinned) => void this.log.push(`keep ${name ?? "-"} ${isPinned}`);
  saved = async () => this.kept;
  facts = () => this.remembered;
  forgetFact = (fact: string) => void (this.remembered = this.remembered.filter((one) => one !== fact));
  forgetChats = () => void this.log.push("forget chats");
  forgetEverything = async () => void this.log.push("forget everything");

  answer(text: string): AsyncIterable<AgentSignal> {
    this.log.push(`answer ${text}`);
    const queue: AgentSignal[] = [];
    let isOver = false, wake = () => {};
    this.stream = { push: (signal) => (queue.push(signal), wake()), end: () => ((isOver = true), wake()) };
    const next = async (): Promise<IteratorResult<AgentSignal>> => {
      while (queue.length === 0 && !isOver) await new Promise<void>((resolve) => (wake = resolve));
      const value = queue.shift();
      return value ? { done: false, value } : { done: true, value: undefined };
    };
    const end = async (): Promise<IteratorResult<AgentSignal>> => (this.log.push("ended"), (isOver = true), wake(), { done: true, value: undefined });
    return { [Symbol.asyncIterator]: () => ({ next, return: end }) };
  }
  say(...signals: AgentSignal[]): void {
    for (const signal of signals) this.stream?.push(signal);
    this.stream?.end();
  }
}
