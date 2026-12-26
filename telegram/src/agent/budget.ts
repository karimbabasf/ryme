import { count, front, words } from "./pattern";

/** How much of the model's attention a text takes. Close enough without the model's own dictionary: it errs on the high side for numbers, for blanks and for other alphabets. */
export function tokens(text: string): number {
  const said = words(text);
  // One blank goes with each word. A pasted page can be mostly the others.
  let sum = Math.max(0, (text.match(/\p{White_Space}/gu)?.length ?? 0) - said.length) / 2.5;
  for (const word of said) {
    const digits = word.match(/\p{N}/gu)?.length ?? 0, others = word.match(/[^\x00-\x7f]/gu)?.length ?? 0, marks = word.match(/[\p{P}\p{S}]/gu)?.length ?? 0;
    sum += Math.max(1, Math.max(0, count(word) - digits - marks - others) / 4.5 + digits / 2.5 + marks * 0.7 + others * 1.1);
  }
  return Math.ceil(sum);
}

/** As many whole lines as fit, and a word about the rest. */
export function cutTo(text: string, most: number): string {
  if (tokens(text) <= most) return text;
  const kept: string[] = [];
  let spent = 6;
  for (const line of text.split("\n")) {
    const cost = tokens(line) + 1;
    if (spent + cost > most) break;
    spent += cost;
    kept.push(line);
  }
  return kept.length === 0 ? `${front(text, most * 2)}...` : `${kept.join("\n")}\n(cut here)`;
}
