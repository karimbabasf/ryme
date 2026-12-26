import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64 } from "@scure/base";
import type { SavedChat, SavedTurn } from "./contract";
import { count, front, words } from "./pattern";
import { noteNames, type Notes } from "./store";

export interface Memory {
  readonly chats: readonly SavedChat[];
  readonly facts: readonly string[];
}
export const mostFacts = 10;
const mostChats = 60, mostTurns = 80;
/** Only the newest answers look at what was looked up for them, and Telegram gives an app 5 MB in all. */
const withNotes = 6, mostBytes = 1_200_000;

/** The key the chats are sealed with, from the secret of the points key. The iPhone needs none: there the system seals the file. */
export const chatKeyFrom = (pointsSecret: Uint8Array): Uint8Array => hkdf(sha256, pointsSecret, undefined, new TextEncoder().encode("ryme chats 1"), 32);

/** What the wallet gives: AES-GCM that nobody can read back, or the 32 bytes of `chatKeyFrom`. Null while there is no wallet. */
export type ChatKey = () => Promise<CryptoKey | Uint8Array | null>;

/**
 * The key, and which wallet it is: the same block sealed always the same way, which says nothing about the key. Nothing real is ever sealed under that nonce, and the chance that a random one meets it is 2^-96.
 */
export async function sealing(chatKey: ChatKey): Promise<{ key: CryptoKey; print: string } | null> {
  const given = await chatKey().catch(() => null);
  const key = given instanceof Uint8Array ? (given.length === 32 ? await crypto.subtle.importKey("raw", given.slice(), "AES-GCM", false, ["encrypt", "decrypt"]) : null) : given;
  if (!key) return null;
  const print = await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12), additionalData: new TextEncoder().encode("ryme chats print") }, key, new Uint8Array(16));
  return { key, print: base64.encode(new Uint8Array(print)) };
}

const label = new TextEncoder().encode("ryme chats 1");
export const dateOf = (chat: SavedChat): number => chat.turns.at(-1)?.date ?? 0;

/** Its first question, until it gets a name. */
export function titleFor(text: string): string {
  const line = text.split("\n").find((one) => one !== "") ?? text;
  if (count(line) <= 36) return line;
  const whole = words(front(line, 36)).slice(0, -1).join(" ");
  // A link or a hash is one long word, and nothing of it would be left.
  return `${whole.length < 10 ? front(line.replaceAll("https://", ""), 28) : whole}...`;
}

/** An amount is written as text, so no reader can round it. */
export const written = (value: unknown): string => JSON.stringify(value, (_, one: unknown) => (typeof one === "bigint" ? String(one) : one));
const read = (text: string): unknown =>
  JSON.parse(text, (key, value: unknown) => {
    if (key !== "units") return value;
    if (typeof value !== "string" || !/^-?\d{1,99}$/.test(value)) throw new Error("Not a number of units");
    return BigInt(value);
  });

/** The agent's chats and what it remembers, sealed, in one note on this phone. A log out deletes it, and the key to it. */
export class ChatStore {
  private readonly notes: Notes;
  private readonly key: ChatKey;
  /** Goes up with every erase, so a save that was on its way can't bring anything back. */
  private life = 0;
  /** One after the other, so an older state never lands on a newer one. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Of the wallet these chats belong to. Another copy of the app may have logged out since, and let the next one in. */
  private own: string | null = null;
  /** The phone didn't say what it keeps, or the key wasn't there yet. */
  private isUnread = false;

  constructor(notes: Notes, key: ChatKey) {
    [this.notes, this.key] = [notes, key];
  }

  async load(): Promise<{ memory: Memory; life: number }> {
    const { life } = this;
    let memory: Memory | null = null;
    try {
      const key = await this.sealKey(), text = await this.notes.get(noteNames.chats);
      this.isUnread = text !== null && key === null;
      if (text !== null && key !== null) memory = await opened(text, key);
    } catch {
      this.isUnread = true;
    }
    return { memory: memory ?? { chats: [], facts: [] }, life };
  }

  save(memory: Memory, life: number): Promise<void> {
    const work = this.queue.then(async () => {
      const key = life === this.life ? await this.sealKey() : null;
      if (!key) return;
      // Chats of this wallet that nobody could read when the app opened are not written over.
      if (this.isUnread) {
        const text = await this.notes.get(noteNames.chats);
        if (text !== null && (await opened(text, key)) !== null) return;
        this.isUnread = false;
      }
      const iv = crypto.getRandomValues(new Uint8Array(12)), sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: label }, key, new TextEncoder().encode(fitted(memory)) as Uint8Array<ArrayBuffer>)), all = new Uint8Array(12 + sealed.length);
      all.set(iv);
      all.set(sealed, 12);
      if (life === this.life) await this.notes.set(noteNames.chats, base64.encode(all));
    }).catch(() => undefined);
    this.queue = work;
    return work;
  }

  /** The new life, which is the only one that may save from here on. */
  async erase(): Promise<number> {
    this.life += 1;
    const { life } = this;
    await this.queue;
    await this.notes.remove(noteNames.chats);
    [this.own, this.isUnread] = [null, false];
    return life;
  }

  private async sealKey(): Promise<CryptoKey | null> {
    const found = await sealing(this.key);
    if (!found || (this.own ??= found.print) !== found.print) return null;
    return found.key;
  }
}

/** Null for another wallet's, and for what is damaged. The next save writes over it. */
async function opened(text: string, key: CryptoKey): Promise<Memory | null> {
  try {
    const bytes = base64.decode(text), open = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: label }, key, bytes.slice(12)), memory = read(new TextDecoder().decode(open)) as Memory;
    return Array.isArray(memory.chats) && Array.isArray(memory.facts) ? memory : null;
  } catch {
    return null;
  }
}

/** What there is room for. A pinned chat stays, however old it is. */
function fitted({ chats, facts }: Memory): string {
  const kept = [...chats].sort((a, b) => (a.isPinned === b.isPinned ? dateOf(b) - dateOf(a) : a.isPinned ? -1 : 1)).slice(0, mostChats).map((chat): SavedChat => {
    // The first question gave it its name, and is about to go.
    const name = chat.turns.length > mostTurns ? (chat.name ?? titleFor(chat.turns.find((turn) => turn.isMine)?.text ?? "")) : chat.name, turns = chat.turns.slice(-mostTurns);
    return { ...chat, name, turns: turns.map((turn, index): SavedTurn => (index < turns.length - withNotes && turn.notes.length > 0 ? { ...turn, notes: [] } : turn)) };
  });
  let text = written({ chats: kept, facts });
  while (new TextEncoder().encode(text).length > mostBytes && kept.length > 1) {
    kept.pop();
    text = written({ chats: kept, facts });
  }
  return text;
}
