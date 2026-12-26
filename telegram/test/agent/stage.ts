import { parseAmount } from "../../src/amount";
import type { Clock } from "../../src/engine/clock";
import { type Http, NoAnswer } from "../../src/engine/http";
import { Brain, type WalletWindow } from "../../src/agent/brain";
import { isMoney, networkOf } from "../../src/agent/cards";
import type { AgentCard, AgentLimits, AgentSignal, AgentTrouble, CardId, ChartDrawing, SavedCard, SavedChat, SavedTurn, Secret, SendDraft, SwapDraft } from "../../src/agent/contract";
import type { ModelAsk, ModelCall, ModelDoor, ModelPiece } from "../../src/agent/door";
import { ChatStore, type Memory } from "../../src/agent/memory";
import { Settings } from "../../src/agent/settings";
import { Toolbox } from "../../src/agent/toolbox";
import { Web } from "../../src/agent/web";
import type { NetworkId } from "../../src/engine/networks";
import type { Activity, ActivityStatus, WalletSnapshot } from "../../src/wallet";
import { agreed, coins, MemoryNotes, networks } from "./support";
import { testKey } from "./support";

/** A wallet to look at, a model that says what it was told to, and a web that answers the same way every time. The twin of the helpers in BrainTests.swift. */
export const stageNow = Date.parse("2026-12-19T20:00:00Z");
export const phrase = "shoot island position soft burden budget tooth cruel issue economy destroy above";
export const hash = "07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e";

let calls = 0;
export const call = (name: string, fields: object | string = {}): ModelPiece => ({ kind: "call", call: { id: `call${(calls += 1)}`, name, arguments: typeof fields === "string" ? fields : JSON.stringify(fields) } });
export const text = (words: string): ModelPiece => ({ kind: "text", text: words });

/** Holds whoever comes to it until it is opened. */
export class Gate {
  private open_!: () => void;
  private came!: () => void;
  readonly opened = new Promise<void>((resolve) => (this.open_ = resolve));
  readonly arrival = new Promise<void>((resolve) => (this.came = resolve));
  wait(): Promise<void> {
    this.came();
    return this.opened;
  }
  open(): void {
    this.open_();
  }
}

/** Says what it was told to say, one entry for each time it is asked, and keeps what it was asked. */
export class ScriptedDoor implements ModelDoor {
  readonly asks: ModelAsk[] = [];
  readonly signals: AbortSignal[] = [];
  warmUps = 0;
  closed = 0;
  trouble: Error | null = null;
  gate: Gate | null = null;
  private readonly rounds: ModelPiece[][];
  constructor(...rounds: ModelPiece[][]) {
    this.rounds = [...rounds];
  }
  warmUp(): Promise<void> {
    this.warmUps += 1;
    return Promise.resolve();
  }
  async *ask(ask: ModelAsk, signal: AbortSignal): AsyncGenerator<ModelPiece> {
    this.asks.push({ ...ask, messages: structuredClone(ask.messages) });
    this.signals.push(signal);
    const pieces = this.next(ask);
    try {
      await this.gate?.wait();
      yield* pieces;
      if (this.trouble) throw this.trouble;
    } finally {
      this.closed += 1;
    }
  }
  protected next(_ask: ModelAsk): ModelPiece[] {
    return this.rounds.shift() ?? [];
  }
  /** Everything it was told by a tool, the last one last. */
  get told(): string[] {
    return this.asks.flatMap((ask) => ask.messages).filter((one) => one.role === "tool").map((one) => one.text);
  }
  get calls(): ModelCall[] {
    return this.asks.flatMap((ask) => ask.messages).flatMap((one) => one.calls ?? []);
  }
}

export interface ShownCard {
  readonly id: CardId;
  readonly card: AgentCard;
}
/** Everything one answer put on the screen. */
export interface Shown {
  text: string;
  steps: string[];
  details: string[];
  missed: string[];
  cards: ShownCard[];
  moves: AgentCard[];
  replaced: CardId[];
  drawn: { on: CardId; drawings: readonly ChartDrawing[] }[];
  hidden: Secret | null;
  trouble: AgentTrouble | null;
  signals: AgentSignal[];
}
export async function listen(stream: AsyncIterable<AgentSignal>): Promise<Shown> {
  const shown: Shown = { text: "", steps: [], details: [], missed: [], cards: [], moves: [], replaced: [], drawn: [], hidden: null, trouble: null, signals: [] };
  for await (const signal of stream) {
    shown.signals.push(signal);
    switch (signal.kind) {
      case "began": shown.steps.push(signal.title); break;
      case "finished": shown.details.push(signal.detail); if (signal.missed !== undefined) shown.missed.push(signal.missed); break;
      case "text": shown.text += signal.text; break;
      case "card": shown.cards.push({ id: signal.id, card: signal.card }); if (isMoney(signal.card)) shown.moves.push(signal.card); shown.replaced.push(...signal.replaces); break;
      case "draw": shown.drawn.push({ on: signal.on, drawings: signal.drawings }); break;
      case "hide": shown.hidden = signal.secret; break;
      case "trouble": shown.trouble = signal.trouble;
    }
  }
  return shown;
}

/** One day that never ends, for the same words every time. Waiting goes ten times as fast, and not at once: whoever gives up after eight seconds would give up before anybody answered. */
class StageClock implements Clock {
  private gone = 0;
  now = (): number => stageNow;
  steady = (): number => this.gone;
  async pause(milliseconds: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, milliseconds / 10));
    this.gone += milliseconds;
  }
}

/** A price that swings between 100 and 110, as in MarketTests.swift. */
function candles(step: number, start: number): string {
  const turns = [100, 110, 100, 112, 100, 114, 108], closes = turns.slice(1).flatMap((to, index) => Array.from({ length: step }, (_, at) => turns[index]! + ((to - turns[index]!) * at) / step)).concat(108);
  return JSON.stringify(closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1]!;
    return { t: start + index * 3_600_000, o: String(open), h: String(Math.max(open, close) + 0.1), l: String(Math.min(open, close) - 0.1), c: String(close), v: String(index > 55 ? 300 : 100) };
  }));
}

export class Stage {
  moves: Activity[] = [];
  answers: Record<string, string> = {};
  limits: AgentLimits = agreed;
  hasSnapshot = true;
  readonly notes: MemoryNotes;
  key: Uint8Array | null = new Uint8Array(32).fill(7);
  /** Which services were asked. */
  readonly asked: string[] = [];
  readonly clock = new StageClock();
  private readonly stores: (ChatStore | Settings)[] = [];
  constructor(notes = new MemoryNotes()) {
    this.notes = notes;
  }

  private answer(host: string, question: string): Promise<{ status: number; body: Uint8Array }> {
    this.asked.push(host);
    const answers = Object.entries({ candleSnapshot: candles(25, stageNow - 150 * 3_600_000), ...this.answers }).sort(([a], [b]) => b.length - a.length), found = answers.find(([part]) => question.includes(part));
    return found ? Promise.resolve({ status: 200, body: new TextEncoder().encode(found[1]) }) : Promise.reject(new NoAnswer());
  }
  get window(): WalletWindow {
    const snapshot: WalletSnapshot = { coins: [...coins], readAt: new Date(stageNow), waitingNear: parseAmount("0")!, moving: new Set() };
    return { snapshot: () => Promise.resolve(this.hasSnapshot ? snapshot : null), moves: () => Promise.resolve(this.moves), own: () => Promise.resolve([]), networks };
  }
  get store(): ChatStore {
    return new ChatStore(this.notes, () => Promise.resolve(this.key));
  }
  get tools(): Toolbox {
    const http: Http = ({ url, body }) => this.answer(new URL(url).host, `${url} ${body ?? ""}`), web = new Web(http, ({ to, path, body }) => this.answer(to, `https://${to}${path} ${body ?? ""}`), this.clock);
    return new Toolbox(web, () => this.window.own());
  }
  /** Somebody who has said yes, unless `limits` say something else. `fresh` is what a real start does: the settings are read from the notes. */
  async brain(door: ModelDoor): Promise<Brain> {
    const settings = new Settings(this.notes, testKey);
    await settings.ready;
    if (!this.notes.kept.has("ryme.agent.settings") && this.limits.isAgreed) settings.change(this.limits);
    return this.raw(door, settings);
  }
  raw(door: ModelDoor, settings = new Settings(this.notes, testKey)): Brain {
    const { store } = this;
    this.stores.push(store, settings);
    return new Brain({ door, tools: this.tools, window: this.window, store, settings, clock: this.clock });
  }
  /** Puts a chat on file, as an earlier run of the app left it. */
  async had(...chats: SavedChat[]): Promise<void> {
    await this.store.save({ chats, facts: [] }, 0);
  }
  /** Once every save that was on its way is on file. */
  async landed(): Promise<void> {
    await quiet();
    for (const store of this.stores as unknown as { queue: Promise<unknown> }[]) for (let last: unknown = null; last !== store.queue;) await (last = store.queue);
  }
  /** What is on file, read as the next start of the app would. */
  async filed(): Promise<Memory> {
    await this.landed();
    return (await this.store.load()).memory;
  }
}

/** Until everything that was on its way has landed. Nothing in here waits for a real clock. */
export async function quiet(turns = 30): Promise<void> {
  for (let left = turns; left > 0; left -= 1) await new Promise((resolve) => setImmediate(resolve));
}

// Short ways to write down what a chat holds

const amountOf = (words: string | null) => (words === null ? null : parseAmount(words)!);
export const sendDraft = (amount: string | null, coin: string | null, network: NetworkId | null, address: string | null): SendDraft => ({ amount: amountOf(amount), coin, network: network && networkOf(network), address, known: [] });
export const sendCard = (...parts: Parameters<typeof sendDraft>): AgentCard => ({ kind: "send", draft: sendDraft(...parts) });
export const swapDraft = (pay: string | null, from: string, to: string | null): SwapDraft => ({ from, to, pay: amountOf(pay), slippage: 0.01 });
export const swapCard = (...parts: Parameters<typeof swapDraft>): AgentCard => ({ kind: "swap", draft: swapDraft(...parts) });

export const saved = (card: AgentCard, more: Partial<SavedCard> = {}): SavedCard => ({ id: crypto.randomUUID(), card, outcome: null, replaces: [], ...more });
export const mine = (words: string, date = stageNow): SavedTurn => ({ isMine: true, text: words, date, cards: [], readOutside: false, notes: [], isStopped: false });
export const theirs = (words: string, more: Partial<SavedTurn> = {}): SavedTurn => ({ ...mine(words), isMine: false, ...more });
export const chatOf = (id: string, turns: readonly SavedTurn[], more: Partial<SavedChat> = {}): SavedChat => ({ id, turns, name: null, isPinned: false, ...more });
/** What was said, theirs first and then in turn. */
export const inTurn = (says: readonly string[]): SavedTurn[] => says.map((words, index) => (index % 2 === 0 ? mine(words) : theirs(words)));

export function sent(amount: string, to: string, more: { network?: NetworkId; daysAgo?: number; status?: ActivityStatus; card?: string; arrived?: string; back?: string } = {}): Activity {
  const { network = "base", daysAgo = 1, status = { kind: "done" }, card, arrived, back } = more;
  return {
    id: crypto.randomUUID(), what: { kind: "sent", amount: parseAmount(amount)!, coin: "USDC", to, network: networkOf(network) }, date: new Date(stageNow - daysAgo * 86_400_000), status, arrived: amountOf(arrived ?? null),
    back: amountOf(back ?? null), ...(card === undefined ? {} : { card }),
  };
}
