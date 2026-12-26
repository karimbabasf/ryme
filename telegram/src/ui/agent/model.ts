import type { AgentBrain, AgentCard, AgentSettings, AgentSignal, CandleSource, CardId, CardOutcome, Secret } from "../../agent/contract";
import { phraseMark } from "../../agent/key-talk";
import { holdsSecret } from "../../agent/own-words";
import { glide, reducedMotion } from "../glide";
import { t } from "../i18n";
import { say } from "../shell";
import { Store } from "../store";
import type { Answer } from "./answer";
import type { Listener } from "./cards/money";
import { CardSlot } from "./cards/slot";
import { ChatThread, plain, titleFor, type Turn } from "./chat";
import { AnswerPlayer } from "./pace";
import type { Reading } from "./reading";
import type { AgentParts, AgentSeat } from "./seat";

/** What is being typed on a card. The way out of it stands where the message field was, and the quick shares of an amount. */
export interface CardEditing {
  readonly card: CardId;
  /** Null for an address. */
  readonly take: ((percent: number) => void) | null;
  /** There is something to take a share of. */
  readonly hasSome: boolean;
}

interface AgentState {
  chats: readonly ChatThread[];
  open: ChatThread | null;
  /** Just deleted, for as long as it can come back. */
  deleted: ChatThread | null;
  isWorking: boolean;
  /** The field on a card that has the keyboard. */
  editing: CardEditing | null;
  /** Nobody has agreed yet to words and balances going to the model. Until then there is nowhere to type. */
  needsYes: boolean;
  /** At most ten lines that it remembers. */
  facts: readonly string[];
}

const notYet = (): string => t("I'm not switched on yet. Soon you can ask me about your coins, and I'll get swaps and sends ready for you to approve.");

/** The chats and who answers. Every part that changes often is an object of its own, so this one changes when a chat is opened, added or taken out, and never with a word or a letter. */
export class AgentModel extends Store<AgentState> implements Listener {
  /** What is being typed. Apart from everything else, so a letter redraws the field and nothing more. `focusCalls` goes up when the field should take the keyboard. */
  readonly draft = new Store({ text: "", focusCalls: 0 });
  readonly seat: AgentSeat;
  /** Where the reader is in the open chat. */
  reading: Reading | null = null;
  readonly candles: CandleSource | null;
  private brain: AgentBrain | null;
  private work: AbortController | null = null;
  private isForgotten = false;
  private readonly unhear: () => void;

  constructor(seat: AgentSeat, { brain, candles, chats = [] }: AgentParts) {
    super({ chats, open: null, deleted: null, isWorking: false, editing: null, needsYes: brain?.settings.now.isAgreed === false, facts: brain?.facts() ?? [] });
    this.seat = seat;
    this.brain = brain;
    this.candles = candles;
    chats.forEach((chat) => this.hear(chat));
    this.unhear = brain?.settings.subscribe(() => {
      const needsYes = !brain.settings.now.isAgreed;
      if (needsYes !== this.state.needsYes) this.set({ needsYes });
    }) ?? (() => {});
    void this.restore();
  }

  private async restore(): Promise<void> {
    const saved = (await this.brain?.saved().catch(() => [])) ?? [];
    // Logged out or all deleted meanwhile: nothing comes back then.
    if (this.isForgotten || saved.length === 0) return;
    const { chats } = this.state, known = new Set(chats.map(({ id }) => id));
    const back = saved.filter(({ id }) => !known.has(id)).map((chat) => ChatThread.from(chat, this.candles));
    back.forEach((chat) => this.hear(chat));
    this.set({ chats: [...chats, ...back] });
  }
  private hear(chat: ChatThread): void {
    for (const card of chat.cards) card.listen(this);
  }

  // Their yes, and what it remembers

  get settings(): AgentSettings | null {
    return this.brain?.settings ?? null;
  }
  /** Getting ready starts with the yes, so the first answer doesn't wait for it. Without one it does nothing. */
  warmUp(): void {
    if (!this.state.needsYes) this.brain?.warmUp();
    this.learn();
  }
  agree(isAgreed: boolean): void {
    if (!isAgreed) this.leave();
    this.brain?.settings.change({ isAgreed });
    this.warmUp();
  }
  /** What it remembers changes while it answers, and nobody says so. */
  learn(): void {
    const facts = this.brain?.facts() ?? [];
    if (facts.join("\n") !== this.state.facts.join("\n")) this.set({ facts });
  }
  forgetFact(fact: string): void {
    this.brain?.forgetFact(fact);
    this.learn();
  }

  // The page and the list under it

  show(showsChats: boolean): void {
    if (showsChats) this.set({ editing: null });
    if (showsChats !== this.seat.state.showsChats) this.seat.set({ showsChats });
  }

  // Talking

  send(words = this.draft.state.text): void {
    const text = words.trim(), { isWorking, needsYes, chats } = this.state;
    if (!text || isWorking || needsYes) return;
    this.draft.set({ text: "" });
    // Without a brain nothing else would see that a seed phrase is in it.
    const shown = !this.brain && holdsSecret(text) ? phraseMark : text;
    const chat = this.state.open ?? new ChatThread(titleFor(shown)), isNew = chat !== this.state.open;
    // The question is in it before anybody sees it.
    const turn = chat.ask(shown);
    if (isNew) this.set({ chats: [chat, ...chats], open: chat });
    void this.answer(turn, chat);
  }

  stop(): void {
    if (!this.state.isWorking) return;
    this.work?.abort();
    this.set({ isWorking: false });
    this.state.open?.state.turns.at(-1)?.state.answer.stop();
  }

  /** The last answer once more. */
  retry(): void {
    const { isWorking, needsYes, open: chat } = this.state, last = chat?.state.turns.at(-1);
    if (isWorking || needsYes || !chat || !last || !chat.canDrop(last)) return;
    const turn = chat.again()!;
    this.brain?.rewind(chat.id, 1);
    void this.answer(turn, chat);
  }

  /** Takes a question back into the field, with everything after it. */
  revise(turn: Turn): void {
    const { needsYes, open: chat } = this.state;
    if (needsYes || !chat?.canDrop(turn)) return;
    this.stop();
    const { question } = turn.state;
    this.brain?.rewind(chat.id, chat.drop(turn));
    this.draft.set({ text: question, focusCalls: this.draft.state.focusCalls + 1 });
  }

  /** What became of a card, for the next time somebody asks about it. Its chat may have been deleted meanwhile, and can still come back. */
  noted(outcome: CardOutcome, on: CardId): void {
    const chat = this.chatOf(on);
    if (chat) this.brain?.noted(outcome, on, chat.id);
  }
  /** What they filled in or changed on it by hand, so "make it 30" is about the card as they see it, also after the app was closed. */
  changed(card: AgentCard, on: CardId): void {
    const chat = this.chatOf(on);
    if (chat) this.brain?.changed(card, on, chat.id);
  }
  private get all(): ChatThread[] {
    const { chats, deleted } = this.state;
    return deleted ? [...chats, deleted] : [...chats];
  }
  private chatOf(card: CardId): ChatThread | undefined {
    return this.all.find((chat) => chat.card(card));
  }

  private async answer(turn: Turn, chat: ChatThread): Promise<void> {
    const { answer, question } = turn.state, { brain } = this;
    if (!brain) {
      answer.write(notYet(), false);
      return answer.finish();
    }
    this.set({ isWorking: true });
    const { signal } = (this.work = new AbortController()), player = new AnswerPlayer();
    void this.listen(brain.answer(question, chat.id)[Symbol.asyncIterator](), player, signal);
    await player.play(
      // Words fade where somebody sees them.
      (words) => answer.write(words, !reducedMotion() && this.reading?.seesTheEnd !== false),
      (now) => this.take(now, answer, chat),
      signal,
    );
    if (signal.aborted) return;
    answer.finish();
    this.set({ isWorking: false });
    this.learn();
    // Somebody who can't see the words come in is told once they are all there.
    say(answer.source.replace(/[*`#]/g, ""));
  }

  /** `return()` while it still waits for the next one, so that a stop stops at once. */
  private async listen(signals: AsyncIterator<AgentSignal>, player: AnswerPlayer, signal: AbortSignal): Promise<void> {
    signal.addEventListener("abort", () => void signals.return?.().catch(() => undefined), { once: true });
    try {
      for (let next = await signals.next(); !next.done; next = await signals.next()) {
        // A secret leaves the screen at once, also when it comes after Stop. Nothing else does after that.
        if (next.value.kind === "hide") this.hide(next.value.secret);
        else if (signal.aborted) break;
        else player.take(next.value);
      }
    } catch {
      player.take({ kind: "trouble", trouble: { kind: "offline" } });
    }
    player.end();
  }

  private take(signal: AgentSignal, answer: Answer, chat: ChatThread): void {
    switch (signal.kind) {
      case "began": return answer.begin(signal);
      case "finished": return answer.finishStep(signal.id, signal.detail, signal.missed);
      case "text": return;
      case "card": return this.place(new CardSlot(signal.id, signal.card, this.candles, signal.replaces), answer, chat);
      case "draw": return chat.card(signal.on)?.chart?.draw(signal.drawings);
      case "hide": return this.hide(signal.secret);
      case "trouble": return answer.fail(signal.trouble);
    }
  }
  private hide(secret: Secret): void {
    for (const one of this.all) one.hide(secret);
    if (secret.isIn(this.draft.state.text)) this.draft.set({ text: "" });
  }
  private place(slot: CardSlot, answer: Answer, chat: ChatThread): void {
    slot.listen(this);
    const { editing } = this.state, put = () => chat.add(slot, answer);
    if (slot.replaces.length === 0) return put();
    // The older card gets small, and what is being read stays where it is.
    glide(() => (this.reading ? this.reading.keep(put) : put()));
    // The field that had the keyboard is on a card that has just closed.
    if (editing && chat.card(editing.card)?.money?.state.isReplaced) this.set({ editing: null });
  }

  // Chats

  found(search: string): readonly ChatThread[] {
    const wanted = plain(search.trim());
    return wanted ? this.state.chats.filter((chat) => chat.contains(wanted)) : this.state.chats;
  }

  start(): void {
    this.leave();
    this.set({ open: null });
    this.draft.set({ text: "" });
  }
  open(chat: ChatThread): void {
    if (chat !== this.state.open) this.leave();
    this.set({ open: chat });
  }

  rename(chat: ChatThread, to: string): void {
    const title = to.trim();
    if (!title || title === chat.state.title) return;
    chat.rename(title);
    this.keep(chat);
  }
  pin(chat: ChatThread): void {
    chat.set({ isPinned: !chat.state.isPinned });
    this.keep(chat);
  }
  private keep(chat: ChatThread): void {
    this.brain?.keep(chat.id, chat.isNamed ? chat.state.title : null, chat.state.isPinned);
  }

  delete(chat: ChatThread): void {
    if (!this.state.chats.includes(chat)) return;
    if (chat === this.state.open) this.start();
    if (this.state.deleted) this.letGo(this.state.deleted);
    this.set({ deleted: chat, chats: this.state.chats.filter((one) => one !== chat) });
  }
  bringBack(): void {
    const { deleted } = this.state;
    if (deleted) this.set({ deleted: null, chats: [...this.state.chats, deleted] });
  }
  /** Too late to bring it back, so the brain forgets it too. */
  letGo(chat: ChatThread): void {
    if (this.state.deleted !== chat) return;
    this.set({ deleted: null });
    chat.close();
    this.brain?.forget(chat.id);
  }

  deleteChats(): void {
    this.empty();
    this.brain?.forgetChats();
  }
  /** Logging out takes the chats along, and the yes. */
  async forget(): Promise<void> {
    this.unhear();
    this.empty();
    const { brain } = this;
    this.brain = null;
    await brain?.forgetEverything();
  }
  private empty(): void {
    this.leave();
    this.isForgotten = true;
    this.all.forEach((chat) => chat.close());
    this.set({ chats: [], open: null, deleted: null });
    this.draft.set({ text: "" });
  }

  private leave(): void {
    this.stop();
    if (this.state.editing) this.set({ editing: null });
  }
}

/** The one model of this wallet's chats, made when somebody first opens something of the agent. */
export async function agentOf(seat: AgentSeat): Promise<AgentModel> {
  const parts = seat.model ? null : await seat.source();
  // Asked for twice at once, by the tab and by Settings.
  return (seat.model ??= new AgentModel(seat, parts!));
}
