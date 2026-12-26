import { useEffect, useRef, useState } from "react";
import { type IsWeak, isShort, leastLetters, passwordRule } from "../../engine";
import { t } from "../i18n";
import { Icon } from "./Icon";
import { PasswordField } from "./PasswordField";

/** Whether two typed ones can be a new password. The list of common ones comes after the page. Until it is there only the length counts, nothing is called good, and the engine has the last word. */
export function usePasswordRule(): { isWeak: IsWeak; isKnown: boolean; isGood: (first: string, second: string) => boolean } {
  const [rule, setRule] = useState<{ isWeak: IsWeak; isKnown: boolean }>({ isWeak: isShort, isKnown: false });
  useEffect(() => {
    let isWanted = true;
    passwordRule().then((isWeak) => isWanted && setRule({ isWeak, isKnown: true }), () => undefined);
    return () => void (isWanted = false);
  }, []);
  return { ...rule, isGood: (first, second) => first === second && !rule.isWeak(first) };
}

/** Typed twice, because nobody can look it up later. */
export function NewPassword({ first, second, onFirst, onSecond, onDone, label }: { first: string; second: string; onFirst: (text: string) => void; onSecond: (text: string) => void; onDone?: () => void; label?: string }) {
  const again = useRef<HTMLInputElement>(null), { isWeak, isKnown, isGood } = usePasswordRule();
  const matches = isGood(first, second);
  const differs = second.length >= first.length && second !== first && first.length > 0;
  return (
    <div className="new-password">
      <PasswordField label={label ?? t("Password")} value={first} onChange={onFirst} onSubmit={() => again.current?.focus()} id="new-password" />
      <PasswordField label={t("Type it again")} value={second} onChange={onSecond} onSubmit={onDone} isWrong={differs} inputRef={again} id="new-password-again" note={matches && <span className="rise"><Icon name="check" size={20} /></span>} />
      <p className={matches ? "password-note rise" : differs ? "password-note fall" : "password-note"} role="status" data-testid="password-note">
        {matches ? (
          <>
            <Icon name="fits" size={18} /> {t("They match")}
          </>
        ) : differs ? (
          t("They are not the same yet")
        ) : isShort(first) ? (
          t("At least {count} characters", { count: leastLetters })
        ) : isWeak(first) ? (
          t("Too easy to guess. Try three words nobody would connect to you")
        ) : (
          isKnown && t("Good. Now type it again")
        )}
      </p>
    </div>
  );
}
