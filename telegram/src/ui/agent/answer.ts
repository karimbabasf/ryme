import type { AgentTrouble, CandleSource, SavedTurn } from "../../agent/contract";
import { lang } from "../i18n";
import { Store } from "../store";
import { CardSlot } from "./cards/slot";
import { Writing } from "./writing";

export type Part = { kind: "steps"; id: string; steps: Steps } | { kind: "words"; id: string; words: Writing } | { kind: "card"; id: string; slot: CardSlot };

interface AnswerState {
  state: "working" | "done" | "stopped";
  parts: readonly Part[];
  trouble: AgentTrouble | null;
  /** Nothing to look at yet, and nothing it says it is doing. */
  isThinking: boolean;
}

const isBlank = (text: string) => text.trim() === "";
let count = 0;

/** One answer, as parts in the order they came: what it did, what it says, and cards. It changes when a part is added. The words of a part change only that part. */
export class Answer extends Store<AnswerState> {
  readonly id = `answer-${(count += 1)}`;

  /** `text` is complete from the start. */
  constructor(text?: string) {
    super(text === undefined ? { state: "working", parts: [], trouble: null, isThinking: true } : { state: "done", parts: [], trouble: null, isThinking: false });
    if (text) this.state = { ...this.state, parts: [this.words(new Writing(text))] };
  }

  /** From an earlier day. Its cards only tell what became of them. */
  static from(saved: readonly SavedTurn[], candles: CandleSource | null): Answer {
    const answer = new Answer("");
    answer.state = {
      ...answer.state,
      parts: saved.flatMap((turn): Part[] => [
        ...(isBlank(turn.text) ? [] : [answer.words(new Writing(turn.text))]),
        ...turn.cards.map((card): Part => ({ kind: "card", id: card.id, slot: CardSlot.from(card, candles) })),
      ]),
    };
    return answer;
  }

  private words(words: Writing): Part {
    return { kind: "words", id: `words-${(count += 1)}`, words };
  }

  get isWorking(): boolean {
    return this.state.state === "working";
  }
  get cards(): CardSlot[] {
    return this.state.parts.flatMap((part) => (part.kind === "card" ? [part.slot] : []));
  }
  get hasMovedMoney(): boolean {
    return this.cards.some((card) => card.hasMovedMoney);
  }
  /** Its words as they were written, for the clipboard and the search. */
  get source(): string {
    return this.state.parts.flatMap((part) => (part.kind === "words" ? [part.words.source.trim()] : [])).join("\n\n");
  }

  // While it comes in

  write(words: string, fades = true): void {
    if (!this.isWorking) return;
    const last = this.state.parts.at(-1);
    if (last?.kind === "words") return last.words.write(words, fades);
    // Nobody needs an empty paragraph between two cards.
    if (isBlank(words)) return;
    const writing = new Writing();
    writing.write(words, fades);
    this.put(this.words(writing));
  }

  begin(step: Pick<Step, "id" | "title" | "past">): void {
    if (!this.isWorking) return;
    const last = this.state.parts.at(-1);
    if (last?.kind === "steps") {
      last.steps.begin(step);
      return this.think(false);
    }
    this.finishWords();
    this.put({ kind: "steps", id: `steps-${(count += 1)}`, steps: new Steps(step) });
  }

  finishStep(id: string, detail: string, missed?: string): void {
    if (!this.isWorking) return;
    for (const part of this.state.parts) if (part.kind === "steps") part.steps.finish(id, detail, missed);
    const last = this.state.parts.at(-1);
    if (last?.kind === "steps") this.think(last.steps.isOver);
  }

  add(slot: CardSlot): void {
    if (!this.isWorking) return;
    this.finishWords();
    this.put({ kind: "card", id: slot.id, slot });
  }

  fail(trouble: AgentTrouble): void {
    if (!this.isWorking) return;
    this.end("done", trouble);
  }
  finish(): void {
    this.end("done");
  }
  stop(): void {
    this.end("stopped");
  }

  private put(part: Part): void {
    this.set({ parts: [...this.state.parts, part], isThinking: false });
  }
  private end(state: "done" | "stopped", trouble = this.state.trouble): void {
    if (!this.isWorking) return;
    this.finishWords();
    for (const part of this.state.parts) if (part.kind === "steps") part.steps.end();
    this.set({ state, trouble, isThinking: false });
  }
  private finishWords(): void {
    const last = this.state.parts.at(-1);
    if (last?.kind === "words") last.words.finish();
  }
  private think(isThinking: boolean): void {
    if (this.state.isThinking !== isThinking) this.set({ isThinking });
  }
}

export interface Step {
  readonly id: string;
  /** "Reading your balance", and "Read your balance" once it has. */
  readonly title: string;
  readonly past: string;
  /** What it found. Null while it is at it. */
  readonly detail: string | null;
  /** Nothing came of it, and `past` says so. */
  readonly hasMissed: boolean;
}

/** What it did on the way, folded into one line. */
export class Steps extends Store<{ all: readonly Step[]; hasEnded: boolean }> {
  constructor(first: Pick<Step, "id" | "title" | "past">) {
    super({ all: [{ ...first, detail: null, hasMissed: false }], hasEnded: false });
  }

  /** Stopped halfway, nothing spins any more. */
  get current(): Step | null {
    return this.state.hasEnded ? null : (this.state.all.find((step) => step.detail === null) ?? null);
  }
  get isOver(): boolean {
    return this.current === null;
  }
  /** "Read your balance, asked for a price" */
  get past(): string {
    // German nouns keep their capital, and Chinese and Japanese list with their own comma.
    const locale = lang(), isLower = locale !== "de", comma = locale === "zh-Hans" || locale === "zh-Hant" || locale === "ja" ? "、" : ", ";
    return this.state.all.map(({ past }, i) => (i === 0 || !isLower ? past : past.charAt(0).toLowerCase() + past.slice(1))).join(comma);
  }

  begin(step: Pick<Step, "id" | "title" | "past">): void {
    if (!this.state.all.some(({ id }) => id === step.id)) this.set({ all: [...this.state.all, { ...step, detail: null, hasMissed: false }] });
  }
  finish(id: string, detail: string, missed?: string): void {
    if (!this.state.all.some((step) => step.id === id)) return;
    this.set({ all: this.state.all.map((step) => (step.id === id ? { ...step, detail, ...(missed !== undefined && { past: missed, hasMissed: true }) } : step)) });
  }
  end(): void {
    this.set({ hasEnded: true });
  }
}
