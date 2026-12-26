import { useState } from "react";
import { isShort, leastLetters } from "../../engine";
import type { WalletProblem } from "../../wallet";
import { prompt } from "../../telegram/phone";
import { useApp, useWallet } from "../context";
import { glide } from "../glide";
import { t } from "../i18n";
import { PasswordSheet } from "../kit/Approve";
import { BackupLine } from "../kit/BackupLine";
import { Button } from "../kit/Button";
import { NewPassword, usePasswordRule } from "../kit/NewPassword";
import { Foot, PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { problemOf } from "../problems";
import { say, succeeded, tap, useBack, useSight, warned } from "../shell";
import { Start } from "../start/Start";
import { capital, passwordUse, reason } from "../words";

/** The old password and Face ID allow a new one, or the 12 words. Never the old password by itself where Face ID is on, and never a face alone. */
export function NewPasswordPage() {
  const { model, face } = useApp();
  const hasFace = useWallet((s) => s.hasFace);
  const { isGood, isWeak } = usePasswordRule();
  const [byWords, setByWords] = useState(false);
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [problem, setProblem] = useState<WalletProblem | null>(null);
  const [asksOld, setAsksOld] = useState(false);
  useBack(byWords ? null : () => model.go({ at: "settings" }));
  useSight(() => {
    // Apple's passcode page may lie over the app while Face ID asks.
    if (prompt.isUp) return;
    setFirst("");
    setSecond("");
    setAsksOld(false);
  });
  const edit = (set: (text: string) => void) => (text: string) => {
    setProblem(null);
    set(text);
  };
  const ask = () => glide(() => setAsksOld(true));
  const change = async (old: string): Promise<WalletProblem | null> => {
    try {
      await model.service.changePassword(first, { kind: "password", password: old });
    } catch (error) {
      const found = problemOf(error);
      if (found.kind !== "wrongPassword" && found.kind !== "waitBeforeTrying") {
        warned();
        setProblem(found);
      }
      return found;
    }
    succeeded();
    say(t("Your new password works from now on"));
    setFirst("");
    setSecond("");
    // Whoever left this page meanwhile is not pulled back.
    if (model.state.page?.at === "password") model.go({ at: "settings" });
    return null;
  };
  if (byWords) return <Start leave={() => glide(() => setByWords(false))} />;
  const waitsFor = isShort(first) ? t("At least {count} characters", { count: leastLetters }) : isWeak(first) ? t("Too easy to guess") : isGood(first, second) ? null : t("Type it twice");
  return (
    <>
      <PageTitle text={t("Change password")} glide="title-password" />
      <Scroller>
        <p className="lead" data-enter="fade" data-leave="">
          {passwordUse(face)}
        </p>
        <BackupLine from={{ at: "password" }} text={t("Your seed phrase is not written down yet.")} />
        <div data-enter="fade" data-leave="">
          <NewPassword first={first} second={second} onFirst={edit(setFirst)} onSecond={edit(setSecond)} onDone={() => waitsFor === null && ask()} label={t("New password")} />
          {problem && (
            <p className="form-note" role="alert" data-testid="password-trouble">
              {/* The phone did not say whether it kept the change. */}
              {problem.kind === "keyTrouble" ? t("Ryme can't tell whether your password changed. Try the new one first, then the old one.") : t("Your old password still works. {reason}", { reason: reason(problem, face) })}
            </p>
          )}
        </div>
      </Scroller>
      <Foot>
        <Button isDisabled={waitsFor !== null} onClick={ask} id="change-password">
          {waitsFor ?? t("Change password")}
        </Button>
        <Button look="plain" onClick={() => (tap(), glide(() => setByWords(true)))} id="by-words">
          {t("Use my seed phrase")}
        </Button>
      </Foot>
      {asksOld && <PasswordSheet title={t("Your old password")} text={hasFace ? t("Enter the password you have now. {face} asks after it. From then on only the new one works.", { face: capital(face) }) : t("Enter the password you have now. From then on only the new one works.")} action={t("Change password")} submit={change} explain={(found) => (found.kind === "faceRefused" ? t("{face} has to say yes too. Try again, or use your seed phrase.", { face: capital(face) }) : reason(found, face))} close={() => glide(() => setAsksOld(false))} />}
    </>
  );
}
