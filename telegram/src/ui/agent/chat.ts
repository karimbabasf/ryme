import type { CandleSource, CardId, ChatId, SavedChat, SavedTurn, Secret } from "../../agent/contract";
import { keyMark, phraseMark } from "../../agent/key-talk";
import { t } from "../i18n";
import { Store } from "../store";
import { Answer } from "./answer";
import type { CardSlot } from "./cards/slot";

/** Upper case and accents don't count. */
export const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The first line of the first question, cut between two words. A link or a hash is one long word, and nothing of it would be left. */
export function titleFor(text: string): string {
  const line = text.split("\n").find((one) => one !== "") ?? text, letters = Array.from(line);
  if (letters.length <= 36) return line;
  const words = letters.slice(0, 36).join("").split(" ").filter(Boolean).slice(0, -1).join(" ");
  return `${words.length < 10 ? Array.from(line.replaceAll("https://", "")).slice(0, 28).join("") : words}...`;
}

/** A stopped secret's mark stays English in the chat, where the model reads it. On the screen it is in the person's language. */
export const shownText = (text: string): string => (text === keyMark ? t("(a private key, taken out)") : text === phraseMark ? t("(a seed phrase, taken out)") : text);

let count = 0;

/** A question and what came of it. */
export class Turn extends Store<{ question: string; answer: Answer }> {
  readonly id = `turn-${(count += 1)}`;
  constructor(question: string, answer = new Answer()) {
    super({ question, answer });
  }
}

interface ThreadState {
  title: string;
  date: number;
  isPinned: boolean;
  turns: readonly Turn[];
  /** The question that went to the top of the page when it was asked, and how often one did. Null in a chat that was only opened to read. */
  asked: { turn: string; time: number } | null;
}

/** One chat. A word that comes in changes nothing in here. */
export class ChatThread extends Store<ThreadState> {
  readonly id: ChatId;
  /** By its owner, and not after its first question. */
  isNamed = false;

  constructor(title: string, more: Partial<Pick<ThreadState, "date" | "isPinned" | "turns">> & { id?: ChatId } = {}) {
    const { id = crypto.randomUUID(), date = Date.now(), isPinned = false, turns = [] } = more;
    super({ title, date, isPinned, turns, asked: null });
    this.id = id;
    this.settle();
  }

  /** As it was left, under the id the brain knows it by. */
  static from(saved: SavedChat, candles: CandleSource | null): ChatThread {
    const turns: Turn[] = [];
    for (let at = 0; at < saved.turns.length; ) {
      const first = saved.turns[at]!, answers: SavedTurn[] = [];
      at += 1;
      // An answer nobody asked for has no place on the page.
      if (!first.isMine) continue;
      while (at < saved.turns.length && !saved.turns[at]!.isMine) answers.push(saved.turns[at++]!);
      turns.push(new Turn(first.text, Answer.from(answers, candles)));
    }
    const { id, name, isPinned } = saved, date = saved.turns.at(-1)?.date ?? 0;
    const chat = new ChatThread(name ?? titleFor(turns[0]?.state.question ?? ""), { id, date, isPinned, turns });
    chat.isNamed = name !== null;
    return chat;
  }

  get cards(): CardSlot[] {
    return this.state.turns.flatMap((turn) => turn.state.answer.cards);
  }
  card(id: CardId): CardSlot | undefined {
    return this.cards.find((card) => card.id === id);
  }

  rename(title: string): void {
    this.isNamed = true;
    this.set({ title });
  }
  /** Off the screen, and out of the list of chats, whose names come from the first question. */
  hide(secret: Secret): void {
    const { turns } = this.state;
    for (const turn of turns) if (secret.isIn(turn.state.question)) turn.set({ question: secret.mark });
    if (secret.isIn(this.state.title)) this.isNamed = false;
    const title = !this.isNamed && turns[0] ? titleFor(turns[0].state.question) : this.state.title;
    if (title !== this.state.title) this.set({ title });
  }

  ask(question: string): Turn {
    const turn = new Turn(question);
    this.put(turn, [...this.state.turns, turn]);
    return turn;
  }
  /** The last question once more. */
  again(): Turn | null {
    const turn = this.state.turns.at(-1);
    if (!turn) return null;
    turn.state.answer.cards.forEach((card) => card.close());
    turn.set({ answer: new Answer() });
    this.put(turn, this.state.turns);
    this.settle();
    return turn;
  }
  private put(turn: Turn, turns: readonly Turn[]): void {
    this.set({ turns, date: Date.now(), asked: { turn: turn.id, time: (this.state.asked?.time ?? 0) + 1 } });
  }
  /** Takes a question out, with everything after it. Returns how many turns that was. */
  drop(from: Turn): number {
    const { turns } = this.state, index = turns.indexOf(from);
    if (index < 0) return 0;
    for (const turn of turns.slice(index)) turn.state.answer.cards.forEach((card) => card.close());
    this.set({ turns: turns.slice(0, index) });
    this.settle();
    return turns.length - index;
  }

  add(card: CardSlot, to: Answer): void {
    to.add(card);
    this.settle();
  }
  /** Two cards for one wish are never open at once: the newer one closes the older. Once the newer one was taken back out of the chat, the older one is open again. */
  private settle(): void {
    const { cards } = this, gone = new Set(cards.flatMap((card) => card.replaces));
    for (const card of cards) card.money?.replaced(gone.has(card.id));
  }

  /** Once money has moved, the chat keeps saying so. Nothing from there on back can be taken out. */
  canDrop(from: Turn): boolean {
    const { turns } = this.state, index = turns.indexOf(from);
    return index >= 0 && !turns.slice(index).some((turn) => turn.state.answer.hasMovedMoney);
  }

  contains(wanted: string): boolean {
    const { title, turns } = this.state;
    return plain(title).includes(wanted) || turns.some(({ state }) => plain(state.question).includes(wanted) || plain(state.answer.source).includes(wanted));
  }
  close(): void {
    this.cards.forEach((card) => card.close());
  }
}
