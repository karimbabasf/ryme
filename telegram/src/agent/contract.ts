import type { Amount } from "../amount";
import type { CoinId, Network } from "../wallet";

/**
 * The seam between the agent's brain and its screens: the web twin of Ryme/Agent/AgentContract.swift. The brain sends these, the screens draw them, and
 * neither knows more about the other. Amounts, prices and addresses in here come from the wallet or a chain, never from the model's words.
 *
 * Saved with `saveJson`-like care: an `Amount` holds a bigint and dates are milliseconds, so a chat survives a restart exactly.
 */

/** Whoever answers. One stream for one message, ending when the answer is complete. Breaking out of it stops the answer. */
export interface AgentBrain {
  /** Get ready before the first word is typed: the proof of the model's hardware takes seconds the first time. */
  warmUp(): void;
  answer(text: string, chat: ChatId): AsyncIterable<AgentSignal>;
  /** What became of a card, so the agent knows it next time it is asked. */
  noted(outcome: CardOutcome, card: CardId, chat: ChatId): void;
  /** What somebody filled in or changed on a card by hand. "Make it 30" is about the card as they see it. */
  changed(card: AgentCard, id: CardId, chat: ChatId): void;
  /** Takes the last turns back, for an edit or another try. One turn is one message of the person with everything that answered it. */
  rewind(chat: ChatId, turns: number): void;
  forget(chat: ChatId): void;
  /** The name somebody gave a chat, and whether it is pinned. */
  keep(chat: ChatId, name: string | null, isPinned: boolean): void;

  /** Their yes, and what the agent may set up. Without the yes nothing leaves the phone, not even to get ready. */
  readonly settings: AgentSettings;

  /** The chats kept on this phone, the last one used first. */
  saved(): Promise<readonly SavedChat[]>;
  /** What the agent remembers about its person, at most ten lines. */
  facts(): readonly string[];
  forgetFact(fact: string): void;
  /** Every chat. What it remembers stays. */
  forgetChats(): void;
  /** For a log out: every chat, every fact, the limits and the yes, off this phone. */
  forgetEverything(): Promise<void>;
}

export type ChatId = string;
export type CardId = string;

/** The twin of AgentSettings.swift. The brain holds every one of these by itself, not only the screens. */
export interface AgentSettings {
  readonly now: AgentLimits;
  change(change: Partial<AgentLimits>): void;
  /** Has to work without its object: React is handed the function alone. */
  readonly subscribe: (this: void, heard: () => void) => () => void;
}

export interface AgentLimits {
  readonly isAgreed: boolean;
  readonly maySwap: boolean;
  readonly maySend: boolean;
  /** Dollars. Null is no limit. */
  readonly mostPerMove: 10 | 100 | 1000 | null;
  readonly onlyKnownPeople: boolean;
}

export interface SavedCard {
  readonly id: CardId;
  readonly card: AgentCard;
  readonly outcome: CardOutcome | null;
  /** The older cards it took the place of. None of them can be approved any more, for as long as this one is in the chat. */
  readonly replaces: readonly CardId[];
}

export interface SavedTurn {
  readonly isMine: boolean;
  readonly text: string;
  readonly date: number;
  readonly cards: readonly SavedCard[];
  /** Words of strangers were read for it. */
  readonly readOutside: boolean;
  /** What was looked up, for the model to go on with. Not for a screen. */
  readonly notes: readonly string[];
  /** There was a secret in it, and this only holds its place. Never written down. */
  readonly isStopped: boolean;
}

/** A chat as it was left. */
export interface SavedChat {
  readonly id: ChatId;
  readonly turns: readonly SavedTurn[];
  /** Only what somebody chose. */
  readonly name: string | null;
  readonly isPinned: boolean;
}

export type AgentSignal =
  /** "Reading your balance", and "Read your balance" once it has. */
  | { kind: "began"; id: string; title: string; past: string }
  /** `missed` takes the place of `past` when nothing came of it: "Didn't set up the send". */
  | { kind: "finished"; id: string; detail: string; missed?: string }
  /** Words as they arrive. The screen sets the pace. */
  | { kind: "text"; text: string }
  | { kind: "card"; id: CardId; card: AgentCard; replaces: readonly CardId[] }
  /** New drawings for a chart that is already in this chat, in place of the ones it had. None at all wipes it clean. */
  | { kind: "draw"; on: CardId; drawings: readonly ChartDrawing[] }
  /** A seed phrase or a key that they wrote. It leaves the screen too, wherever it stands. */
  | { kind: "hide"; secret: Secret }
  /** The answer stopped here. */
  | { kind: "trouble"; trouble: AgentTrouble };

/** What must not stay anywhere, told by its looks. It holds no secret itself. */
export interface Secret {
  readonly mark: string;
  isIn(text: string): boolean;
}

export type AgentTrouble =
  | { kind: "offline" }
  | { kind: "busy" }
  /** Today's messages are used up. */
  | { kind: "dailyLimit"; until: number }
  /** The model's hardware could not prove itself, so nothing was sent. */
  | { kind: "notPrivate" }
  /** NEAR's list of what its machines may run is over 30 days old here, so nothing was sent. Only here, not on iPhone, where the list comes with the app. */
  | { kind: "outOfDate" }
  /** Telegram signs who somebody is once, when the app opens, and that is too old now. Only here, not on iPhone: "Close Ryme and open it again". */
  | { kind: "openAgain" };

export type CardOutcome = { kind: "approved"; activity: string } | { kind: "declined" } | { kind: "failed" };

/** A send as far as it is settled. Each part is what the person plainly wrote or tapped themselves, or it is null, and then they fill it in on the card. */
export interface SendDraft {
  readonly coin: CoinId | null;
  readonly network: Network | null;
  readonly address: string | null;
  readonly amount: Amount | null;
  /** The addresses in this chat, to tap. Nobody says that one of them is meant. */
  readonly known: readonly string[];
}

/** The same for a swap. The agent may have chosen the coins and the amount, where the person left them open. */
export interface SwapDraft {
  readonly from: CoinId;
  readonly to: CoinId | null;
  readonly pay: Amount | null;
  readonly slippage: 0.005 | 0.01 | 0.02;
}

export type AgentCard =
  /** Filled in as far as it is clear, and not agreed to. The card asks for its own quote and keeps it fresh. */
  | { kind: "swap"; draft: SwapDraft }
  | { kind: "send"; draft: SendDraft }
  | { kind: "receive"; coin: CoinId; network: Network | null }
  | { kind: "balance" }
  | { kind: "price"; coin: CoinId }
  | { kind: "chart"; ask: ChartAsk }
  | { kind: "story"; story: ChainStory }
  | { kind: "address"; story: AddressStory }
  | { kind: "news"; items: readonly NewsItem[] };

// Charts

export const candleSpans = ["15m", "1H", "4H", "1D", "1W"] as const;
export type CandleSpan = (typeof candleSpans)[number];
export const spanSeconds: Record<CandleSpan, number> = { "15m": 900, "1H": 3600, "4H": 14_400, "1D": 86_400, "1W": 604_800 };

/** `time` in milliseconds. */
export interface Candle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

/** What a chart shows. `symbol` is for a coin the wallet doesn't hold. */
export interface ChartAsk {
  readonly coin: CoinId | null;
  readonly symbol: string;
  readonly name: string;
  readonly span: CandleSpan;
  readonly drawings: readonly ChartDrawing[];
}

export interface CandleSource {
  /** Oldest first, at most `count`, the last one still open unless `before` is given. */
  candles(ask: ChartAsk, span: CandleSpan, before: number | null, count: number, signal?: AbortSignal): Promise<readonly Candle[]>;
}

export interface ChartSpot {
  readonly time: number;
  readonly price: number;
}

export type ChartShape =
  | { kind: "level"; price: number }
  | { kind: "zone"; low: number; high: number }
  | { kind: "line"; from: ChartSpot; to: ChartSpot }
  | { kind: "marker"; at: ChartSpot }
  | { kind: "plan"; isLong: boolean; entry: number; stop: number; target: number };

/** Already checked against the candles: every time and price in here is real, or a target the app allowed. */
export interface ChartDrawing {
  readonly id: string;
  readonly shape: ChartShape;
  /** At most 24 characters, on the chart. */
  readonly label: string;
  /** One line under "Why". */
  readonly reason: string;
}

// Chains. No page addresses on purpose, not as on iPhone: Telegram's terms (7.4) let no Mini App link to a site about other chains. Hashes copy with a tap.

export interface ChainChange {
  readonly owner: string;
  /** A name somebody is known by, such as "Uniswap", or null. */
  readonly ownerName: string | null;
  readonly symbol: string;
  readonly coin: CoinId | null;
  /** Positive came in. */
  readonly amount: Amount;
  /** In dollars at the time, always positive. */
  readonly worth: number | null;
}

export interface ChainStory {
  readonly network: Network;
  readonly hash: string;
  readonly status: { kind: "pending" } | { kind: "done" } | { kind: "failed"; reason: string | null };
  readonly date: number | null;
  /** "Swapped 1,200 USDC for 0.31 ETH on Uniswap", made from the changes. */
  readonly sentence: string;
  /** The account it is about first. At most eight, `more` counts the rest. */
  readonly changes: readonly ChainChange[];
  readonly more: number;
  readonly fee: Amount | null;
  readonly feeSymbol: string | null;
  readonly feeWorth: number | null;
  readonly method: string | null;
  readonly contract: string | null;
  readonly contractName: string | null;
  /** What could not be found out, one short line each. */
  readonly unknowns: readonly string[];
}

export interface AddressStory {
  readonly network: Network;
  readonly address: string;
  readonly name: string | null;
  readonly holdings: readonly { readonly symbol: string; readonly coin: CoinId | null; readonly amount: Amount; readonly worth: number | null }[];
  readonly recent: readonly ChainStory[];
  readonly warnings: readonly string[];
  /** Holdings with a price that did not fit in the list, and those nobody prices, which are mostly junk. */
  readonly more: number;
  readonly unpriced: number;
  /** Other networks where the same address holds something. */
  readonly alsoOn: readonly Network[];
  /** Null when nobody could say. */
  readonly isContract: boolean | null;
  /** Nothing has ever happened there. */
  readonly isUnused: boolean;
}

/** Words and their paper, without a link, for the same reason. */
export interface NewsItem {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly date: number;
  readonly summary: string | null;
}
