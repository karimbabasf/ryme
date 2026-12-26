/**
 * Patterns as Swift reads them, so each one here can be held next to its twin letter by letter. JavaScript's own `\b`, `\w` and `\d` know only ASCII: "moitié" would
 * end at its é, "don't" would be two words, and a wide "２５" would be no number at all and nobody would ask about it.
 */

/** Signs of other writing that stand for a number: 一, 万, 參. Swift counts them, and Unicode's own class of numbers doesn't. */
const signs = "㐅㒃㠪㭍一七万三两九二五亖京亿什仟仨伍佰俩倆億兆兩八六十千卄卅卌叁参參叄四壱壹幺廾廿弌弍弎弐拐拾捌柒洞漆玖百皕秭肆萬貮貳贰鈎钩阡陆陌陸零";
const digit = `\\p{N}${signs}`, word = `\\p{Alphabetic}\\p{M}${digit}\\p{Pc}`, blank = "\\p{White_Space}";

/** Words are told apart as in Unicode's rules for text (UAX 29): a mark inside a word or a number doesn't end it, and writing without spaces is one word for each sign. */
const letter = "(?:(?![\\p{Ideographic}\\p{sc=Hangul}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}\\p{sc=Lao}\\p{sc=Khmer}\\p{sc=Myanmar}])\\p{Alphabetic})";
const joining = `(?:${letter}|[\\p{Nd}\\p{M}\\p{Pc}])`, inWord = "['.:\\u00B7\\u2018\\u2019\\u2024\\u2027\\uFF07\\uFF0E\\uFF1A]", inNumber = "['.,;\\u2018\\u2019\\u2024\\uFF07\\uFF0C\\uFF0E\\uFF1B]";
const edge = `(?!(?<=${joining})(?=${joining})|(?<=${letter})(?=${inWord}${letter})|(?<=${letter}${inWord})(?=${letter})|(?<=\\p{Nd})(?=${inNumber}\\p{Nd})|(?<=\\p{Nd}${inNumber})(?=\\p{Nd}))`;

const classes: Record<string, string> = { d: digit, w: word, s: blank };

function translated(source: string): string {
  let out = "", isInClass = false;
  for (let at = 0; at < source.length; at += 1) {
    const sign = source[at]!;
    if (sign !== "\\") {
      if (sign === "[") isInClass = true;
      else if (sign === "]") isInClass = false;
      out += sign;
      continue;
    }
    const next = source[(at += 1)]!, known = classes[next.toLowerCase()];
    if (next === "b" && !isInClass) out += edge;
    else if (known === undefined) out += `\\${next}`;
    else if (next !== next.toLowerCase() && !isInClass) out += `[^${known}]`;
    // A class inside a class is no such thing here. What is in none of several classes can't be written in one.
    else if (next === "S") out += "\\P{White_Space}";
    else if (next !== next.toLowerCase()) throw new SyntaxError(`\\${next} inside of [] in ${source}`);
    else out += isInClass ? known : `[${known}]`;
  }
  return out;
}

/** With `(?i)` in front, capitals don't matter. Always for the whole text: use it through the functions below, which keep no place in it between two calls. */
export function re({ raw }: TemplateStringsArray, ...parts: readonly string[]): RegExp {
  const source = String.raw({ raw }, ...parts), isLoose = source.startsWith("(?i)");
  return new RegExp(translated(isLoose ? source.slice(4) : source), isLoose ? "giu" : "gu");
}

export const has = (text: string, pattern: RegExp): boolean => text.search(pattern) >= 0;
export const first = (text: string, pattern: RegExp): RegExpExecArray | undefined => text.matchAll(pattern).next().value;
export const all = (text: string, pattern: RegExp): RegExpExecArray[] => [...text.matchAll(pattern)];
/** Takes out what fits, or puts something else in its place. */
export const swap = (text: string, pattern: RegExp, by: string | ((...found: string[]) => string)): string => text.replace(pattern, typeof by === "string" ? () => by : by);

// Text as people count it. Swift's characters are whole ones, and half of an emoji is something no service takes.

const whole = new Intl.Segmenter("en", { granularity: "grapheme" });
const isPlain = (text: string): boolean => /^[\t\n\x20-\x7e]*$/.test(text);
export const letters = (text: string): string[] => (isPlain(text) ? text.split("") : Array.from(whole.segment(text), (one) => one.segment));
export const count = (text: string): number => (isPlain(text) ? text.length : letters(text).length);
export const front = (text: string, most: number): string => {
  // No character is longer than this in writing that means something, and looking at a page to keep one line of it takes too long.
  const near = text.slice(0, most * 16);
  return isPlain(near) ? near.slice(0, most) : letters(near).slice(0, most).join("");
};
export const back = (text: string, most: number): string => (most === 0 ? "" : isPlain(text) ? text.slice(-most) : letters(text).slice(-most).join(""));

export const words = (text: string): string[] => text.split(/\p{White_Space}+/u).filter(Boolean);
/** Every place the name stands in, one after the other. */
export function places(text: string, name: string): [start: number, end: number][] {
  const found: [number, number][] = [];
  if (name === "") return found;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + name.length)) found.push([at, at + name.length]);
  return found;
}

/** The letter that ends right before this place, and the one that begins there, whole also outside the first plane. */
export const before = (text: string, at: number): string => (at <= 0 ? "" : (Array.from(text.slice(Math.max(0, at - 2), at)).at(-1) ?? ""));
export const after = (text: string, at: number): string => (at >= text.length ? "" : String.fromCodePoint(text.codePointAt(at)!));

const letterOnly = /^[\p{Alphabetic}]/u, numberOnly = new RegExp(`^[${digit}]`, "u"), blankOnly = /^\p{White_Space}/u;
export const isLetter = (sign: string): boolean => letterOnly.test(sign);
export const isNumber = (sign: string): boolean => numberOnly.test(sign);
export const isBlank = (sign: string): boolean => blankOnly.test(sign);
export const hasNumber = (text: string): boolean => new RegExp(`[${digit}]`, "u").test(text);

/** Without these signs at either end. A loop, because a pattern that looks for the end of a long row of blanks starts over at each of them. */
export function trimmed(text: string, isLoose: (sign: string) => boolean): string {
  const signs = Array.from(text);
  let start = 0, end = signs.length;
  while (start < end && isLoose(signs[start]!)) start += 1;
  while (end > start && isLoose(signs[end - 1]!)) end -= 1;
  return signs.slice(start, end).join("");
}
const markOrBlank = /^[\p{P}\p{White_Space}]/u;
export const bare = (text: string): string => trimmed(text, (sign) => markOrBlank.test(sign));
