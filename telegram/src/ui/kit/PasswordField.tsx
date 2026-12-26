import { type ReactNode, type Ref, useEffect, useId, useState } from "react";
import { isMac } from "../device";
import { t } from "../i18n";
import { sight } from "../shell";
import { useStore } from "../store";
import { Icon } from "./Icon";

interface Props {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  isWrong?: boolean;
  isFocused?: boolean;
  note?: ReactNode;
  inputRef?: Ref<HTMLInputElement>;
  id?: string;
  describedBy?: string;
}

/** What is typed here is never kept, logged or suggested. The one who holds it clears it on the way out. */
export function PasswordField({ label, value, onChange, onSubmit, isWrong = false, note, inputRef, id, describedBy }: Props) {
  const field = useId();
  const [wantsShown, setShown] = useState(false);
  // The phone keeps a picture of the page for its app switcher. A password in the open must not be on it.
  const isCovered = useStore(sight, (s) => s.isCovered);
  useEffect(() => {
    if (isCovered) setShown(false);
  }, [isCovered]);
  const isShown = wantsShown && !isCovered;
  return (
    <div className="field" data-wrong={isWrong || undefined}>
      <label htmlFor={field} className="field-label">
        {label}
      </label>
      <input
        ref={inputRef}
        id={field}
        className="field-input"
        type={isShown ? "text" : "password"}
        value={value}
        // Not for the phone to keep: what it keeps opens with its passcode, and this password leads to the 12 words.
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint={onSubmit ? "done" : "next"}
        aria-invalid={isWrong || undefined}
        aria-describedby={describedBy}
        data-testid={id}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onSubmit) {
            event.preventDefault();
            onSubmit();
          }
        }}
      />
      <span className="field-end">
        {note}
        {/* In the open, the assistant in Telegram for Mac could read it. */}
        {!isMac() && (
          <button type="button" className="field-eye" aria-label={isShown ? t("Hide password") : t("Show password")} aria-pressed={isShown} onClick={() => setShown(!isShown)}>
            <Icon name={isShown ? "eye" : "eyeOff"} size={20} />
          </button>
        )}
      </span>
    </div>
  );
}
