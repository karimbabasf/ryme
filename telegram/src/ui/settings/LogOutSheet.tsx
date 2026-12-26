import { isMac } from "../device";
import { useEffect, useRef, useState } from "react";
import { prompt } from "../../telegram/phone";
import type { WalletProblem, WalletSnapshot } from "../../wallet";
import { useApp, useWallet } from "../context";
import { ago } from "../format";
import { glide } from "../glide";
import { t } from "../i18n";
import { Button } from "../kit/Button";
import { HoldButton } from "../kit/HoldButton";
import { PasswordField } from "../kit/PasswordField";
import { Sheet } from "../kit/Sheet";
import { type Care, loss } from "../model";
import { say, useClosingGuard, useSight, warned } from "../shell";
import { reason } from "../words";

/** `approve`: asked, and now the password and the face. */
type Step = "only" | "first" | "second" | "last" | "approve";

/** How long after the tap that opened the sheet a second one still belongs to it. */
const doubled = 600;

/**
 * One question when the 12 words are saved, or when there surely never was anything in the wallet. Otherwise three, each asked in another way.
 * Either way the password and the face have the last word. The log out under way ends with this sheet, whatever closes it.
 * The way out is never the yellow button, and where it was tapped the next step has the yellow one: two taps on one spot keep the wallet.
 */
export function LogOutSheet({ care, save, close }: { care: Care; save: () => void; close: () => void }) {
  const { model, face } = useApp();
  const snapshot = useWallet((s) => s.snapshot);
  const isStale = useWallet((s) => s.isStale);
  const hasFace = useWallet((s) => s.hasFace);
  const [step, setStep] = useState<Step>(care.isSaved || !care.wasUsed ? "only" : "first");
  const [isWorking, setWorking] = useState(false);
  const [problem, setProblem] = useState<WalletProblem | null>(null);
  const [password, setPassword] = useState("");
  const leaving = useRef<AbortController | null>(null);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      leaving.current?.abort();
    };
  }, []);
  useClosingGuard(isWorking);
  const stay = () => {
    leaving.current?.abort();
    close();
  };
  // Whoever picks the phone up next does not find the last question open. Apple's passcode page may lie over the app while Face ID asks.
  useSight(() => prompt.isUp || stay());
  // The second tap of a double tap lands on whatever came up under the finger: a button that deletes, or the way out beside the sheet. It
  // answers nothing. A key is no tap and counts at once, and nobody gets to a button with VoiceOver that fast.
  useEffect(() => {
    const opened = performance.now();
    const drop = (event: MouseEvent) => event.detail > 0 && performance.now() - opened < doubled && event.stopPropagation();
    window.addEventListener("click", drop, true);
    return () => window.removeEventListener("click", drop, true);
  }, []);

  const go = (next: Step) => glide(() => setStep(next));
  const leave = async () => {
    if (isWorking || !password) return;
    setProblem(null);
    setWorking(true);
    const stop = (leaving.current = new AbortController());
    const found = await model.logOut(password, stop.signal);
    if (stop.signal.aborted && found) return;
    // It worked, or nobody can tell: the app is at another door, and this sheet went with the page.
    if (!found) return say(model.state.door === "unreadable" ? t("Ryme can't open yet") : t("You are logged out"));
    if (!isHere.current) return;
    warned();
    glide(() => {
      setWorking(false);
      setPassword("");
      setProblem(found);
    });
  };

  const [title, text] = words(step, care, { snapshot, isStale, face: hasFace ? face : null });
  // A price that moves under the question is no new question.
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => say(latest.current), [step]);
  return (
    <Sheet title={title} isSmall close={stay}>
      <div key={step} className="leave" data-step={step} data-testid="log-out-sheet">
        <p className="sheet-text" data-enter="fade" data-enter-wait={60} data-leave="" data-testid="log-out-text">
          {text}
        </p>
        {step === "approve" && <PasswordField label={t("Password")} value={password} onChange={setPassword} onSubmit={() => void leave()} isWrong={problem?.kind === "wrongPassword"} id="password" />}
        {problem && (
          <p className="sheet-note" role="alert" data-testid="log-out-problem">
            {problem.kind === "keyTrouble" ? t("You are still logged in. This phone could not do it, so try again.") : t("You are still logged in. {reason}", { reason: reason(problem, face) })}
          </p>
        )}
        <div className="sheet-foot" data-enter="fade" data-enter-wait={60} data-leave="">
          {step === "only" && (
            <>
              <Button onClick={() => go("approve")} id="log-out">{t("Log out")}</Button>
              <Button look="plain" onClick={stay} id="log-out-stay">{t("Stay")}</Button>
            </>
          )}
          {step === "first" && (
            <>
              {/* A Mac never shows the words, so there is nothing to open here. */}
              {isMac() ? <Button onClick={stay} id="log-out-stay">{t("Keep my wallet")}</Button> : <Button onClick={save} id="log-out-save">{t("Back up my seed phrase")}</Button>}
              <Button look="plain" onClick={() => go("second")} id="log-out-anyway">{t("Log out")}</Button>
            </>
          )}
          {step === "second" && (
            <>
              <Button look="plain" onClick={() => go("last")} id="log-out-sure">{t("I'm sure")}</Button>
              <Button onClick={stay} id="log-out-stay">{t("Keep my wallet")}</Button>
            </>
          )}
          {step === "last" && (
            <>
              <Button onClick={stay} id="log-out-stay">{t("Keep my wallet")}</Button>
              <HoldButton onHeld={() => go("approve")} isBusy={false} busy="" id="log-out-hold">{t("Hold to log out")}</HoldButton>
            </>
          )}
          {step === "approve" && (
            <>
              <Button onClick={() => void leave()} isBusy={isWorking} isDisabled={!password && !isWorking} id="log-out-approve">{isWorking ? t("Logging out") : t("Log out")}</Button>
              <Button look="plain" onClick={stay} id="log-out-stay">{t("Keep my wallet")}</Button>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}

interface Held {
  snapshot: WalletSnapshot | null;
  isStale: boolean;
  /** What the phone calls its lock, when it opens this wallet. */
  face: string | null;
}

function words(step: Step, { isSaved, coming }: Care, { snapshot, isStale, face }: Held): [title: string, text: string] {
  switch (step) {
    case "only":
      return [t("Log out?"), isSaved ? t("Your seed phrase is the only way back in. Have the paper with you?") : t("This wallet is empty and its seed phrase isn't saved. Once you log out, it's gone.")];
    case "first":
      if (isMac()) return [t("Back up on your iPhone first"), t("Your seed phrase is the only way back to this wallet, and you haven't saved it yet. Ryme shows it on your iPhone only.")];
      return [t("Back up your seed phrase first"), t("It's the only way back to this wallet, and you haven't saved it yet. It takes two minutes.")];
    case "second": {
      const text = [t("Without the seed phrase nobody can bring it back, not even us.")], { what, isAll } = loss(snapshot);
      if (coming?.isMoving) text.push(t("Money is still on its way here too."));
      if (coming?.isPayable) text.push(t("If somebody still pays an address you shared, that is lost too."));
      if (!isAll) text.push(t("Coins with no price are not in that number."));
      if (isStale && snapshot) text.push(t("Ryme last looked {ago}.", { ago: ago(snapshot.readAt) }));
      return [t("You'd lose {what}", { what }), text.join(" ")];
    }
    case "last":
      return [t("Last chance"), isMac() ? t("This deletes the wallet from this Mac for good.") : t("This deletes the wallet from this phone for good.")];
    case "approve":
      return [
        t("Is it you?"),
        isMac()
          ? face
            ? t("Enter your wallet password, then {face}. This deletes the wallet from this Mac.", { face })
            : t("Enter your wallet password. This deletes the wallet from this Mac.")
          : face
            ? t("Enter your wallet password, then {face}. This deletes the wallet from this phone.", { face })
            : t("Enter your wallet password. This deletes the wallet from this phone."),
      ];
  }
}
