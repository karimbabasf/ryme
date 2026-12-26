import type { Activity } from "../wallet";
import { hasMoney, isMoney, restOf } from "./cards";
import type { AgentCard, SavedTurn } from "./contract";

/** Turns of the person that the model sees, with what answered them. */
export const mostTurns = 12;

export interface Fresh {
  readonly text: string;
  /** What the agent said right before it. */
  readonly offer: string | null;
}

/**
 * Their messages since the last card about money, each with what the agent said right before it. One wish makes one card, so an old one can't be used again, and an answer that came with a
 * card about money is settled on that card.
 */
export function freshOf(turns: readonly SavedTurn[]): Fresh[] {
  const start = turns.findLastIndex((turn) => hasMoney(turn.cards)) + 1;
  return turns.flatMap((turn, index) => {
    if (index < start || !turn.isMine) return [];
    const last = index > start ? turns[index - 1]! : null;
    return [{ text: turn.text, offer: last && !last.isMine ? last.text : null }];
  }).slice(-6);
}

/**
 * The last card about money, as they see it now, if it came alone and they didn't approve it. "Make it 30" is about that one. Where a part of it got through, only the rest is left of it.
 */
export function standingOf(turns: readonly SavedTurn[], moves: readonly Activity[]): { card: AgentCard | null; isOpen: boolean } {
  const cards = turns.findLast((turn) => hasMoney(turn.cards))?.cards.filter((one) => isMoney(one.card)) ?? [], isOpen = cards.some((one) => one.outcome === null || one.outcome.kind === "failed");
  if (cards.length !== 1) return { card: null, isOpen };
  const { id, card, outcome } = cards[0]!;
  if (outcome?.kind === "approved") return { card: null, isOpen: false };
  // What came back is this phone's own to say. A move from another device could name any amount here.
  const move = moves.find((one) => !one.elsewhere && one.card === id), rest = move ? restOf(move) : null;
  if (rest === null) return { card, isOpen };
  return { card: card.kind === "send" ? { kind: "send", draft: { ...card.draft, amount: rest } } : card.kind === "swap" ? { kind: "swap", draft: { ...card.draft, pay: rest } } : card, isOpen: false };
}

/** Whether anything in front of the model was written by strangers. */
export const sawOutside = (turns: readonly SavedTurn[]): boolean => turns.slice(-mostTurns * 2).some((turn) => turn.readOutside);
