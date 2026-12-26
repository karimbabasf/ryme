import type { Clock } from "../engine/clock";
import { shortAddress } from "../ui/format";
import { t } from "../ui/i18n/t";
import type { Activity, Network, WalletSnapshot } from "../wallet";
import { AnswerFilter } from "./answer-filter";
import { CardWords } from "./card-words";
import { isBack, isMoney } from "./cards";
import { words as split } from "./pattern";
import { Channel } from "./channel";
import type { AgentBrain, AgentCard, AgentSignal, AgentTrouble, CardId, CardOutcome, ChartDrawing, ChatId, SavedChat, Secret } from "./contract";
import { DoorTrouble, type ModelCall, type ModelDoor } from "./door";
import { cutKeys, findKey, keyIn, keyMark, type KeyPrint, secretOf } from "./key-talk";
import { type ChatStore, dateOf, type Memory, mostFacts, written } from "./memory";
import { NewerCard } from "./newer-card";
import { holdsSecret } from "./own-words";
import { messagesFor } from "./prompt";
import type { Settings } from "./settings";
import { addressBook, type Chart, lookups, missedBy, type Moment, type Result, settled, specs, titleOf, type Toolbox } from "./toolbox";
import { freshOf, sawOutside, standingOf } from "./turns";

/** All the agent can know of the wallet. It looks through this and can't reach through it: there is no way from here to a swap, a send, the vault or the key. */
export interface WalletWindow {
  /** Null when nothing could be read yet. */
  snapshot(): Promise<WalletSnapshot | null>;
  /** Newest first. */
  moves(): Promise<readonly Activity[]>;
  /** The wallet's own addresses, to tell a story about them to their owner. */
  own(): Promise<Iterable<string>>;
  /** The networks an address can be valid on, also those this app can't send to. */
  networks(address: string): readonly Network[];
}

/** Questions to the model for one answer, and tools in all of them together. */
const mostRounds = 6, mostCalls = 10;

interface Card {
  readonly id: CardId;
  card: AgentCard;
  outcome: CardOutcome | null;
  readonly replaces: readonly CardId[];
}
interface Turn {
  readonly isMine: boolean;
  text: string;
  readonly date: number;
  cards: Card[];
  readOutside: boolean;
  notes: string[];
  readonly isStopped: boolean;
}
interface Chat {
  readonly id: ChatId;
  turns: Turn[];
  name: string | null;
  isPinned: boolean;
}
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };

const phraseWords = (): string =>
  t("That looks like your seed phrase, so I stopped it here. Nobody has seen it and it wasn't saved. Never type it into a chat, not even this one. If you have already shared it anywhere else, move your money to a new wallet.");
const keyWords = (): string =>
  t("That looks like a private key, so I stopped it here. Nobody has seen it and it wasn't saved. Never type one into a chat, not even this one. If it's a transaction, send me its link instead.");
const lateKeyWords = (): string =>
  t("If that was a private key, somebody may have seen it, because I had already read it as a transaction. It won't be sent or saved again. Move what that wallet holds to a new one.");

/**
 * The agent: it reads what somebody wrote, looks things up, and answers. It keeps its chats on this phone. The model it asks sees only what `messagesFor` lets it, and what the model asks for goes through
 * `Toolbox` and `MoneyRules`.
 */
export class Brain implements AgentBrain {
  readonly settings: Settings;
  private readonly door: ModelDoor;
  private readonly tools: Toolbox;
  private readonly window: WalletWindow;
  private readonly store: ChatStore;
  private readonly clock: Clock;
  private readonly chats = new Map<ChatId, Chat>();
  private readonly charts = new Map<ChatId, Map<string, Chart>>();
  private known: string[] = [];
  /** Below zero while everything is being taken away. */
  private life = 0;
  private readonly loading: Promise<void>;
  /** Goes up when a chat is changed from outside, so an answer that is still being written can't write into it. */
  private readonly edits = new Map<ChatId, number>();
  /** What they called a private key since the app was opened. */
  private readonly keys = new Set<KeyPrint>();

  constructor(parts: { door: ModelDoor; tools: Toolbox; window: WalletWindow; store: ChatStore; settings: Settings; clock: Clock }) {
    [this.door, this.tools, this.window, this.store, this.settings, this.clock] = [parts.door, parts.tools, parts.window, parts.store, parts.settings, parts.clock];
    this.loading = this.store.load().then(({ memory, life }) => {
      if (this.life !== 0) return;
      this.life = life;
      this.known = [...memory.facts];
      for (const chat of memory.chats) if (!this.chats.has(chat.id)) this.chats.set(chat.id, structuredClone(chat) as Chat);
    });
  }

  // The screens' side

  warmUp(): void {
    void this.settings.ready.then(() => (this.settings.now.isAgreed ? this.door.warmUp() : undefined)).catch(() => undefined);
  }

  answer(text: string, chat: ChatId): AsyncIterable<AgentSignal> {
    const stop = new AbortController(), stream = new Channel<AgentSignal>(() => stop.abort());
    // Off the screen first, before anything waits for the chats to be read, and whether or not Stop comes before they are: a seed phrase needs no turns to be known.
    if (holdsSecret(text)) stream.push({ kind: "hide", secret: secretOf(null) });
    // Nobody has said yes to this yet. The screens ask first, and this is why they can't forget to.
    if (!this.settings.now.isAgreed) stream.end();
    else void this.loading.then(() => this.reply(text, chat, stream, stop.signal)).catch(() => stream.push({ kind: "trouble", trouble: { kind: "busy" } })).finally(() => stream.end());
    return stream;
  }

  noted(outcome: CardOutcome, card: CardId, chat: ChatId): void {
    const found = this.find(card, chat);
    for (const one of found) one.outcome = outcome;
    if (found.length > 0) this.save();
  }

  changed(card: AgentCard, id: CardId, chat: ChatId): void {
    const found = this.find(id, chat).at(-1);
    if (!found || written(found.card) === written(card)) return;
    found.card = card;
    this.save();
  }

  private find(id: CardId, chat: ChatId): Card[] {
    return (this.chats.get(chat)?.turns ?? []).flatMap((turn) => turn.cards).filter((card) => card.id === id);
  }

  /**
   * A move names the card it was approved on, and the wallet writes it down before it sends anything. So its record knows of a yes that never got here, because the app was ended in the middle. A card whose
   * money came back stays as it was noted.
   */
  private learn(moves: readonly Activity[]): void {
    const newest = new Map([...moves].sort((a, b) => b.date.getTime() - a.date.getTime()).reverse().flatMap((move) => (move.card === undefined ? [] : [[move.card, move] as const])));
    let hasLearned = false;
    for (const chat of this.chats.values()) {
      for (const card of chat.turns.flatMap((turn) => turn.cards)) {
        const move = newest.get(card.id);
        if (!move || (card.outcome?.kind === "approved" && card.outcome.activity === move.id) || (card.outcome !== null && isBack(move))) continue;
        card.outcome = { kind: "approved", activity: move.id };
        hasLearned = true;
      }
    }
    if (hasLearned) this.save();
  }

  rewind(chat: ChatId, turns: number): void {
    const saved = this.chats.get(chat);
    if (!saved) return;
    this.edit(chat);
    for (let left = turns; left > 0; left -= 1) {
      const last = saved.turns.findLastIndex((turn) => turn.isMine);
      if (last < 0) break;
      saved.turns.splice(last);
    }
    this.save();
  }

  forget(chat: ChatId): void {
    this.edit(chat);
    this.chats.delete(chat);
    this.charts.delete(chat);
    this.save();
  }

  keep(chat: ChatId, name: string | null, isPinned: boolean): void {
    const saved = this.chats.get(chat);
    if (!saved) return;
    [saved.name, saved.isPinned] = [name, isPinned];
    this.save();
  }

  forgetChats(): void {
    for (const chat of this.chats.keys()) this.edit(chat);
    this.chats.clear();
    this.charts.clear();
    this.save();
  }

  async saved(): Promise<readonly SavedChat[]> {
    await this.loading;
    this.learn(await this.window.moves().catch(() => []));
    return structuredClone(this.kept).sort((a, b) => dateOf(b) - dateOf(a));
  }

  facts(): readonly string[] {
    return this.known;
  }
  forgetFact(fact: string): void {
    this.known = this.known.filter((one) => one !== fact);
    this.save();
  }

  async forgetEverything(): Promise<void> {
    for (const chat of this.chats.keys()) this.edit(chat);
    this.chats.clear();
    this.charts.clear();
    this.keys.clear();
    [this.known, this.life] = [[], -1];
    this.tools.web.forget();
    const [next] = await Promise.all([this.store.erase(), this.settings.reset()]);
    if (this.life === -1) this.life = next;
  }

  private edit(chat: ChatId): void {
    this.edits.set(chat, (this.edits.get(chat) ?? 0) + 1);
  }

  /** The chats without the places where a secret was stopped. */
  private get kept(): SavedChat[] {
    return [...this.chats.values()].map((chat): SavedChat => ({ ...chat, turns: chat.turns.filter((turn) => !turn.isStopped) })).filter((chat) => chat.turns.length > 0);
  }
  private get memory(): Memory {
    return { chats: structuredClone(this.kept), facts: [...this.known] };
  }
  private save(): void {
    if (this.life >= 0) void this.store.save(this.memory, this.life);
  }

  private chat(id: ChatId): Chat {
    const found = this.chats.get(id) ?? { id, turns: [], name: null, isPinned: false };
    this.chats.set(id, found);
    return found;
  }
  private turn(isMine: boolean, text: string, isStopped = false): Turn {
    return { isMine, text, date: this.clock.now(), cards: [], readOutside: false, notes: [], isStopped };
  }

  // Secrets

  /**
   * What the app says by itself to a message with a secret in it, or to one that says that the last one was a key. A stopped message leaves its place in the chat, so that going back counts the same messages
   * as the screen does.
   */
  private stop(text: string, id: ChatId): { words: string; secret: Secret } | null {
    const isPhrase = holdsSecret(text), key = isPhrase ? null : keyIn(text, this.chats.get(id)?.turns ?? [], this.keys);
    if (!isPhrase && key === null) return null;
    const secret = secretOf(key), wasOut = key !== null && this.takeOut(key), mark = key !== null && findKey(text) === null ? null : secret.mark, words = isPhrase ? phraseWords() : wasOut ? lateKeyWords() : keyWords();
    if (key !== null) this.keys.add(key);
    this.chat(id).turns.push(this.turn(true, mark ?? text, mark !== null), this.turn(false, words, mark !== null));
    if (mark === null || wasOut) this.save();
    return { words, secret };
  }

  /** Out of every chat that has it. Whether there was one: then it has been sent before anybody said what it is. */
  private takeOut(key: KeyPrint): boolean {
    let wasThere = false;
    for (const turn of [...this.chats.values()].flatMap((chat) => chat.turns)) {
      // They can have written it in pieces. The agent only ever repeats a whole word, and months of its words are looked through here.
      const texts = turn.isMine ? [turn.text] : [turn.text, ...turn.notes].filter((text) => split(text).some((word) => word.length >= 64));
      if (!texts.some((text) => findKey(text) === key)) continue;
      wasThere = true;
      turn.text = turn.isMine ? keyMark : cutKeys(turn.text);
      turn.notes = turn.notes.map(cutKeys);
    }
    return wasThere;
  }

  // One answer

  private async reply(text: string, id: ChatId, stream: Channel<AgentSignal>, signal: AbortSignal): Promise<void> {
    // Logged out or stopped while the chats were still being read.
    if (!this.settings.now.isAgreed || signal.aborted) return;
    // Before anything else: what opens a wallet is not sent to a model, not looked up in public, and not written to a file either.
    const stopped = this.stop(text, id);
    if (stopped) {
      stream.push({ kind: "hide", secret: stopped.secret });
      stream.push({ kind: "text", text: stopped.words });
      return;
    }
    const edit = this.edits.get(id) ?? 0, answer = this.turn(false, ""), isOurs = () => (this.edits.get(id) ?? 0) === edit;
    this.chat(id).turns.push(this.turn(true, text), answer);
    this.save();
    try {
      await this.think(id, answer, isOurs, stream, signal);
    } finally {
      // After a log out there is nothing to keep, and what is written then would be in the name of the wallet before.
      if (isOurs()) this.save();
    }
  }

  private async think(id: ChatId, answer: Turn, isOurs: () => boolean, stream: Channel<AgentSignal>, signal: AbortSignal): Promise<void> {
    const { window, settings } = this, [snapshot, past] = await Promise.all([window.snapshot().catch(() => null), window.moves().catch(() => [])]);
    // Before the turns are read: what is still open in them depends on it.
    this.learn(past);
    const turnsNow = () => { const turns = this.chats.get(id)?.turns ?? [], end = turns.indexOf(answer); return end < 0 ? [] : turns.slice(0, end); };
    const turns = turnsNow(), fresh = freshOf(turns), standing = standingOf(turns, past), coins = snapshot?.coins ?? [];
    const moment: Mutable<Moment> = {
      fresh: fresh.map((one) => one.text), all: turns.filter((turn) => turn.isMine).map((turn) => turn.text), snapshot, moves: past, limits: settings.now, sawOutside: sawOutside(turns), charts: new Map(this.charts.get(id)), cards: [],
      offers: fresh.map((one) => one.offer), standing: standing.card, isStandingOpen: standing.isOpen, networks: (address) => window.networks(address),
    };
    const messages = messagesFor({ moment, facts: this.known, turns, now: this.clock.now() });
    const filter = new AnswerFilter(moment.all, new Map(addressBook(moment).map((one) => [one.name, shortAddress(one.address)]))), card = new CardWords(coins, standing.isOpen ? standing.card : null), newer = new NewerCard(turns, coins, moment.networks);
    let hasText = false, hasCard = false, done = 0, thinks = true;

    /** Into the chat, unless it was taken back while this was being written. */
    const write = (change: (turn: Turn) => void) => { if (isOurs()) change(answer); };
    /**
     * A card about money is on file before it is on the screen, with the older ones it takes the place of. From then on it can be approved, and whenever the app is ended, the file never has both of them open.
     */
    const add = async (shown: AgentCard, name: CardId): Promise<boolean> => {
      const replaces = newer.replacedBy(shown);
      write((turn) => turn.cards.push({ id: name, card: shown, outcome: null, replaces }));
      if (isMoney(shown) && this.life >= 0) await this.store.save(this.memory, this.life);
      // Nobody may approve one that no file knows of.
      if (!isOurs()) return false;
      stream.push({ kind: "card", id: name, card: shown, replaces });
      return replaces.length > 0;
    };
    const say = (words: string) => {
      if (words === "") return;
      hasText = true;
      write((turn) => (turn.text += words));
      stream.push({ kind: "text", text: words });
    };

    // A card is an answer too. The model may put one up without a word.
    for (let round = 0; round < mostRounds; round += 1) {
      // Taken back while this was being worked on.
      if (!settings.now.isAgreed || !isOurs() || signal.aborted) return;
      const isLast = round === mostRounds - 1 || done >= mostCalls, calls: ModelCall[] = [];
      let words = "";
      try {
        for await (const piece of this.door.ask({ messages, tools: isLast ? [] : specs, thinks }, signal)) {
          // Leaving the loop closes the door too, also one that doesn't listen to the signal.
          if (signal.aborted) return;
          if (piece.kind === "call") {
            calls.push(piece.call);
            continue;
          }
          // A second go at talking starts on a line of its own.
          if (words === "" && hasText) say("\n\n");
          words += piece.text;
          say(card.take(filter.take(piece.text)));
        }
      } catch (error) {
        if (signal.aborted) return;
        say(filter.finish());
        stream.push({ kind: "trouble", trouble: troubleOf(error) });
        return;
      }
      if (signal.aborted) return;
      say(card.take(filter.finish()) + card.finish(calls.length === 0 || isLast));
      if (calls.length === 0 || isLast) {
        if (hasText || hasCard) return;
        // All thinking and no answer. Asked once more without the thinking.
        if (!thinks || isLast) break;
        thinks = false;
        continue;
      }
      messages.push({ role: "assistant", text: words, calls });
      const results = await this.run(calls.slice(0, mostCalls - done), moment, stream, signal, add, () => standingOf(turnsNow(), past));
      if (signal.aborted) return;
      for (const { call, result } of results) {
        done += 1;
        hasCard ||= result.card !== undefined;
        messages.push({ role: "tool", text: result.text, callId: call.id });
        if (result.isOutside) filter.outside += ` ${result.text.toLowerCase()}`;
        // Taken back or logged out since: nothing of it stays.
        if (!isOurs()) return;
        if (result.card) card.add(result.card, result.text);
        if (result.chart) this.charts.set(id, new Map(this.charts.get(id)).set(result.chart.name, result.chart));
        if (result.drawn) write((turn) => keepDrawings(result.drawn!.drawings, result.drawn!.card, turn));
        if (result.fact !== undefined && !this.known.includes(result.fact)) this.known = [...this.known, result.fact].slice(-mostFacts);
        write((turn) => {
          turn.notes.push(`${call.name}: ${result.text}`);
          turn.readOutside ||= result.isOutside === true;
        });
      }
      // Each call needs an answer, also one that was too many.
      for (const call of calls) if (!messages.some((one) => one.callId === call.id)) messages.push({ role: "tool", text: "Not run: too many calls for one answer. Answer with what you have.", callId: call.id });
    }
    if (!hasText && !hasCard) stream.push({ kind: "trouble", trouble: { kind: "busy" } });
  }

  /** Runs what the model asked for. Looking things up happens side by side. Cards and drawings come one after the other, because each has to know about the one before. */
  private async run(
    asked: readonly ModelCall[], moment: Mutable<Moment>, stream: Channel<AgentSignal>, signal: AbortSignal, add: (card: AgentCard, id: CardId) => Promise<boolean>, standing: () => { card: AgentCard | null; isOpen: boolean },
  ): Promise<{ call: ModelCall; result: Result }[]> {
    const calls = asked.map(settled), results = new Map<number, Result>(), charts = new Map(moment.charts), steps = calls.map(() => crypto.randomUUID());
    moment.charts = charts;
    const begin = (index: number) => { const [title, past] = titleOf(calls[index]!.name); stream.push({ kind: "began", id: steps[index]!, title, past }); };
    const look = (call: ModelCall, at: Moment): Promise<Result> => this.tools.run(call, at).catch(() => ({ text: "That didn't work just now.", detail: "Didn't work" }));
    const end = async (index: number, found: Result): Promise<void> => {
      const { name } = calls[index]!;
      let result = found;
      // Two charts asked for at once would both be called chart1.
      if (name === "chart" && result.chart && charts.has(result.chart.name)) {
        const other = `chart${charts.size + 1}`;
        result = { ...result, text: result.text.replace(`${result.chart.name} is on`, `${other} is on`), chart: { ...result.chart, name: other } };
      }
      results.set(index, result);
      if (result.chart) charts.set(result.chart.name, result.chart);
      if (result.isOutside) moment.sawOutside = true;
      const missed = missedBy(name, result);
      stream.push({ kind: "finished", id: steps[index]!, detail: result.detail, ...(missed === null ? {} : { missed }) });
      if (result.card) {
        if (await add(result.card, result.cardId ?? crypto.randomUUID())) results.set(index, { ...result, text: `${result.text} It takes the place of the card before, which is closed now.` });
        moment.cards = [...moment.cards, result.card];
      }
      if (result.drawn) stream.push({ kind: "draw", on: result.drawn.card, drawings: result.drawn.drawings });
    };
    const now: Moment = { ...moment, charts: new Map(charts) };
    let ends: Promise<void> = Promise.resolve();
    await Promise.all(calls.map(async (call, index) => {
      if (!lookups.has(call.name)) return;
      begin(index);
      const result = await look(call, now);
      ends = ends.then(() => (signal.aborted ? undefined : end(index, result)));
      await ends;
    }));
    for (const [index, call] of calls.entries()) {
      if (lookups.has(call.name) || signal.aborted) continue;
      begin(index);
      // As it is now. They can have changed it by hand while the model was thinking.
      const { card, isOpen } = standing();
      [moment.standing, moment.isStandingOpen] = [card, isOpen];
      await end(index, await look(call, moment));
    }
    return calls.flatMap((call, index) => { const result = results.get(index); return result ? [{ call, result }] : []; });
  }
}

/** New drawings on a chart that was shown in this same answer belong to its saved card. */
function keepDrawings(drawings: readonly ChartDrawing[], on: CardId, turn: Turn): void {
  const chart = turn.cards.find((one) => one.id === on);
  if (chart?.card.kind === "chart") chart.card = { kind: "chart", ask: { ...chart.card.ask, drawings } };
}

const troubleOf = (error: unknown): AgentTrouble => (error instanceof DoorTrouble ? error.trouble : { kind: "busy" });
