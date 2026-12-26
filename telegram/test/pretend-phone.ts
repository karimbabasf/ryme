import type { Messages, Wanted } from "../src/telegram/messages";
import type { FaceLock, Flag, Phone, Secrets, Store } from "../src/telegram/phone";

/** The app stopped here. Nothing it meant to do next happens. */
export class Killed extends Error {}

/** One of Telegram's two stores, with the ways the real ones go wrong. */
export class PretendStore implements Store {
  readonly items = new Map<string, string>();
  /** Every call fails or never answers. */
  isSilent = false;
  /** What an iPhone does while it is locked: a read finds "nothing", a write fails. */
  isLocked = false;
  /** Fails the write with this number, counting from now. */
  failWrite: number | null = null;
  /** The app dies right before the call with this number, or right after it. */
  killBefore: number | null = null;
  killAfter: number | null = null;
  /** Reports a write as failed that did happen. */
  isSlowToSay = false;
  /** Says a write went well and keeps nothing of it. */
  isForgetful = false;
  readonly log: string[] = [];
  private calls = 0;

  private begin(what: string): void {
    this.log.push(what);
    this.calls += 1;
    if (this.killBefore !== null && this.calls > this.killBefore) throw new Killed();
  }

  private end(): void {
    if (this.killAfter !== null && this.calls >= this.killAfter) {
      this.killBefore = this.calls;
      throw new Killed();
    }
  }

  /** Counts calls from here. */
  arm(kill: { before?: number; after?: number } = {}): void {
    this.calls = 0;
    this.killBefore = kill.before ?? null;
    this.killAfter = kill.after ?? null;
  }

  protected async write(what: string, change: () => void): Promise<void> {
    await tick();
    this.begin(what);
    if (this.isSilent) throw new Error("SILENT");
    if (this.isLocked) throw new Error("UNKNOWN_ERROR");
    if (this.failWrite !== null && this.failWrite-- === 0) throw new Error("UNKNOWN_ERROR");
    if (!this.isForgetful) change();
    if (this.isSlowToSay) throw new Error("SILENT");
    this.end();
  }

  async get(key: string): Promise<string | null> {
    await tick();
    this.begin(`get ${key}`);
    if (this.isSilent) throw new Error("SILENT");
    const found = this.isLocked ? null : (this.items.get(key) ?? null);
    this.end();
    return found;
  }

  set(key: string, value: string): Promise<void> {
    return this.write(`set ${key}`, () => this.items.set(key, value));
  }

  remove(key: string): Promise<void> {
    return this.write(`remove ${key}`, () => this.items.delete(key));
  }
}

/** The safe place of one login. What earlier logins left in the phone is beside it. */
export class PretendSecrets extends PretendStore implements Secrets {
  readonly old = new Map<string, string>();
  /** Whether the person says yes when Telegram asks. */
  saysYes = true;

  /** Out and in again: the items stay in the phone, and this login has none of them. */
  logout(): void {
    for (const [key, value] of this.items) this.old.set(key, value);
    this.items.clear();
  }

  async isLeftBehind(key: string): Promise<boolean> {
    return (await this.get(key)) === null && !this.isLocked && this.old.has(key);
  }

  clear(): Promise<void> {
    return this.write("clear", () => this.items.clear());
  }

  async bringBack(key: string): Promise<"back" | "nothing" | "refused"> {
    await tick();
    if (this.isSilent) throw new Error("SILENT");
    if (this.items.size > 0 && !this.isLocked) throw new Error("STORAGE_NOT_EMPTY");
    if (this.isLocked || !this.old.has(key)) return "nothing";
    if (!this.saysYes) return "refused";
    this.old.forEach((value, name) => this.items.set(name, value));
    this.old.clear();
    return "back";
  }
}

/** Telegram's cloud, with room for one word. */
export class PretendFlag implements Flag {
  isRaised = false;
  isSilent = false;

  async isUp(): Promise<boolean> {
    await tick();
    if (this.isSilent) throw new Error("SILENT");
    return this.isRaised;
  }
  async raise(): Promise<void> {
    await tick();
    if (this.isSilent) throw new Error("SILENT");
    this.isRaised = true;
  }
  async lower(): Promise<void> {
    await tick();
    if (this.isSilent) throw new Error("SILENT");
    this.isRaised = false;
  }
}

export class PretendFace implements FaceLock {
  readonly name = "Face ID";
  isThere = true;
  /** Whether the person says yes. */
  saysYes = true;
  token: string | null = null;
  readonly reasons: string[] = [];
  /** Held open until the test lets the prompt end. */
  gate: Gate | null = null;

  isAvailable = async (): Promise<boolean> => this.isThere;
  isKept = async (): Promise<boolean> => this.isThere && this.token !== null;

  async read(reason: string): Promise<string | null> {
    this.reasons.push(reason);
    await this.gate?.wait();
    return this.isThere && this.saysYes ? this.token : null;
  }

  async write(secret: string): Promise<boolean> {
    await tick();
    if (!this.isThere || !this.saysYes) return false;
    this.token = secret || null;
    return true;
  }

  forget = async (): Promise<boolean> => {
    await tick();
    this.token = null;
    return true;
  };
}

export class PretendPhone implements Phone {
  readonly secrets = new PretendSecrets();
  losesSecrets = false;
  showsWords = true;
  readonly notes = new PretendStore();
  readonly flag = new PretendFlag();
  readonly face = new PretendFace();
  /** What the bot was asked to look at. */
  readonly wanted: Wanted[] = [];
  /** What the bot was asked to remind of, or not any more. */
  readonly reminded: (readonly ["backup", isMissing: boolean, isForAll: boolean] | readonly ["points", at: number | null])[] = [];
  readonly messages: Messages = {
    want: (what) => void this.wanted.push(what),
    backUp: (isMissing, isForAll = false) => void this.reminded.push(["backup", isMissing, isForAll]),
    pointsFullAt: (at) => void this.reminded.push(["points", at]),
  };
}

/** Something a test can hold open. */
export class Gate {
  private let: () => void = () => {};
  private came: () => void = () => {};
  private readonly isOpen = new Promise<void>((resolve) => (this.let = resolve));
  readonly arrival = new Promise<void>((resolve) => (this.came = resolve));

  wait(): Promise<void> {
    this.came();
    return this.isOpen;
  }

  open(): void {
    this.let();
  }
}

export const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
