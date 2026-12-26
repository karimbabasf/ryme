import { useEffect, useId, useRef, useState } from "react";
import type { Approval, WalletProblem } from "../../wallet";
import type { Approving } from "../approving";
import { useApp, useWallet } from "../context";
import { glide } from "../glide";
import { say, useClosingGuard, useSight, warned } from "../shell";
import { useStore } from "../store";
import { t } from "../i18n";
import { reason } from "../words";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { PasswordField } from "./PasswordField";
import { Sheet } from "./Sheet";

/** "Face ID didn't work". The other names are lower case English words, so each is a sentence of its own. */
export const refused = (face: string): string =>
  face === "Face ID" ? t("Face ID didn't work") : face === "Touch ID" ? t("Touch ID didn't work") : face === "fingerprint" ? t("Fingerprint didn't work") : t("Biometrics didn't work");
/** Face ID and Touch ID are names; the other two are words. */
const faceWord = (face: string): string => (face === "fingerprint" ? t("your fingerprint") : face === "biometrics" ? t("biometrics") : face);

export const faceIcon = (name: string): IconName => (name === "Face ID" ? "face" : name === "biometrics" ? "lock" : "finger");

interface Props {
  approving: Approving;
  /** "Swap". The picture beside it says what it asks for. */
  verb: string;
  /** "Swapping", once it has gone and the answer is still on its way. */
  going?: string;
  /** "Getting the final price", before the phone asks for the face. */
  first?: string;
  /** Why it can't be pressed yet. Null when the quote on screen is the one for the form on screen. */
  waitsFor: string | null;
  isBusy?: boolean;
  /** The whole sentence of the password sheet: "Enter your wallet password to send 250 USDC." */
  purpose: string;
  /** The button of the password sheet. */
  action?: string;
  /** Asks as soon as it appears. */
  startsAlone?: boolean;
  /** Opens the wallet and moves nothing, so nothing is lost when the app is closed meanwhile. */
  opens?: boolean;
  /** 44 tall, for a card in the chat. */
  isSmall?: boolean;
  id?: string;
  /** Where a forgotten password leads. Offered after a wrong one. */
  forgot?: () => void;
  /** What went wrong with the face or the password, or null. Anything else is shown by whoever asked. */
  submit: (approval: Approval) => Promise<WalletProblem | null>;
}

/** The last button of every flow that moves money. The face first. If it says no, a sheet takes the password. */
export function Approve({ approving, verb, going, first, waitsFor, isBusy = false, purpose, action, startsAlone = false, opens = false, isSmall = false, id = "approve", forgot, submit }: Props) {
  const { face } = useApp();
  const hasFace = useWallet((s) => s.hasFace);
  const { isUnderWay, phase } = useStore(approving, (s) => s);
  const [asks, setAsks] = useState<"refused" | "plain" | null>(null);
  const ask = (next: typeof asks) => {
    approving.set({ isAsking: next !== null });
    glide(() => setAsks(next));
  };
  useEffect(() => () => approving.set({ isAsking: false }), [approving]);
  useClosingGuard(isUnderWay && !opens);

  const press = async () => {
    if (!hasFace) return ask("plain");
    const problem = await submit({ kind: "face" });
    if (problem?.kind !== "faceRefused") return;
    warned();
    ask("refused");
  };
  const started = useRef(false);
  useEffect(() => {
    if (!startsAlone || started.current) return;
    started.current = true;
    // After this commit: a glide can't start inside one.
    setTimeout(() => void press(), 0);
  });
  const close = () => {
    approving.callOff();
    ask(null);
  };
  const isWaiting = isUnderWay && !asks;
  const waiting = t("Waiting for {face}", { face: faceWord(face) });
  const label = !isWaiting ? (waitsFor ?? verb) : phase === "face" ? waiting : phase === "price" ? (first ?? t("Getting ready")) : (going ?? waiting);
  return (
    <>
      <button type="button" className={isSmall ? "button yellow small" : "button yellow"} data-testid={id} disabled={waitsFor !== null || isWaiting} data-waiting={isWaiting || undefined} aria-busy={isBusy || isWaiting || undefined} aria-description={waitsFor === null && hasFace && !isWaiting ? t("Asks for {face}", { face: faceWord(face) }) : undefined} onClick={() => void press()}>
        {waitsFor === null && hasFace && <Icon name={faceIcon(face)} size={20} />}
        <span key={label} className="trade">{label}</span>
      </button>
      {asks && (
        <PasswordSheet title={asks === "refused" ? refused(face) : t("Your password")} text={purpose} action={action ?? t("button|Approve")} isRefused={asks === "refused"} isReady={waitsFor === null} submit={(password) => submit({ kind: "password", password })} forgot={forgot} close={close} />
      )}
    </>
  );
}

interface PasswordSheetProps {
  title: string;
  text: string;
  action: string;
  isRefused?: boolean;
  isReady?: boolean;
  /** Null when it worked: the sheet then closes. */
  submit: (password: string) => Promise<WalletProblem | null>;
  /** Words for a problem this sheet would not know. It then stays open. */
  explain?: (problem: WalletProblem) => string | null;
  forgot?: () => void;
  close: () => void;
}

export function PasswordSheet({ title, text, action, isRefused = false, isReady = true, submit, explain, forgot, close }: PasswordSheetProps) {
  const { face } = useApp();
  const note = useId();
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<WalletProblem | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => void (isHere.current = false);
  }, []);
  useSight(() => setPassword(""));
  const send = async () => {
    if (!password || isBusy || !isReady) return;
    setBusy(true);
    const found = await submit(password);
    if (!isHere.current) return;
    setPassword("");
    setBusy(false);
    if (!found) return close();
    if (found.kind !== "wrongPassword" && found.kind !== "waitBeforeTrying" && !explain?.(found)) return close();
    warned();
    say(explain?.(found) ?? reason(found, face));
    setProblem(found);
  };
  return (
    <Sheet title={title} icon={<Icon name={isRefused ? faceIcon(face) : "lock"} size={26} />} close={close}>
      <p className="sheet-text">{text}</p>
      <PasswordField label={t("Password")} value={password} onChange={setPassword} onSubmit={() => void send()} isWrong={problem !== null} id="password" describedBy={note} />
      <p id={note} className="sheet-note" role="status" data-testid="password-problem">
        {problem && (explain?.(problem) ?? reason(problem, face))}
      </p>
      <Button isBusy={isBusy} isDisabled={!password || !isReady} onClick={() => void send()} id="password-approve">
        {action}
      </Button>
      {forgot && problem && (
        <Button look="plain" onClick={forgot} id="forgot">
          {t("Forgot it?")}
        </Button>
      )}
    </Sheet>
  );
}
