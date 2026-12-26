import type { Store } from "../telegram/phone";
import { isOpenState, isPaid, type Move } from "./activity";
import type { Clock } from "./clock";
import { digits } from "./json";
import type { Locks } from "./locks";
import { no } from "./spend";

/** The move could not be written down on this phone, so nothing may be sent. */
export class NotSaved extends Error {
  constructor() {
    super("Not saved");
    this.name = "NotSaved";
  }
}

interface Book {
  readonly v: 1;
  /** When an older book could not be read any more. Whatever was on its way then is not in here. */
  readonly lostAt?: number;
  /** Newest first. */
  readonly moves: Move[];
  /** How far each wallet has read its book of moves on the server. Lost together with the moves, so that the whole book comes back with them. */
  readonly cursors?: Record<string, number>;
}

const quietly = (listen: () => void): void => {
  try {
    listen();
  } catch {
    // Whoever listens has no say in whether money moves.
  }
};

const name = "ryme.moves";
/** The newest 300, and every one that is not over, however old. */
const trim = (moves: Move[]): Move[] => moves.filter((one, index) => index < 300 || one.legs.some((leg) => isOpenState(leg.state)));

/** Base units cross as text, so no reader can round them. */
const write = (book: Book): string => JSON.stringify(book, (key, value: unknown) => (key === "units" ? String(value) : value));

function read(text: string): Book | null {
  try {
    const book = JSON.parse(text, (key, value: unknown) => {
      if (key !== "units") return value;
      const units = typeof value === "string" ? digits(value) : null;
      if (units === null) throw new Error("Not a number of units");
      return units;
    }) as Book;
    const isWhole = book.v === 1 && Array.isArray(book.moves) && book.moves.every((move) => typeof move.id === "string" && Array.isArray(move.legs) && move.legs.length > 0);
    return isWhole ? book : null;
  } catch {
    return null;
  }
}

/** Every move on this phone, and those the wallet's other devices wrote into its book of moves (`book.ts`). Nothing in it is secret. */
export class MoveStore {
  private readonly notes: Store;
  private readonly locks: Locks;
  private readonly clock: Clock;
  private readonly onNew: (move: Move) => void;
  /** There was something to read since the app was opened. */
  private isKnown = false;
  /** Hears of every move that was written down (`isNew`) or changed here, so that the book of moves hears of it too. */
  onWrite: (isNew: boolean) => void = () => undefined;

  /** `onNew` hears of every move that is safely written down. Whatever it does with that, the move goes on. */
  constructor(notes: Store, locks: Locks, clock: Clock, onNew: (move: Move) => void = () => undefined) {
    this.notes = notes;
    this.onNew = onNew;
    this.locks = locks;
    this.clock = clock;
  }

  /** Newest first. Read from the phone each time, because another copy of the app may have written since. */
  async all(account: string): Promise<Move[]> {
    return (await this.book()).moves.filter((move) => move.account === account);
  }

  async lostAt(): Promise<number | null> {
    return (await this.book()).lostAt ?? null;
  }

  /**
   * Writes a new move down and reads it back. Throws when that did not work, and then nothing may be sent or shown. And when its wish is paid
   * already: two cards of one wish can both be waiting for their price, so this is asked in the same turn that writes it down, and whoever comes
   * second is not sent. `isStillFine` sees what is on record right now, in the same turn, and throws to stop it.
   */
  async add(move: Move, isStillFine: (moves: Move[]) => void = () => undefined): Promise<void> {
    await this.locks.run(name, async () => {
      const book = await this.book(), mine = book.moves.filter((one) => one.account === move.account), { card, instead = [] } = move;
      if (card !== undefined && isPaid({ card, instead }, mine)) throw no("alreadySent");
      isStillFine(mine);
      const text = write({ ...book, moves: trim([move, ...book.moves]) });
      let isKept = false;
      try {
        await this.notes.set(name, text);
        isKept = (await this.notes.get(name)) === text;
      } catch {
        // It may have been written all the same, and a move that never left must not stay on record as one that may have.
      }
      if (!isKept) {
        await this.forget(move.id).catch(() => undefined);
        throw new NotSaved();
      }
      quietly(() => this.onNew(move));
      quietly(() => this.onWrite(true));
    });
  }

  /** Changes one move as it is now, so an answer that was slow to come cannot undo what was learned since it was asked. */
  change(id: string, change: (move: Move) => void): Promise<Move | null> {
    return this.locks.run(name, async () => {
      const book = await this.book(), move = book.moves.find((one) => one.id === id);
      if (!move) return null;
      const before = write(book);
      change(move);
      if (write(book) !== before) {
        // A move of another device is that device's to write into the book. What is learned of it here stays here.
        if (!move.elsewhere) move.rev = (move.rev ?? 0) + 1;
        await this.notes.set(name, write(book));
        quietly(() => this.onWrite(false));
      }
      return move;
    });
  }

  /** For the book of moves: `work` changes the moves and the cursors in place, in one turn with every other write here. Written when that changed something. */
  sync<T>(work: (book: { moves: Move[]; cursors: Record<string, number> }) => T): Promise<T> {
    return this.locks.run(name, async () => {
      // Written down before `work` runs: it changes the moves themselves, which the draft shares with what was read.
      const book = await this.book(), before = write(book), draft = { ...book, moves: [...book.moves], cursors: { ...book.cursors } }, done = work(draft);
      const after = write({ ...draft, moves: trim(draft.moves) });
      if (after !== before) await this.notes.set(name, after);
      return done;
    });
  }

  /** The wallet is here and its notes are gone. Android drops them all when one write is cut short. */
  async noteLoss(): Promise<void> {
    await this.locks.run(name, async () => {
      if ((await this.notes.get(name)) === null) await this.notes.set(name, write({ v: 1, lostAt: this.clock.now(), moves: [] }));
    });
  }

  /** The same, when the time on record can't be right. Answers with the new one. */
  lostNow(): Promise<number> {
    return this.locks.run(name, async () => {
      const lostAt = this.clock.now();
      await this.notes.set(name, write({ ...(await this.book()), lostAt }));
      return lostAt;
    });
  }

  private async forget(id: string): Promise<void> {
    const book = await this.book();
    if (book.moves.some((move) => move.id === id)) await this.notes.set(name, write({ ...book, moves: book.moves.filter((move) => move.id !== id) }));
  }

  private async book(): Promise<Book> {
    const text = await this.notes.get(name);
    // A read that failed can look like this, and then an empty book would say that nothing is on its way.
    if (text === null && this.isKnown) throw new Error("The book was here and is not");
    if (text === null) return { v: 1, moves: [] };
    this.isKnown = true;
    const book = read(text);
    if (book) return book;
    // Set aside, never written over: it may name addresses that still take money.
    if ((await this.notes.get(`${name}.damaged`)) === null) await this.notes.set(`${name}.damaged`, text);
    const fresh: Book = { v: 1, lostAt: this.clock.now(), moves: [] };
    await this.notes.set(name, write(fresh));
    return fresh;
  }
}
