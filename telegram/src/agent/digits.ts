import { isMore, none, num, type Num, plus, read } from "./num";

/**
 * A number as people write one. Null when it can be read in two ways: "1.500" is fifteen hundred in half of Europe, and one and a half elsewhere. Digits of other writing are
 * null too: they were seen, and nobody guesses.
 */
export function digits(text: string): Num | null {
  let plain: string;
  if (/^[1-9]\d{0,2}(?:,\d{3})*,000$|^[1-9]\d{0,2}(?:,\d{3})+\.\d+$|^[1-9]\d{0,2}(?:,\d{3}){2,}$/.test(text)) plain = text.replaceAll(",", "");
  else if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d+$|^[1-9]\d{0,2}(?:\.\d{3}){2,}$/.test(text)) plain = text.replaceAll(".", "").replace(",", ".");
  else if (/^(?:0|[1-9]\d*)?(?:[.,]\d+)?$/.test(text) && !/^[1-9]\d{0,2}[.,]\d{3}$/.test(text)) plain = `0${text.replace(",", ".")}`;
  else return null;
  const value = read(plain);
  return value && isMore(value, none) ? value : null;
}

const names = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand".split(" ");
export const spellings: ReadonlyMap<string, number> = new Map(names.map((name, index) => [name, index < 20 ? index + 1 : ([30, 40, 50, 60, 70, 80, 90, 100, 1000][index - 20] ?? 0)]));

/** "Twenty five" and "two hundred and fifty". Null for "two fifty", which nobody can be sure of. */
export function spelled(words: readonly string[]): Num | null {
  let total = 0, part = 0, room = 1000;
  for (const word of words) {
    const value = spellings.get(word);
    if (value === undefined) continue;
    if (value === 100) {
      if (part >= 100 || (room < 1000 && part === 0)) return null;
      [part, room] = [Math.max(part, 1) * 100, 100];
    } else if (value === 1000) {
      if (total !== 0) return null;
      [total, part, room] = [Math.max(part, 1) * 1000, 0, 1000];
    } else {
      if (value >= room) return null;
      [part, room] = [part + value, value >= 20 ? 10 : 1];
    }
  }
  return total + part > 0 ? plus(num(total), num(part)) : null;
}
