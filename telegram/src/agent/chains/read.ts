import type { Clock } from "../../engine/clock";
import type { ChainStory } from "../contract";
import type { Chain } from "./chain";

/** One owner's holding of one thing going up or down, in its smallest unit. */
export interface Change {
  readonly owner: string;
  /** The token's contract, or "" for the chain's own coin. */
  readonly asset: string;
  readonly units: bigint;
}
export interface Token {
  readonly symbol?: string | null;
  readonly decimals?: number | null;
  readonly isCollectible?: boolean;
}
export type Tokens = ReadonlyMap<string, Token>;

/** What a chain says about one transaction, before anybody has named or priced it. */
export class ChainRead {
  status: ChainStory["status"] = { kind: "done" };
  date: number | null = null;
  /** Who started it, which is who paid for it. */
  sender: string | null = null;
  /** The program or contract that was called. */
  contract: string | null = null;
  method: string | null = null;
  /** In the smallest unit of the chain's own coin, and not part of the changes. */
  fee: bigint | null = null;
  changes: Change[] = [];
  readonly tokens = new Map<string, Token>();
  /** What the source itself calls an address. */
  names: ReadonlyMap<string, string> = new Map();
  /** The whole story, where the moves alone don't tell it: a permission, an order on an exchange. */
  sentence: string | null = null;
  unknowns: string[] = [];
  /** Coins that work like cash: what went in and what came out, and nobody says which part was the payment. */
  isCash = false;

  constructor(known: Partial<Pick<ChainRead, "status" | "date" | "sender" | "contract" | "fee" | "isCash">> = {}) {
    Object.assign(this, known);
  }

  /** Adds a move from one owner to another. Null is a side that has no owner: freshly made, or destroyed. */
  move(asset: string, units: bigint, from: string | null, to: string | null): void {
    if (units === 0n || from === to) return;
    if (from !== null) this.changes.push({ owner: from, asset, units: -units });
    if (to !== null) this.changes.push({ owner: to, asset, units });
  }

  /** One line for each owner and thing, without what cancels itself out. */
  get net(): Change[] {
    const sums = new Map<string, Change>();
    for (const { owner, asset, units } of this.changes) {
      const key = JSON.stringify([owner, asset]);
      sums.set(key, { owner, asset, units: (sums.get(key)?.units ?? 0n) + units });
    }
    return [...sums.values()].filter((one) => one.units !== 0n);
  }
}

export interface Holding {
  readonly asset: string;
  readonly units: bigint;
  readonly token?: Token;
  /** In dollars, when the source says. */
  readonly worth?: number;
}
export interface ChainPlace {
  readonly holdings: readonly Holding[];
  readonly name?: string | null;
  /** Null when the source doesn't say. */
  readonly isContract: boolean | null;
  readonly isNew: boolean;
  readonly warnings?: readonly string[];
}

/** `notFound`: the chain was asked and has never heard of it. `noAnswer`: nobody could be asked, which is not the same. */
export class ChainTrouble extends Error {
  readonly kind: "notFound" | "noAnswer";
  constructor(kind: ChainTrouble["kind"]) {
    super(kind);
    this.name = "ChainTrouble";
    this.kind = kind;
  }
}
export const noAnswer = (): never => {
  throw new ChainTrouble("noAnswer");
};
export const notFound = (): never => {
  throw new ChainTrouble("notFound");
};

/** What an address is publicly known as. */
export interface Tag {
  readonly name: string | null;
  readonly isBad: boolean;
}

/** One family of chains. Every service answers in its own way, and this is where that ends. */
export interface ChainReader {
  /** Throws `notFound` when the chain has answered and doesn't know it. */
  transaction(hash: string, chain: Chain): Promise<ChainRead>;
  place(address: string, chain: Chain): Promise<ChainPlace>;
  /** The newest transactions, by hash. Empty where nobody keeps a list without a key. */
  latest(address: string, chain: Chain, count: number): Promise<string[]>;
  tokens?(contracts: readonly string[], chain: Chain): Promise<Tokens>;
  tags?(addresses: readonly string[], chain: Chain): Promise<ReadonlyMap<string, Tag>>;
}

/**
 * Asks one service, and the next one too when it says no or is slow. The first answer wins. "Not found" is believed only once nobody is left to ask: a node that keeps the newest blocks
 * only says it about everything older.
 */
export function firstOf<T>(asks: readonly (() => Promise<T>)[], clock: Clock, slow = 1500): Promise<T> {
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, isMissing = false, isOver = false;
    const start = (): void => {
      if (isOver || next >= asks.length) return;
      const ask = asks[next]!;
      next += 1;
      running += 1;
      ask().then(
        (value) => {
          isOver = true;
          resolve(value);
        },
        (error: unknown) => {
          running -= 1;
          if (error instanceof ChainTrouble && error.kind === "notFound") isMissing = true;
          start();
          if (running === 0) reject(new ChainTrouble(isMissing ? "notFound" : "noAnswer"));
        },
      );
      if (next < asks.length) void clock.pause(slow).then(() => running < 2 && start());
    };
    start();
  });
}

export const unique = <T>(all: readonly T[], most = Infinity): T[] => [...new Set(all)].slice(0, most);
/** The words of an error that nobody has to hear about. */
export const orNull = <T>(asked: Promise<T>): Promise<T | null> => asked.catch(() => null);
