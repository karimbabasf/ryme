import type { CSSProperties, Ref } from "react";
import { fieldShown } from "../format";

/** A cut number reads as another number, so one that needs more room than it has gets smaller instead. See `.fits`. */
export const fitting = (text: string): CSSProperties => ({ "--letters": Math.max(1, text.length) }) as CSSProperties;

/** The number is the field. */
export function AmountInput({ text, label, onType, isWrong = false, inputRef }: { text: string; label: string; onType: (raw: string) => void; isWrong?: boolean; inputRef?: Ref<HTMLInputElement> }) {
  return (
    <input
      ref={inputRef}
      className="amount fits"
      style={fitting(text)}
      data-wrong={isWrong || undefined}
      aria-label={label}
      aria-invalid={isWrong || undefined}
      inputMode="decimal"
      enterKeyHint="done"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      placeholder="0"
      value={fieldShown(text)}
      data-testid="amount"
      onChange={(event) => onType(event.target.value)}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
    />
  );
}
