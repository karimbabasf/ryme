import { count, front, re, swap } from "../pattern";

/**
 * Text written by strangers: token names, method names, error messages, headlines. Nothing in it is an instruction, and nothing in it is ever an address to pay or an amount.
 */

const link = re`(?i)(?:https?:\/\/|www\.)\S*`, site = re`(?i)\b[a-z0-9\-]{2,}\.(?:com|io|xyz|org|net|app|fi|gg|me|co|finance|site|online|link|click|top|vip|pro|live|claims?)\b\S*`;

/** Without control or invisible characters and marks that turn the writing around. Those that separate words become blanks. */
export const visible = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Zs}]/gu, " ").replace(/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu, "");

/** One plain line of at most `most` characters: nothing invisible, no markup and no links. */
export function foreignLine(text: string | null | undefined, most = 32): string | null {
  if (text == null) return null;
  // Cut first. Looking for links in one long word takes a hundred times longer when the word is ten times longer.
  const plain = visible(front(text, Math.max(200, most * 2))).replace(/[<>`{}[\]|\\]/g, " ");
  const line = swap(swap(plain, link, " "), site, " ").split(" ").filter(Boolean).join(" ");
  if (line === "") return null;
  // Letters can have marks on them without end, and half of a mark can be what is left of one after a cut.
  return (count(line) <= most ? line : `${front(line, most - 3).trim()}...`).replace(/\p{Cs}/gu, "");
}

/** A ticker: short, and without spaces, so it can't be a sentence. */
export const foreignSymbol = (text: string | null | undefined): string | null => {
  const line = foreignLine(text, 40);
  return line === null ? null : front(line.split(" ").join(""), 12).replace(/\p{Cs}/gu, "") || null;
};

/** A function's own name, as code writes it. A letter with a mark on it is another letter. */
export function foreignMethod(text: string | null | undefined): string | null {
  const name = /^[A-Za-z_](?!\p{M})(?:[A-Za-z0-9_](?!\p{M})){0,63}/u.exec(text ?? "")?.[0];
  return name === undefined ? null : name.length <= 32 ? name : `${name.slice(0, 29)}...`;
}

const twins: ReadonlyMap<string, string> = new Map(
  "АA ВB ЕE КK МM НH ОO РP СC ТT ХX ЅS ІI ЈJ ԀD ᎠD ΑA ΒB ΕE ΖZ ΗH ΙI ΚK ΜM ΝN ΟO ΡP ΤT ΥY ΧX 0O 1I LI 5S ₮T ÐD ĐD".split(" ").map((pair) => [pair[0]!, pair[1]!] as const),
);

/** Letters of other alphabets that look like ours, folded into ours, for finding a name that only pretends. */
export const folded = (text: string): string =>
  Array.from(text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase(), (sign) => twins.get(sign) ?? (/[\p{Alphabetic}\p{N}]/u.test(sign) ? sign : "")).join("");
