import { back, hasNumber, isBlank, letters, re, swap } from "./pattern";

/** Nobody writes a word this long. Looking through thousands of letters for an address would hold up the screen, so only its start is shown. */
const longest = 200;
const isAscii = (sign: string): boolean => /^[\x00-\x7f]+$/.test(sign);
const isDash = (sign: string): boolean => sign === "\u2014" || sign === "\u2013";

/**
 * Goes over the model's words before anybody reads them. A model can be talked into things by a page it has read, so what could cost somebody money is taken out here and not asked of it
 * nicely: whole addresses and links that its person never typed. It also keeps the app's own habit of writing without long dashes.
 */
export class AnswerFilter {
  /** Everything strangers wrote that the model has read for this answer. */
  outside = "";
  /** What the person typed themselves, which may be said back to them in full. */
  private readonly typed: string;
  /** The model's short names for addresses. Nobody else knows what "A1" is. */
  private readonly names: ReadonlyMap<string, string>;
  private held = "";
  /** Letters since the last blank. Writing without blanks, such as Chinese, starts over with each of its letters. */
  private run = 0;

  constructor(typed: readonly string[], names: ReadonlyMap<string, string> = new Map()) {
    [this.typed, this.names] = [typed.join(" ").toLowerCase(), names];
  }

  /** The part of it that is safe to show by now. The last word waits until it is whole. */
  take(piece: string): string {
    for (const letter of letters(piece)) {
      this.run = isAscii(letter) && !isBlank(letter) ? this.run + 1 : 0;
      if (this.run < longest) this.held += letter;
      else if (this.run === longest) this.held += "... ";
    }
    const { held } = this, last = letters(held.slice(-16)).at(-1) ?? "";
    // Writing without spaces can't wait for one.
    if (last !== "" && !isAscii(last) && !isDash(last) && !isBlank(last)) return this.flush(held.length);
    let cut = held.length;
    while (cut > 0 && !isBlank(held[cut - 1]!)) cut -= 1;
    if (cut === 0) return "";
    // A space stays behind with the word after it, in case that is a dash, and so does a dash with what it leads to.
    while (cut > 0 && (isBlank(held[cut - 1]!) || isDash(held[cut - 1]!))) cut -= 1;
    return this.flush(cut);
  }

  finish(): string {
    return this.flush(this.held.length);
  }

  private flush(end: number): string {
    const part = this.held.slice(0, end);
    this.held = this.held.slice(end);
    return part === "" ? "" : this.clean(part);
  }

  private clean(text: string): string {
    const { typed, names, outside } = this;
    let shown = swap(text, shortName, (name) => names.get(name) ?? name).replace(/\]\([^)\s]*\)?/g, "").replace(/[[\]]/g, "");
    shown = swap(shown, link, (found) => (typed.includes(found.toLowerCase()) ? found : ""));
    shown = swap(shown, site, (found) => (outside.includes(found.toLowerCase()) && !typed.includes(found.toLowerCase()) ? "a website" : found));
    // A long word of letters only is a word, however odd.
    shown = swap(shown, address, (id) => (!hasNumber(id) || typed.includes(id.toLowerCase()) ? id : `${id.slice(0, 6)}...${back(id, 4)}`));
    return shown.replace(/(\d)\s*[\u2013\u2014]\s*(?=\d)/g, "$1-").replace(/(?<!\s)\s*[\u2013\u2014][\s\u2013\u2014]*/g, ", ");
  }
}

const shortName = re`\bA\d\b`, link = re`(?i)(?:https?:\/\/|www\.)[^\s)]+`, site = re`(?i)\b[a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.[a-z]{2,12}\b(?:\/\S*)?`;
const address = re`(?:0x[0-9a-fA-F]{40,}|(?:bc1|ltc1|addr1|bitcoincash:)[a-z0-9]{20,}|\b[A-Za-z0-9_\-]{32,}\b)`;
