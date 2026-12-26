import type { WalletProblem } from "../../wallet";
import { glide } from "../glide";
import type { WalletModel } from "../model";
import { problemOf } from "../problems";
import { pick, succeeded, warned } from "../shell";
import { Store } from "../store";

export interface Question {
  /** Counted from 1, as on the paper. */
  readonly place: number;
  readonly answer: string;
  readonly choices: readonly string[];
}

interface BackupState {
  step: "closed" | "words" | "ask" | "wrong" | "done";
  /** Here from the password until the page closes, or the app is put away. */
  words: readonly string[];
  questions: readonly Question[];
  turn: number;
  /** Just tapped, and right. */
  found: string | null;
  isAsking: boolean;
}

const closed: BackupState = { step: "closed", words: [], questions: [], turn: 0, found: null, isAsking: false };

/** How long a right word stays lit before the next question. */
export const litFor = 450;

/** Show the words, write them down, find three of them again. One thing on each page, and only the last one says that they are saved. */
export class BackupModel extends Store<BackupState> {
  private readonly wallet: WalletModel;
  /** Whoever asked for the words last. Gone with the page, so that an answer which comes late opens nothing. */
  private asked: object | null = null;

  constructor(wallet: WalletModel) {
    super(closed);
    this.wallet = wallet;
  }

  get question(): Question | null {
    return this.state.step === "ask" ? this.state.questions[this.state.turn]! : null;
  }

  ask(isAsking: boolean): void {
    if (!isAsking) this.asked = null;
    glide(() => this.set({ isAsking }));
  }

  /** The password, and nothing else, opens the words. */
  async open(password: string): Promise<WalletProblem | null> {
    const mine = (this.asked = {});
    try {
      const words = await this.wallet.service.backupWords(password);
      if (this.asked === mine) glide(() => this.set({ ...closed, step: "words", words }));
      return null;
    } catch (error) {
      return problemOf(error);
    }
  }

  seeAgain(): void {
    glide(() => this.set({ step: "words", found: null }));
  }

  check(): void {
    glide(() => this.set({ step: "ask", questions: questionsAbout(this.state.words), turn: 0, found: null }));
  }

  /** A wrong one ends it, and after another look the questions are new ones. Guessing all three is one chance in 64. */
  async pick(word: string): Promise<void> {
    const { question } = this, { turn, questions, found } = this.state;
    if (!question || found !== null) return;
    if (word !== question.answer) {
      warned();
      return glide(() => this.set({ step: "wrong" }));
    }
    pick();
    this.set({ found: word });
    await new Promise((resolve) => setTimeout(resolve, litFor));
    // Left, or put away, in the meantime.
    if (this.question !== question || this.state.found !== word) return;
    if (turn + 1 < questions.length) return glide(() => this.set({ turn: turn + 1, found: null }));
    await this.wallet.service.markBackedUp().catch(() => undefined);
    succeeded();
    this.wallet.noteKeys();
    glide(() => this.set({ ...closed, step: "done" }));
  }

  /** Nothing of the words stays. Whoever comes back gives the password again. */
  close(): void {
    this.asked = null;
    if (this.state.step !== "done") this.set(closed);
  }
}

/** Three places in the order of the paper. The other choices are words from it too, so only the right place tells them apart. */
export function questionsAbout(words: readonly string[]): Question[] {
  const places = shuffled(words.map((_, index) => index)).slice(0, 3).sort((a, b) => a - b);
  return places.map((index) => {
    const answer = words[index]!, others = shuffled([...new Set(words)].filter((word) => word !== answer)).slice(0, 3);
    return { place: index + 1, answer, choices: shuffled([answer, ...others]) };
  });
}

function shuffled<T>(items: readonly T[]): T[] {
  const all = [...items];
  for (let last = all.length - 1; last > 0; last -= 1) {
    const other = Math.floor(Math.random() * (last + 1));
    [all[last], all[other]] = [all[other]!, all[last]!];
  }
  return all;
}
