import type { Amount } from "./amount";

/**
 * Everything the screens need from the wallet: the web twin of Ryme/UI/WalletService.swift.
 * Amounts are exact. Prices and dollars are plain numbers and are for looking at only.
 *
 * Calls that move money take the approval with them. They reject with `WalletError` `faceRefused` when Face ID
 * says no, and the screen then asks for the password and calls again. A transfer that was sent but got no
 * answer is not an error: it returns an activity that is still `checking`.
 *
 * Calls with a `signal` stop before anything is signed when it aborts (Back, Close). They reject with an AbortError.
 */
export interface WalletService {
  /** Reads the phone's storage once. Nothing else works before it resolves. */
  open(): Promise<WalletDoor>;
  /**
   * Refused with `oldWallet` while a key from before could still come back, or where this Telegram account had a wallet. With
   * `isOldLost` the owner says that it is lost for good, and that is the one way past.
   */
  create(password: string, isOldLost?: boolean): Promise<void>;
  /** At the door `leftBehind`: Telegram asks the person, and the door says what came of it. */
  bringBack(): Promise<WalletDoor>;
  /**
   * Also for the wallet that is on this phone, when its password is forgotten: its own 12 words give it a new one. At the door
   * `leftBehind` it is refused with `oldWallet` like `create`, because other words close off the key that was left there.
   */
  restore(words: string[], password: string, isOldLost?: boolean): Promise<void>;
  unlock(approval: Approval): Promise<void>;
  lock(): void;
  backupWords(password: string): Promise<string[]>;
  /** The person found three of the words on their paper. Typing all 12 to bring a wallet back counts too. Nothing else does. */
  markBackedUp(): Promise<void>;
  isBackedUp(): boolean;
  /**
   * Whether this wallet is still the one in this phone. Another copy of the app may have logged out, and let the next one in. Rejects when the
   * phone did not say, and then nobody may be shown an address.
   */
  isHere(): Promise<boolean>;
  /** Called when something was refused because this wallet is not in the phone any more. `open` says what is. */
  onLoggedOut?: () => void;
  /**
   * Whether it may have held money, or may be getting some. False only when it was made here, neither an address of it nor its words were ever
   * shown, and a look at everything, right now, finds nothing.
   */
  wasUsed(): Promise<boolean>;
  /** What would still end in this wallet, from everything on record, also what was put away on Home. */
  coming(): Promise<Coming>;
  /**
   * Takes every copy of the key off this phone, and what it knew about the wallet except its moves. Answers with what is here then: `empty`
   * when it is done, `leftBehind` when an earlier login's key is still here, `unreadable` when nobody can tell, `locked` when the next wallet is
   * here already, which is not touched. Rejects when the wallet is still here, whole.
   *
   * Only for somebody who can open it: the password, and where Face ID opens this wallet the face as well. Both, because the phone's passcode passes
   * Telegram's Face ID check. An abort before both have said yes keeps everything.
   */
  logOut(password: string, signal?: AbortSignal): Promise<WalletDoor>;
  /** Rejects with what is wrong with them when they are not the 12 words of the wallet on this phone. Changes nothing. */
  checkWords(words: string[]): Promise<void>;
  /** Rejects with what is wrong with them as a seed phrase, before anybody picks a password for them. It says nothing about whose they are. */
  checkPhrase(words: string[]): Promise<void>;
  changePassword(to: string, approval: Approval): Promise<void>;
  /** Face ID opens the wallet. False when the phone has none, or it was never turned on here. */
  hasFace(): boolean;
  turnOnFace(password: string): Promise<void>;

  /** The last good read, kept on the phone. Shown with its age when a new read fails. */
  lastSnapshot(): WalletSnapshot | null;
  snapshot(): Promise<WalletSnapshot>;
  /** What NEAR Intents has closed right now. Never rejects, and empty also when nobody said. It only informs: a price that comes counts whatever this says. */
  outages(): Promise<readonly Outage[]>;
  chart(coin: CoinId, range: ChartRange): Promise<PricePoint[]>;
  activity(coin: CoinId): Promise<Activity[]>;
  /** Everything that moved money in this wallet, newest first. */
  history(): Promise<Activity[]>;
  /** Everything that proves one activity. Null when this phone has no record of it. */
  trail(activity: Activity): Promise<Trail | null>;
  /** Every new state of one activity until nothing is left to find out. Returns the stop function. */
  follow(activity: Activity, onUpdate: (next: Activity) => void): () => void;
  /**
   * What is on its way, and what ended without its owner having seen that: now, and after every change. Newest first. It
   * outlives the app being closed. Returns the stop function.
   */
  moves(onChange: (moves: Activity[]) => void): () => void;
  /** Its owner has seen it like this, or put it away. It is out of `moves` until there is something new to say. */
  saw(activity: Activity): Promise<void>;
  /** A screen showed its owner that it went, so nobody has to warn about it before the coin's next move. */
  told(activity: Activity): Promise<void>;
  /** What comes to a one-time address, from the first sign of it. Returns the stop function. */
  arrivals(deposit: Deposit, onUpdate: (next: Activity) => void): () => void;
  /**
   * Brings in the moves the wallet's other devices wrote into its book, and sends what this one did. At most every 30 seconds: Home and Activity call it while
   * they are in sight. True when a move came in or changed. Never rejects.
   */
  catchUp(): Promise<boolean>;

  swapQuote(request: SwapRequest, signal?: AbortSignal): Promise<SwapQuote>;
  /**
   * `onGone`: it is signed and written down, so it goes and nothing calls it off. The answer comes two seconds later at the latest, as `checking` when
   * nobody has said by then how it went. With a `card` it goes once for all the cards of one wish: `alreadySent` while one of them has paid and the
   * money is not back.
   */
  swap(quote: SwapQuote, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity>;

  /** The networks an address can be valid on, also those this app cannot send to. Empty means it is not an address. */
  networksFor(address: string): Network[];
  sendQuote(request: SendRequest, signal?: AbortSignal): Promise<SendQuote>;
  send(quote: SendQuote, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity>;

  deposit(coin: CoinId, network: Network, signal?: AbortSignal): Promise<Deposit>;
  /** Moves NEAR that arrived at the wallet's own address into the balance. */
  bringIn(deposit: Deposit, approval: Approval, signal?: AbortSignal, onGone?: () => void): Promise<Activity>;

  /** Whether anybody counts points. Without a server the app never mentions sending anything. */
  readonly hasPoints: boolean;
  /** Sends what the points server needs and brings back what it says. Only ever called with the owner's yes. Rejects with a `PointsError`. */
  points(ask: PointsAsk): Promise<PointsState>;
  /** Somebody opened the app. Whoever hears of it is never told who. Only ever called with the owner's yes to points. */
  noteOpening(): Promise<void>;
  /** What the screens wrote down with `notePoints`: the yes, and the last numbers. Null when there is nothing, or only another wallet's. Rejects when the phone did not say. */
  pointsNote(): Promise<string | null>;
  /** On this phone only. Null takes it away, and so does logging out. */
  notePoints(text: string | null): Promise<void>;
  /**
   * What the chats on this phone are locked with: AES-GCM, made from the points key and from nothing else, so it goes with a log out and the same
   * seed phrase gives the same one. Null until the wallet was opened with its password once (`points` says `locked` then).
   */
  chatKey(): Promise<CryptoKey | null>;
  /** The wallet's own addresses: its NEAR account and its TON address. The agent tells its owner when a story is about one of them. Empty while no wallet is open. */
  ownAddresses(): string[];
}

/** What can be asked of the points server. `hello`: after the yes, and when a move has ended. `visit`: the points page is open. `check`: one task, counted again now. */
export type PointsAsk = { kind: "hello" } | { kind: "visit" } | { kind: "claim" } | { kind: "check"; task: string };

/**
 * What the server last said about a wallet's points. Every number in it is the server's, and so is the clock. Points are whole units: 1,296,000 are
 * one point, so a second of the drip is 5, a day of it a third of a point and a dollar swapped 129,600.
 */
export interface PointsState {
  /** Claimed. */
  readonly balance: number;
  /** Earned by swaps and by tasks, and not claimed yet. */
  readonly fromSwaps: number;
  readonly fromTasks: number;
  /** How long the drip had been running when the server answered, in seconds. Null when it didn't say. */
  readonly dripped: number | null;
  /** Dollars swapped that count. */
  readonly swapped: number;
  readonly tasks: readonly PointsTask[];
  /** What this very answer claimed. */
  readonly claimed: number | null;
}

export interface PointsTask {
  readonly id: string;
  readonly points: number;
  readonly goal: number;
  readonly reached: number;
  readonly measure: "dollars" | "coins" | "weeks" | "days";
  readonly isDone: boolean;
}

export type PointsTrouble =
  /** There is no server. */
  | "closed"
  /** Nobody answered, or it was too busy to. */
  | "offline"
  /** Less than 0.01 is ready. */
  | "nothing"
  /** This phone has no points key yet. A face does not open the words it is made from, so it takes the password once. */
  | "locked"
  /** The server said no to this wallet or this app. */
  | "refused"
  /** This Telegram account started points for as many new wallets as it may in a day. Only these points wait, the wallet needs nothing from the server. */
  | "tomorrow";

export class PointsError extends Error {
  readonly trouble: PointsTrouble;
  constructor(trouble: PointsTrouble) {
    super(trouble);
    this.name = "PointsError";
    this.trouble = trouble;
  }
}

export type WalletDoor =
  /**
   * This phone and this Telegram account never had a wallet, or its owner logged out here. Said only when both have answered.
   * `isOwed`: just logged out, and something with no key in it is still there. The next start takes it away.
   */
  | { kind: "empty"; isOwed?: true }
  /** A login from before left a key in this phone, and only Telegram can give it back. Never offer a new wallet first. */
  | { kind: "leftBehind" }
  /** There was a wallet and its key is not here: a new phone, or the passcode was removed. The 12 words bring it back. */
  | { kind: "keyGone" }
  | { kind: "locked" }
  /** No wallet can live here: this Telegram has no safe place for a key, or Ryme is not open on this kind of phone yet. */
  | { kind: "unsupported" }
  /** The phone or Telegram did not answer. Never the same as `empty`. */
  | { kind: "unreadable" };

export interface Coming {
  /** A swap, or a payment that somebody has seen. */
  readonly isMoving: boolean;
  /** A one-time address that nobody has paid yet, and still can. */
  readonly isPayable: boolean;
}

export type Approval = { kind: "face" } | { kind: "password"; password: string };

export type WalletProblem =
  /** Nobody answered, and nobody knows who should have. */
  | { kind: "offline" }
  /** The phone itself says that it has no network. */
  | { kind: "noNetwork" }
  /** This one did not answer, "NEAR Intents" or "TON". */
  | { kind: "silent"; service: string }
  | { kind: "faceRefused" }
  | { kind: "wrongPassword" }
  /** Too many wrong passwords. No try counts before this time. */
  | { kind: "waitBeforeTrying"; until: Date }
  | { kind: "weakPassword" }
  /** A Mac never shows the 12 words. */
  | { kind: "wordsStayHidden" }
  | { kind: "unknownWord"; word: string }
  | { kind: "wordsDoNotMatch" }
  /** Good words, of another wallet than the one on this phone. That one stays as it is. */
  | { kind: "otherWallet" }
  /** A new wallet would close the way back to the one this Telegram account had. */
  | { kind: "oldWallet" }
  /** Null when nobody said how much is enough. */
  | { kind: "belowMinimum"; minimum: Amount | null }
  | { kind: "notEnough"; have: Amount }
  /** A GRAM transfer needs a little GRAM left over for its fee. */
  | { kind: "needsFee"; keep: Amount }
  | { kind: "quoteExpired" }
  | { kind: "noPrice" }
  /** NEAR Intents has closed the way over this network. Its name, or null when all of it is closed. `coin`: the one that can't be swapped for it, and for a send none. */
  | { kind: "paused"; network: string | null; coin?: string }
  /** At approval the price was worse than the minimum on screen. */
  | { kind: "priceMoved" }
  /** Fees and price would take more of it than the app allows. `share` 0.031 is 3.1%. */
  | { kind: "tooCostly"; share: number }
  | { kind: "badAddress" }
  | { kind: "ownAddress" }
  | { kind: "coinAddress" }
  | { kind: "cannotSendThere" }
  /** The coin's last move has no answer yet. Until then a second one could be the same money twice. */
  | { kind: "stillChecking"; until: Date }
  /** The coin's last move got no answer and may have gone after all. Said once, before a second one. */
  | { kind: "lastMayHaveGone" }
  /** A service said something that did not pass the app's checks. */
  | { kind: "notTrusted" }
  | { kind: "wrongClock" }
  | { kind: "keyTrouble" }
  /** The move could not be written down on this phone, so it was not sent. */
  | { kind: "notSaved" }
  /** This very move went out before. The one problem that does not mean the money stayed. */
  | { kind: "alreadySent" };

export class WalletError extends Error {
  readonly problem: WalletProblem;
  constructor(problem: WalletProblem) {
    super(problem.kind);
    this.name = "WalletError";
    this.problem = problem;
  }
}

export type CoinId = string;

export interface Network {
  readonly id: string;
  readonly name: string;
  /** What an exchange's withdraw screen calls it, where that differs. */
  readonly exchangeName?: string;
  readonly canSend: boolean;
  /** The network carries a comment with a payment (TON). Exchanges often need one. */
  readonly takesComment: boolean;
}

export interface Coin {
  readonly id: CoinId;
  readonly symbol: string;
  readonly name: string;
  /** Its old name, "TON" for GRAM. */
  readonly formerly?: string;
  /** What else somebody may type to find it. */
  readonly alsoCalled?: readonly string[];
  readonly decimals: number;
  readonly networks: Network[];
  readonly hasChart: boolean;
  /** Made to stay at a dollar, so its ups and downs are hundredths of a cent. */
  readonly isDollar: boolean;
  readonly balance: Amount;
  /** The most that can leave at once. Less than the balance for GRAM, which keeps some for its fee. */
  readonly spendable: Amount;
  readonly price: number | null;
  /** 0.021 is up 2.1% since this time yesterday. */
  readonly dayChange: number | null;
  /** False for something held that the app can only swap away. */
  readonly isOffered: boolean;
  /** The network it lives on, outside NEAR Intents: every swap into it or out of it crosses that one. */
  readonly crosses?: string;
}

/** A way that NEAR Intents has closed right now. */
export interface Outage {
  /** `all`: swaps too. `networks`: every way in and out, and swaps inside go on. */
  readonly of: "all" | "networks" | { readonly id: string; readonly name: string };
  readonly way: "in" | "out" | "both";
  readonly since: number | null;
}

export interface WalletSnapshot {
  /** Every coin the app knows, held or not. */
  readonly coins: Coin[];
  readonly readAt: Date;
  /** NEAR at the wallet's own address that is not in the balance yet. */
  readonly waitingNear: Amount;
  /** Coins with a move that is not over. */
  readonly moving: ReadonlySet<CoinId>;
  /** Held, and listed by nobody, so there is no name, amount or price to show. Say that they are there. Anybody can drop one in. */
  readonly unlisted?: readonly string[];
}

export const chartRanges = ["1H", "1D", "1W", "1M", "1Y"] as const;
export type ChartRange = (typeof chartRanges)[number];

export interface PricePoint {
  readonly date: Date;
  readonly price: number;
}

export type ActivityKind =
  | { kind: "swap"; paid: Amount; from: CoinId; got: Amount; to: CoinId }
  | { kind: "sent"; amount: Amount; coin: CoinId; to: string; network: Network }
  /** Null while it is on its way and nobody has said how much. */
  | { kind: "received"; amount: Amount | null; coin: CoinId };

export type ActivityStatus =
  /** Signed, and nobody has said yet whether it went. */
  | { kind: "checking" }
  /**
   * It left, or it is coming in. Something coming in is first `found`, when the swap service has seen the payment, and then
   * `confirmed`, when it is at work on it. Nobody reports more than that.
   */
  | { kind: "moving"; reached: "left" | "found" | "confirmed" }
  | { kind: "done" }
  /** Back in the balance. */
  | { kind: "refunded" }
  /** It left and has not arrived in full, nor come back. `hasFailed` only where the swap service itself says that it failed. It is asked all the same: that can still change. */
  | { kind: "held"; hasFailed?: true }
  /** Proven: it never went and no longer can. */
  | { kind: "neverLeft" }
  /** Too little came to a one-time address. The rest can still follow. */
  | { kind: "short"; missing: Amount; until: Date };

export interface Activity {
  readonly id: string;
  readonly what: ActivityKind;
  readonly date: Date;
  readonly status: ActivityStatus;
  /** What reached the other side of a send. */
  readonly arrived: Amount | null;
  /** What came back or never left, when that is known. */
  readonly back: Amount | null;
  /** The card in a chat it was approved on. */
  readonly card?: string;
  /** Another device of this wallet says so. It is shown, and it never vouches for an address: whoever has the book's key can write one. */
  readonly elsewhere?: true;
}

/** The transactions an activity left behind, and what it was worth when it was approved. */
export interface Trail {
  /** The payment that came in, what happened on NEAR, and the payment out on another network. */
  readonly marks: readonly { readonly step: "came" | "settled" | "paidOut"; readonly network: Network; readonly hash: string }[];
  /** What the swap service's support asks for. */
  readonly references: readonly string[];
  readonly network: Network | null;
  /** In dollars. `cost` is what fees and price took together. */
  readonly worth: number | null;
  readonly cost: number | null;
}

export interface SwapRequest {
  readonly from: CoinId;
  readonly to: CoinId;
  readonly pay: Amount;
  /** 0.005 is 0.5%. */
  readonly slippage: 0.005 | 0.01 | 0.02;
}

export interface SwapQuote {
  readonly id: string;
  readonly request: SwapRequest;
  readonly get: Amount;
  readonly minimum: Amount;
  /** In dollars, already taken out of `get`. */
  readonly fee: number | null;
  /** Ryme's own part of `fee`, in dollars, and the same as a part of what is paid: 0.0025 is 0.25%. By what this very quote takes. Null when nobody can say. */
  readonly share?: number | null;
  readonly shareRate?: number | null;
  readonly expiresAt: Date;
  /** The card in a chat this is approved on, and the older ones it took the place of. All of them together pay once, and the move remembers them. */
  readonly card?: string;
  readonly instead?: readonly string[];
}

export interface SendRequest {
  readonly coin: CoinId;
  readonly network: Network;
  readonly address: string;
  readonly amount: Amount;
  /** Only on a network that takes one. */
  readonly comment?: string;
}

export interface SendQuote {
  readonly id: string;
  /** The amount, address and comment that will be signed, letter by letter. */
  readonly request: SendRequest;
  /** In the coin itself, already taken out of `arrives`, except for GRAM, where it comes on top. */
  readonly fee: Amount;
  readonly arrives: Amount;
  readonly minimum: Amount;
  /** How many payments it goes out as. One of several can fail alone. */
  readonly payments: number;
  readonly expiresAt: Date;
  /** As with a swap. */
  readonly card?: string;
  readonly instead?: readonly string[];
}

export interface Deposit {
  readonly coin: CoinId;
  readonly network: Network;
  readonly address: string;
  /** Half of the address on networks that use one. Money sent without it is lost. */
  readonly memo: string | null;
  /** The least to send, or what is still missing. */
  readonly minimum: Amount | null;
  /** What came so far, when that was too little. */
  readonly came: Amount | null;
  readonly life:
    | { kind: "once"; until: Date }
    /** The wallet's own address (NEAR, TON). `waiting` has arrived and is not in the balance yet: NEAR only. */
    | { kind: "permanent"; waiting: Amount };
}
