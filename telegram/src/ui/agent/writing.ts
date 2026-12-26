import { Store } from "../store";
import { closed, opened, type Piece, plainOf, type Run, runsOf } from "./markdown";

/** A word fades in for this long, and its paragraph is plain text again a moment after the last one. */
export const wordFade = 240;

/** Where in the shown text a few words begin that came together, and when they did. */
export interface Birth {
  readonly start: number;
  readonly at: number;
}

export type Look = { kind: "words" | "heading" } | { kind: "item"; mark: string } | { kind: "code" } | { kind: "table"; rows: readonly (readonly Run[])[][] };

interface BlockState {
  look: Look;
  runs: readonly Run[];
  /** Empty once every word has come in. Then it is plain text again. */
  births: readonly Birth[];
}

/** A paragraph, a line of a list, a table or a piece of code. */
export class TextBlock extends Store<BlockState> {
  readonly id: number;
  /** The space over it. */
  readonly gap: number;
  private length = 0;
  private last: Piece | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(id: number, gap: number) {
    super({ look: { kind: "words" }, runs: [], births: [] });
    this.id = id;
    this.gap = gap;
  }

  show(piece: Piece, fades: boolean): void {
    const { last } = this;
    if (last && "text" in last && "text" in piece && last.kind === piece.kind && last.text === piece.text) return this.settle(fades);
    if (last?.kind === "table" && piece.kind === "table" && last.rows.length === piece.rows.length) return;
    this.last = piece;
    if (piece.kind === "space") return;
    if (piece.kind === "table") return this.set({ look: { kind: "table", rows: piece.rows.map((cells) => cells.map(runsOf)) }, runs: [], births: [] });
    const runs = piece.kind === "code" ? [{ text: piece.text }] : runsOf(piece.text), now = plainOf(runs).length, at = performance.now();
    const { look } = this.state, next: Look = piece.kind === "item" ? { kind: "item", mark: piece.mark } : { kind: piece.kind };
    const isSameLook = look.kind === next.kind && (look.kind !== "item" || next.kind !== "item" || look.mark === next.mark);
    let { births } = this.state;
    if (fades && now > this.length) {
      // Only the young ones are drawn one by one.
      births = [...births.filter((birth) => birth.at + wordFade > at), { start: this.length, at }];
      // Plain text again as soon as no word follows.
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.settle(false), wordFade + 50);
    } else if (!fades) births = none;
    this.length = now;
    this.set({ look: isSameLook ? look : next, runs, births });
  }

  private settle(fades: boolean): void {
    if (fades || this.state.births.length === 0) return;
    clearTimeout(this.timer);
    this.set({ births: none });
  }

  get shown(): string {
    const { look, runs } = this.state;
    return look.kind === "table" ? look.rows.map((cells) => cells.map(plainOf).join(" ")).join(" / ") : plainOf(runs);
  }
}

const none: readonly Birth[] = [];
const paragraph = 12;

function gapOf(piece: Piece, last: TextBlock | undefined): number {
  const before = last?.state.look.kind;
  switch (piece.kind) {
    case "heading": return 18;
    case "item": return before === "item" ? 6 : 8;
    case "code":
    case "table": return 10;
    default: return before === "heading" ? 4 : 8;
  }
}

/** The words between two cards, as pieces. A word touches the last piece only. The ones before it never change again. */
export class Writing extends Store<{ blocks: readonly TextBlock[] }> {
  /** As it was written, for the clipboard and the search. */
  source = "";
  private tail = "";
  private open: TextBlock | null = null;
  private gap = 0;

  /** With words that are complete already, and no fade. */
  constructor(text = "") {
    super({ blocks: [] });
    if (text === "") return;
    this.source = this.tail = text.replace(/\r\n?/g, "\n");
    this.settle(true, false);
  }

  write(words: string, fades: boolean): void {
    const text = words.replace(/\r\n?/g, "\n");
    this.source += text;
    this.tail += text;
    this.settle(false, fades);
    const piece = opened(this.tail);
    if (piece) this.show(piece, fades);
  }
  finish(): void {
    this.settle(true, false);
  }

  private settle(isOver: boolean, fades: boolean): void {
    const { pieces, rest } = closed(this.tail, isOver);
    this.tail = rest;
    for (const piece of pieces) {
      if (piece.kind === "space") this.gap = paragraph;
      else {
        this.show(piece, fades);
        this.open = null;
      }
    }
  }

  private show(piece: Piece, fades: boolean): void {
    if (this.open) return this.open.show(piece, fades);
    const { blocks } = this.state;
    const block = new TextBlock(blocks.length, blocks.length === 0 ? 0 : Math.max(this.gap, gapOf(piece, blocks.at(-1))));
    block.show(piece, fades);
    this.open = block;
    this.gap = 0;
    this.set({ blocks: [...blocks, block] });
  }
}
