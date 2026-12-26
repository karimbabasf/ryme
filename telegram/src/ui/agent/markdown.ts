// The table and code fence reading is after AI Elements Swift 0.3 by Muesli-HQ (Apache License 2.0), github.com/Muesli-HQ/ai-elements-swift, as in the
// iPhone app (LiveMarkdown.swift): it reads text that is still being written, so a piece that can't change any more is taken off the front, and no raw
// sign ever shows. Everything in here goes through a line once, so no text can make it slow.

export type Piece =
  | { kind: "words" | "heading" | "code"; text: string }
  | { kind: "item"; mark: string; text: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "space" };

/** Takes everything off the front that the next word can't change. What is left comes back as `rest`. */
export function closed(text: string, isOver = false): { pieces: Piece[]; rest: string } {
  const pieces: Piece[] = [], lines = text === "" ? [] : text.split("\n");
  // The last one may still grow.
  const growing = isOver ? null : (lines.pop() ?? null);
  let from = 0;
  while (from < lines.length) {
    const found = next(lines, from, growing);
    if (!found) break;
    pieces.push(found.piece);
    from += found.count;
  }
  return { pieces, rest: [...lines.slice(from), ...(growing === null ? [] : [growing])].join("\n") };
}

/** What can be shown of a piece that is still being written. Null while nobody can say what it will be. */
export function opened(text: string): Piece | null {
  const lines = text.split("\n"), first = lines[0]!;
  if (!first.trim()) return null;
  const fence = openingFence(first);
  if (fence) {
    lines.shift();
    if (lines.length > 0 && [...lines.at(-1)!.trim()].every((letter) => letter === fence.sign)) lines.pop();
    return lines.length === 0 ? null : { kind: "code", text: lines.join("\n") };
  }
  if (first.includes("|")) {
    const { rows } = tableAt(lines.slice(0, -1), 0);
    if (rows) return { kind: "table", rows };
    if (first.trim().startsWith("|")) return null;
  }
  // "#", "-", "1." and "``" are nothing to look at yet.
  return /^\s*(#{1,6}|[-*+_~>]{1,3}|\d{1,3}[.)]|`{1,3})\s*$/.test(first) ? null : read(first);
}

/** The piece that starts at `from`, and how many lines it takes. Null while the line that is still growing may change it. */
function next(lines: readonly string[], from: number, growing: string | null): { piece: Piece; count: number } | null {
  const first = lines[from]!, isOver = growing === null, left = lines.length - from;
  const fence = openingFence(first);
  if (fence) {
    let end = from + 1;
    while (end < lines.length && !closesFence(lines[end]!, fence)) end += 1;
    if (end === lines.length && !isOver) return null;
    return { piece: { kind: "code", text: lines.slice(from + 1, end).join("\n") }, count: Math.min(end + 1, lines.length) - from };
  }
  if (first.includes("|")) {
    // The first letter of the next line is enough to know that it is not one of a table.
    const after = growing?.trimStart()[0];
    if (left === 1 && !isOver && (after === undefined || "|:-".includes(after))) return null;
    const { rows, count } = tableAt(lines, from);
    if (rows) {
      const isPast = after !== undefined && after !== "|" && first.trimStart().startsWith("|");
      if (count === left && !isOver && !isPast) return null;
      return { piece: { kind: "table", rows }, count };
    }
  }
  return { piece: read(first), count: 1 };
}

function read(raw: string): Piece {
  const line = raw.trim();
  if (line === "" || /^[-*_]{3,}$/.test(line)) return { kind: "space" };
  // The end of the line stays as it is, so a space shows before the next word comes.
  const whole = raw.trimStart();
  const heading = /^#{1,6}\s+/.exec(whole);
  if (heading) return { kind: "heading", text: whole.slice(heading[0].length) };
  const item = /^([-*+]|\d{1,3}[.)])\s+/.exec(whole);
  if (item) return { kind: "item", mark: item[1]!.length === 1 ? "\u2022" : item[1]!, text: whole.slice(item[0].length) };
  return { kind: "words", text: whole.replace(/^[>\s]+/, "") };
}

interface Fence {
  readonly sign: string;
  readonly length: number;
}

function openingFence(line: string): Fence | null {
  const found = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
  return found ? { sign: found[0]!, length: found.length } : null;
}
function closesFence(line: string, { sign, length }: Fence): boolean {
  const text = line.trim();
  return text.length >= length && [...text].every((letter) => letter === sign);
}

/** The rows of the table that starts here, and how many lines it takes. */
function tableAt(lines: readonly string[], from: number): { rows: string[][] | null; count: number } {
  const header = from + 1 < lines.length ? cellsOf(lines[from]!) : null, under = header && cellsOf(lines[from + 1]!);
  if (!header || under?.length !== header.length || !under.every((cell) => /^:?-{3,}:?$/.test(cell))) return { rows: null, count: 0 };
  const rows = [header];
  let at = from + 2;
  for (; at < lines.length && lines[at]!.includes("|"); at += 1) {
    const cells = cellsOf(lines[at]!);
    if (cells?.length !== header.length) break;
    rows.push(cells);
  }
  return { rows, count: at - from };
}

/** Null when no bar divides it. A bar in code, or after a backslash, is a letter. */
function cellsOf(line: string): string[] | null {
  const text = line.trim(), cells: string[] = [];
  let cell = "", fence = 0;
  for (const [part] of text.matchAll(/\\.|`+|[^]/g)) {
    if (part === "\\|") cell += "|";
    else if (part === "|" && fence === 0) {
      cells.push(cell.trim());
      cell = "";
    } else {
      if (part[0] === "`") fence = fence === part.length ? 0 : fence || part.length;
      cell += part;
    }
  }
  if (cells.length === 0) return null;
  cells.push(cell.trim());
  if (text.startsWith("|") && cells[0] === "") cells.shift();
  if (text.endsWith("|") && cells.at(-1) === "" && cells.length > 1) cells.pop();
  return cells.length > 0 ? cells : null;
}

// Inside a line

/** Words that look the same. Nothing in them can be tapped, and nothing is loaded. */
export interface Run {
  readonly text: string;
  readonly isStrong?: true;
  readonly isEm?: true;
  readonly isCode?: true;
  readonly isGone?: true;
}

/** Past this many changes of look the rest of a line stays plain. Nobody writes like that, and each one costs the page. */
const mostRuns = 400;
const isSpace = (letter: string | undefined) => letter === undefined || /\s/u.test(letter);
const isWordLetter = (letter: string | undefined) => letter !== undefined && /[\p{L}\p{N}]/u.test(letter);

/**
 * Bold, code and struck words of a line that may still be growing: "**bold" is bold at once and no star is ever seen. A link becomes its words, because an
 * address that came out of a model is nothing to tap on in an app that holds money.
 */
export function runsOf(line: string): Run[] {
  const letters = Array.from(line), pairs = pairsOf(letters), runs: Run[] = [], open: string[] = [];
  /** Where a bracket ends, and how many signs were open when it began. What opens inside closes with it. */
  const ends = new Map<number, { isLink: boolean; depth: number }>();
  let text = "", at = 0;
  const flush = (isCode = false) => {
    if (text === "") return;
    const isStrong = open.some((sign) => sign[0] !== "~" && sign.length > 1), isEm = open.some((sign) => sign[0] !== "~" && sign.length % 2 === 1), isGone = open.includes("~~");
    runs.push({ text, ...(isStrong && { isStrong: true as const }), ...(isEm && !isStrong && { isEm: true as const }), ...(isCode && { isCode: true as const }), ...(isGone && { isGone: true as const }) });
    text = "";
  };
  const runAt = (index: number) => {
    let end = index;
    while (letters[end] === letters[index]) end += 1;
    return end - index;
  };
  while (at < letters.length) {
    if (runs.length >= mostRuns) {
      text += letters.slice(at).filter((letter) => letter !== "*" && letter !== "`").join("");
      break;
    }
    const letter = letters[at]!, after = letters[at + 1];
    if (letter === "\\" && after !== undefined) {
      text += /[!-/:-@[-`{-~]/.test(after) ? after : letter + after;
      at += 2;
    } else if (letter === "`") {
      const count = runAt(at), start = at + count;
      let end = start;
      while (end < letters.length && !(letters[end] === "`" && runAt(end) === count)) end += letters[end] === "`" ? runAt(end) : 1;
      flush();
      text = letters.slice(start, end).join("");
      // What is still being written ends in a space sooner than in code.
      if (end === letters.length) text = text.trimEnd() === "" ? "" : text;
      flush(true);
      at = end + count;
    } else if (letter === "[" || (letter === "!" && after === "[")) {
      const start = letter === "[" ? at : at + 1, end = pairs.get(start);
      if (end !== undefined) {
        const isLink = letters[end + 1] === "(";
        if (!isLink) text += "[";
        ends.set(end, { isLink, depth: open.length });
      }
      at = start + 1;
    } else if (letter === "]" && ends.has(at)) {
      const { isLink, depth } = ends.get(at)!;
      if (open.length > depth) {
        flush();
        open.length = depth;
      }
      if (isLink) {
        while (at < letters.length && letters[at] !== ")") at += 1;
      } else text += "]";
      at += 1;
    } else if (letter === "*" || letter === "_" || letter === "~") {
      const count = runAt(at), sign = letter.repeat(count), before = letters[at - 1], following = letters[at + count];
      at += count;
      if (letter === "~" && count !== 2) text += sign;
      else if (open.at(-1) === sign && !isSpace(before)) {
        flush();
        open.pop();
      } else if (!isSpace(following) && (letter !== "_" || !isWordLetter(before))) {
        flush();
        open.push(sign);
      } else if (following !== undefined) text += sign;
    } else {
      text += letter;
      at += 1;
    }
  }
  flush();
  return runs;
}

/** Each bracket with the one that closes it. */
function pairsOf(letters: readonly string[]): Map<number, number> {
  const pairs = new Map<number, number>(), open: number[] = [];
  letters.forEach((letter, index) => {
    if (letter === "[") open.push(index);
    else if (letter === "]" && open.length > 0) pairs.set(open.pop()!, index);
  });
  return pairs;
}

export const plainOf = (runs: readonly Run[]): string => runs.map(({ text }) => text).join("");
