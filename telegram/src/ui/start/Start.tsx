import { type ReactNode, useEffect, useRef, useState } from "react";
import type { WalletProblem } from "../../wallet";
import { useApp } from "../context";
import { isMac } from "../device";
import { glide } from "../glide";
import { Brand } from "../kit/Brand";
import { Button } from "../kit/Button";
import { Icon, type IconName } from "../kit/Icon";
import { NewPassword, usePasswordRule } from "../kit/NewPassword";
import { Scroller } from "../kit/Scroller";
import { lang, names, t } from "../i18n";
import { stagger } from "../motion";
import { problemOf } from "../problems";
import { LanguageSheet } from "../settings/LanguagePage";
import { Sheet } from "../kit/Sheet";
import { pick, succeeded, tap, useBack, useSight, warned } from "../shell";
import { passwordUse, reason } from "../words";
import { Words } from "./Words";

type Step = "welcome" | "how" | "password" | "risks" | "words";
/** The wallet there was before: its key is nowhere in this phone, or it is still here and only Telegram can hand it back. */
type Old = "gone" | "here" | null;

/**
 * From nothing to a wallet: make one in three short pages, or bring one back with its 12 words. With `leave` it is for the
 * wallet that is here and whose password is forgotten: only the words, which are checked first, and then a new password.
 */
export function Start({ old = null, isOwed = false, back: goBack, leave, passwordIsSet }: { old?: Old; isOwed?: boolean; back?: () => void; leave?: () => void; passwordIsSet?: () => void }) {
  const { model, face } = useApp(), { isGood } = usePasswordRule();
  const [step, setStep] = useState<Step>(leave ? "words" : "welcome");
  const [isRestoring, setRestoring] = useState(leave !== undefined);
  const [words, setWords] = useState<string[]>(() => Array.from({ length: 12 }, () => ""));
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [problem, setProblem] = useState<WalletProblem | null>(null);
  const [isWorking, setWorking] = useState(false);
  const [asksOld, setAsksOld] = useState(false);
  // The app was left in the middle of a recovery. Once that is over, the page goes and nothing opens by itself.
  const wasLeft = useRef(false);

  const go = (next: Step) => {
    tap();
    glide(() => {
      setStep(next);
      setProblem(null);
    });
  };
  const forget = () => {
    setFirst("");
    setSecond("");
    setWords(Array.from({ length: 12 }, () => ""));
  };
  // Whoever opens the phone next finds nothing typed, and the page where it is typed again.
  useSight(() => {
    forget();
    setAsksOld(false);
    if (isWorking) return void (wasLeft.current = true);
    if (step === "risks") setStep("password");
    if (step === "password" && isRestoring) setStep("words");
  });
  const back: Record<Step, (() => void) | null> = {
    welcome: goBack ?? null,
    how: () => (forget(), go("welcome")),
    words: () => (forget(), leave ? leave() : go("welcome")),
    password: () => {
      setFirst("");
      setSecond("");
      go(isRestoring ? "words" : "how");
    },
    risks: () => go("password"),
  };
  useBack(isWorking ? null : back[step]);

  /** Before anybody picks a password for them: whether they are a seed phrase at all, and for the wallet on this phone whether they are its own. */
  const check = async () => {
    if (isWorking) return;
    setWorking(true);
    setProblem(null);
    wasLeft.current = false;
    const found = await (leave ? model.service.checkWords(words) : model.service.checkPhrase(words)).then(() => null, problemOf);
    setWorking(false);
    // Nothing typed is left of a page that was put away meanwhile.
    if (wasLeft.current) return leave?.();
    if (!found) return go("password");
    warned();
    setProblem(found);
  };

  const finish = async (isOldLost = false) => {
    // Emptied while the app was away.
    if (isRestoring && words.includes("")) return go("words");
    if (!isGood(first, second)) return go("password");
    setWorking(true);
    wasLeft.current = false;
    try {
      if (isRestoring) await model.service.restore(words, first, isOldLost);
      else await model.service.create(first, old !== null);
      succeeded();
      forget();
      // "I understand" was the yes, and only on the page that says what it is to. To a server that isn't there yet it would be a yes to nothing.
      if (!isRestoring) model.points.turn(model.points.isOpen);
      // From here on only the new password works, whatever comes next.
      passwordIsSet?.();
      if (leave && wasLeft.current) return leave();
      // With `leave` it is the wallet that was here all along.
      model.enter(!leave);
    } catch (error) {
      const found = problemOf(error);
      warned();
      if (isRestoring && found.kind === "oldWallet") return glide(() => (setWorking(false), setAsksOld(true)));
      glide(() => {
        setWorking(false);
        setProblem(found);
        if (found.kind === "unknownWord" || found.kind === "wordsDoNotMatch" || found.kind === "otherWallet") setStep("words");
        if (found.kind === "weakPassword") setStep("password");
      });
    }
  };

  switch (step) {
    case "welcome":
      return (
        <Welcome
          old={old}
          isOwed={isOwed}
          create={() => (setRestoring(false), go("how"))}
          restore={() => (setRestoring(true), go("words"))}
        />
      );
    case "how":
      return (
        <StepPage key={step} at={0} title={t("Your money, on your phone")} action={<Button onClick={() => go("password")} id="next">{t("Continue")}</Button>}>
          <ul className="points">
            <Point place={0} icon="lock" title={t("Only you can open it")} text={t("No account and no email. Your key stays on this phone.")} />
            <Point place={1} icon="down" title={t("Bring in coins")} text={t("Send them here from an exchange or a friend.")} />
            <Point place={2} icon="swap" title={t("Swap any coin")} text={t("Turn one coin into another in about {seconds} seconds.", { seconds: 10 })} />
          </ul>
        </StepPage>
      );
    case "words":
      return <Words words={words} problem={problem} change={(next) => (setWords(next), setProblem(null))} done={() => void check()} isWorking={isWorking} />;
    case "password":
      return (
        <StepPage
          key={step}
          at={isRestoring ? null : 1}
          title={leave ? t("Create a new password") : t("Create a password")}
          text={passwordUse(face)}
          action={
            <Button isDisabled={!isGood(first, second)} isBusy={isWorking} onClick={() => (isRestoring ? void finish() : go("risks"))} id="next">
              {isRestoring ? t("Restore") : t("Continue")}
            </Button>
          }
        >
          <div data-enter="rise" data-enter-wait={120 + stagger * 2} data-leave="">
            <NewPassword first={first} second={second} onFirst={(text) => (setFirst(text), setProblem(null))} onSecond={setSecond} onDone={() => isGood(first, second) && !isRestoring && go("risks")} />
            {problem && <StartTrouble problem={problem} />}
          </div>
          {asksOld && <CloseOld agree={() => (setAsksOld(false), void finish(true))} close={() => glide(() => setAsksOld(false))} />}
        </StepPage>
      );
    case "risks":
      return <Risks old={old} isWorking={isWorking} problem={problem} agree={() => void finish()} />;
  }
}

/** Nobody can tell whose the old key is, so this comes before any words take its place, and once. */
function CloseOld({ agree, close }: { agree: () => void; close: () => void }) {
  return (
    <Sheet title={t("Close the old key?")} icon={<Icon name="key" size={26} />} close={close}>
      <p className="sheet-text">
        {isMac()
          ? t("The key on this Mac belongs to the wallet that was here before. If this seed phrase is for another wallet, it closes the old one, and then only the old seed phrase is sure to open it again.")
          : t("The key on this phone belongs to the wallet that was here before. If this seed phrase is for another wallet, it closes the old one, and then only the old seed phrase is sure to open it again.")}
      </p>
      <div className="sheet-foot">
        <Button onClick={agree} id="close-old">
          {t("Use this seed phrase")}
        </Button>
        <Button look="plain" onClick={close} id="keep-old">
          {t("Cancel")}
        </Button>
      </div>
    </Sheet>
  );
}

function StartTrouble({ problem }: { problem: WalletProblem }) {
  const { face } = useApp();
  return (
    <p className="form-note" role="alert" data-testid="start-trouble">
      {t("Nothing has changed yet. {reason}", { reason: reason(problem, face) })}
    </p>
  );
}

const before = (): Record<NonNullable<Old>, string> => ({
  gone: t("Your key is not on this phone. A new phone, a removed passcode or a logout does that. Your seed phrase brings everything back. If another phone still opens your wallet, keep it until you have the phrase."),
  here: isMac()
    ? t("The old key is still on this Mac, and going on without it closes it. If that wallet is yours, go back and let Telegram hand it over.")
    : t("The old key is still on this phone, and going on without it closes it. If that wallet is yours, go back and let Telegram hand it over."),
});

const owed = () =>
  isMac()
    ? t("You're logged out, and your key is gone from this Mac. Telegram did not answer about the rest, so Ryme clears that the next time you open it.")
    : t("You're logged out, and your key is gone from this phone. Telegram did not answer about the rest, so Ryme clears that the next time you open it.");

/** How big the cubes are on a page of their own. A Mac's window is shorter than a phone, so there they are smaller, and the name with them (start.css). */
export const mark = () => (isMac() ? 54 : 66);

function Welcome({ old, isOwed, create, restore }: { old: Old; isOwed: boolean; create: () => void; restore: () => void }) {
  // A Mac takes a wallet that is already on paper. It never shows 12 words, so it can't make one: where the phone has its second button, it says where one is made.
  const mac = isMac(), restores = !!old || mac, onMac = mac && old !== "here" && !isOwed;
  const [picksLanguage, setPicksLanguage] = useState(false);
  return (
    <div className="front">
      <button type="button" className="front-language" aria-label={`${t("Language")}: ${names[lang()]}`} data-enter="fade" data-enter-wait={420} data-leave="" data-testid="language" onClick={() => (tap(), glide(() => setPicksLanguage(true)))}>
        <Icon name="language" size={18} /> {names[lang()]}
      </button>
      <div className="front-middle">
        <h1 className="front-brand" aria-label="Ryme">
          <Brand size={mark()} className="landing" />
        </h1>
        <p className="front-text" data-enter="fade" data-enter-wait={420} data-leave="up">
          {old === "here" ? before().here : isOwed ? owed() : onMac ? t("Open your wallet on this Mac too.") : old ? before()[old] : t("The simple way to hold crypto.")}
        </p>
      </div>
      <div className="foot" data-enter="fade" data-enter-wait={420} data-leave="">
        <Button onClick={restores ? restore : create} id={restores ? "restore" : "create"}>
          {restores ? t("Enter seed phrase") : t("Create a wallet")}
        </Button>
        {mac ? (
          onMac && (
            <p className="front-note">
              <span>{t("No wallet yet?")}</span> <span>{t("Make one on your iPhone first.")}</span>
            </p>
          )
        ) : (
          <Button look="plain" onClick={old ? create : restore} id={old ? "create" : "restore"}>
            {old ? t("Create a new wallet") : t("I already have a Ryme wallet")}
          </Button>
        )}
      </div>
      {picksLanguage && <LanguageSheet close={() => glide(() => setPicksLanguage(false))} />}
    </div>
  );
}

/** One idea per page: where you are, a title, and the answer under the thumb. */
export function StepPage({ at, title, text, action, children }: { at: number | null; title: string; text?: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className="front">
      <div className="steps-bar">
        {at !== null && (
          <span role="img" aria-label={t("Step {step} of {steps}", { step: at + 1, steps: 3 })} className="progress" data-glide="progress">
            {[0, 1, 2].map((i) => (
              <span key={i} data-state={i === at ? "now" : i < at ? "done" : "next"} />
            ))}
          </span>
        )}
      </div>
      <Scroller>
        <h1 className="step-title" data-enter="rise" data-enter-wait={120} data-leave="up">
          {title}
        </h1>
        {text && (
          <p className="lead" data-enter="rise" data-enter-wait={120 + stagger} data-leave="up">
            {text}
          </p>
        )}
        {children}
      </Scroller>
      <div className="foot">{action}</div>
    </div>
  );
}

function Point({ place, icon, title, text }: { place: number; icon: IconName; title: string; text: string }) {
  return (
    <li className="point" data-enter="rise" data-enter-wait={120 + stagger * (place + 1)} data-leave="up">
      <span className="point-mark">
        <Icon name={icon} size={22} />
      </span>
      <span>
        <b>{title}</b>
        <span>{text}</span>
      </span>
    </li>
  );
}

type Risk = [IconName, string, string];
const risks = (): Risk[] => [
  ["lost", t("No backup, no money"), t("Write down your seed phrase. You find it in Settings, under Backup. Lose this phone or log out of Telegram without it, and your coins are gone.")],
  ["up", t("Sends are final"), t("Coins sent to the wrong address can't come back.")],
  ["info", t("Prices move"), t("A coin can be worth less tomorrow than today.")],
];

/** Said here, because there is no other question. */
const counted = (): Risk => ["boxes", t("Swaps earn points"), t("Ryme's server sees your address, swaps, sends, deposits and Telegram account, never your seed phrase. Settings turns it off.")];

/** The one way past an older wallet: its owner has read this and said yes. */
const oldWallet = (): Record<NonNullable<Old>, Risk> => ({
  gone: ["lost", t("The old wallet stays closed"), t("This one is new and empty. Money in the old one comes back only with its seed phrase, or on a phone that still opens it.")],
  here: ["lost", t("The old wallet stays closed"), t("This one is new and empty, and it closes the key that is still on this phone. Then only the old seed phrase is sure to bring that money back.")],
});

function Risks({ old, isWorking, problem, agree }: { old: Old; isWorking: boolean; problem: WalletProblem | null; agree: () => void }) {
  const [isAgreed, setAgreed] = useState(false);
  const { points } = useApp().model, all = [...(old ? [oldWallet()[old], ...risks().slice(1)] : risks()), ...(points.isOpen ? [counted()] : [])];
  return (
    <StepPage
      key="risks"
      at={2}
      title={points.isOpen ? t("Four things to know") : t("Three things to know")}
      action={
        // All of it beside the button: on a small phone, or with large letters, what is in the page above can be out of sight.
        <>
          {problem && <StartTrouble problem={problem} />}
          <label className="agree" data-enter="fade" data-enter-wait={120} data-leave="">
            <input
              type="checkbox"
              checked={isAgreed}
              data-testid="agree"
              onChange={(event) => {
                pick();
                setAgreed(event.target.checked);
              }}
            />
            <span className="agree-box">
              <Icon name="check" size={16} stroke={3} />
            </span>
            {t("I understand")}
          </label>
          <Button isDisabled={!isAgreed} isBusy={isWorking} onClick={agree} id="make">
            {isWorking ? t("Making your wallet") : t("Create wallet")}
          </Button>
        </>
      }
    >
      <ul className="risks">
        {all.map(([icon, title, text], i) => (
          <li key={title} className="card solid" data-enter="rise" data-enter-wait={120 + stagger * (i + 1)} data-leave="up">
            <h2>
              <Icon name={icon} size={20} /> {title}
            </h2>
            <p>{text}</p>
          </li>
        ))}
      </ul>
    </StepPage>
  );
}

/** A page with one thing to say, when there is no wallet to show. */
export function Shut({ title, text, action, other }: { title: string; text: string; action?: { name: string; run: () => Promise<void> }; other?: { name: string; run: () => void } }) {
  const [isBusy, setBusy] = useState(false);
  useEffect(() => () => setBusy(false), []);
  return (
    <div className="front" data-testid="shut">
      <div className="front-middle">
        <span className="front-brand" aria-hidden="true">
          <Brand size={mark()} className="" />
        </span>
        <h1 className="shut-title">{title}</h1>
        <p className="front-text">{text}</p>
      </div>
      {action && (
        <div className="foot">
          <Button
            isBusy={isBusy}
            onClick={() => {
              setBusy(true);
              void action.run().finally(() => setBusy(false));
            }}
            id="shut-action"
          >
            {action.name}
          </Button>
          {other && (
            <Button look="plain" onClick={other.run} id="shut-other">
              {other.name}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
