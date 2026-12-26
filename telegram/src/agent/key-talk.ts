import { sha256 } from "@noble/hashes/sha2.js";
import { hex } from "@scure/base";
import type { SavedTurn, Secret } from "./contract";
import { holdsSecret } from "./own-words";
import { has, re } from "./pattern";

/**
 * A private key looks just like the hash of a transaction, so only their own words tell them apart: in the message itself, in the one before or in the one after. What they called a key is
 * never sent to the model, and never to the public services that look up a hash. Beside such words every doubt is a key, until they say that it is a transaction.
 */

/** Which one it is, without keeping it: there is no way back from this to the key. */
export type KeyPrint = string;
const printOf = (spelled: string): KeyPrint => hex.encode(sha256(new TextEncoder().encode(spelled)));

/** Stands in a chat where a key was, for the model to read and for the words before the next message. */
export const keyMark = "(a private key, taken out)";
export const phraseMark = "(a seed phrase, taken out)";

/** What must not stay anywhere, told by its looks. It holds no secret itself. Null is a seed phrase. */
export const secretOf = (key: KeyPrint | null): Secret => ({ mark: key === null ? phraseMark : keyMark, isIn: (text) => (key === null ? holdsSecret(text) : findKey(text) === key) });

/** The key in this message, or the one in the message before when they only now say what it was. `known` is what was called one earlier. */
export function keyIn(message: string, turns: readonly SavedTurn[], known: ReadonlySet<KeyPrint>): KeyPrint | null {
  const last = turns.findLastIndex((turn) => turn.isMine), before = last < 0 ? null : turns[last]!.text, key = findKey(message);
  if (key !== null) {
    if (namesKey(message) || hints(message)) return key;
    return !saysTransaction(message) && (known.has(key) || (before !== null && namesKey(before))) ? key : null;
  }
  const earlier = before === null || !namesKey(message) ? null : findKey(before);
  if (earlier === null || saysTransaction(before!)) return null;
  // What a chain knows is no key, and then they mean another one. Nobody has ever used the address that a key would be.
  const isPublic = turns.slice(last).some((turn) => turn.cards.some(({ card }) => card.kind === "story" || (card.kind === "address" && !card.story.isUnused)));
  return isPublic ? null : earlier;
}

// By its looks

/**
 * Sixty-four hex digits or more, however they were written: with a 0x or without, in capitals, in groups, over several lines. Or the long form of Solana, which looks like a signature there.
 */
export function findKey(message: string): KeyPrint | null {
  if (message.length < 64) return null;
  // Letters of other writing end it, because nobody puts a blank after a Han sign.
  const long = /(?<![0-9A-Za-z_])[1-9A-HJ-NP-Za-km-z]{86,88}(?![0-9A-Za-z_])/.exec(message);
  if (long) return printOf(long[0]);
  // What can't be seen is left out, such as the mark for a line break in a word.
  const plain = message.toLowerCase().replace(/\p{Default_Ignorable_Code_Point}/gu, ""), whole = /[0-9a-f]{64,}/.exec(plain);
  if (whole) return printOf(whole[0]);
  let run = "";
  for (const word of plain.split(/[^0-9a-z]+/).filter(Boolean)) {
    const isStart = word.startsWith("0x"), digits = isStart ? word.slice(2) : word, isHex = /^[0-9a-f]*$/.test(digits);
    // A 0x starts over, so two addresses in a row are no key.
    if (isStart || !isHex) {
      if (run.length >= 64) break;
      run = "";
    }
    if (isHex) run += digits;
  }
  return run.length >= 64 ? printOf(run) : null;
}

/** For a text that stays: the same without what can be a key. */
export const cutKeys = (text: string): string => text.replace(/(?:0x)?[0-9a-f]{64,}|(?<![0-9A-Za-z_])[1-9A-HJ-NP-Za-km-z]{86,88}(?![0-9A-Za-z_])/gi, keyMark);

// By their words

/** Whether they speak of a key that opens a wallet. A public key is what everybody may see. */
export const namesKey = (message: string): boolean => has(message.normalize("NFC"), spoken) || has(message.normalize("NFC"), elsewhere);
const spoken = re`(?i)\b(?:private?|priv|pvt|secret)[\s_\-]*keys?\b|\b(?:my|our|his|her|their)\s+(?:(?!public\b)[\w'\-]+\s+){0,2}?keys?\b`;
/** The word for it in the languages most people here write in. */
const elsewhere = re`(?i)\b(?:claves?|llaves?|chaves?|cl\u{E9}s?|clefs?|cles?|chiav[ei]|\w*schl(?:\u{FC}|ue)ssel\w*|\w*sleutels?|anahtar\w*|klucz\w*|ключ\w*)\b|[\u{94A5}\u{9470}\u{9375}]|개인\s?키|비밀\s?키`;

/** Enough when the key stands right beside it: "key: 0x...", "my wallet's secret is 0x...". "The key point" is no key. */
const hints = (message: string): boolean => has(message.replace(/\bpublic[\s_-]*keys?\b/gi, " "), beside);
const beside = re`(?i)\bkeys?\b(?!\s+(?:points?|things?|parts?|facts?|details?|info|information|takeaways?|reasons?|levels?|ideas?|questions?|differences?|numbers?|figures?|events?|changes?|risks?|steps?|features?)\b)|\b(?:pk|pkey|privkey|seckey|secret|seed|password)\b`;

/** Nobody calls a key a transaction. Right before it, also as the link of an explorer, the word settles it. */
const saysTransaction = (message: string): boolean => has(message, transaction);
const transaction = re`(?i)(?:\btx(?:s|n|ns|id)?|transa\w+|транзакц\w+|\u{4EA4}\u{6613})\W{0,3}(?:(?:hash|id|is|this|here|link|please|pls)\W{0,3}){0,2}(?:(?:0x)?[0-9a-f]{64}|[1-9A-HJ-NP-Za-km-z]{86,88}\b)`;
