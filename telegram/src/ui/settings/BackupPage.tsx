import { type ReactNode, useEffect, useState } from "react";
import { useApp, useWallet } from "../context";
import { isMac } from "../device";
import { glide } from "../glide";
import { prompt } from "../../telegram/phone";
import { t } from "../i18n";
import { PasswordSheet } from "../kit/Approve";
import { Button } from "../kit/Button";
import { Icon, type IconName } from "../kit/Icon";
import { Foot, PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import type { Page } from "../model";
import { stagger } from "../motion";
import { say, sight, useBack, useSight } from "../shell";
import { useStore } from "../store";
import { capital, reason } from "../words";
import { BackupModel } from "./backup";

export function BackupPage({ from }: { from: Page }) {
  return isMac() ? <Elsewhere from={from} /> : <Backup from={from} />;
}

/** The engine refuses them on a Mac as well (`Phone.showsWords`). */
function Elsewhere({ from }: { from: Page }) {
  const { model } = useApp();
  const leave = () => model.go(from);
  useBack(leave);
  return (
    <>
      <PageTitle text={t("Backup")} glide="title-backup" />
      <Note icon="key" isMain title={t("Your seed phrase stays off this Mac")} text={t("Other apps can see a Mac's screen, so Ryme never shows it here. Your paper is the backup. If you can't find it, write the phrase down again from Ryme on your iPhone before you log out anywhere.")} id="backup-elsewhere" />
      <Foot>
        <Button onClick={leave} id="backup-leave">{t("button|Done")}</Button>
      </Foot>
    </>
  );
}

/** One thing and one button at a time: show the words, write them down, find three of them again. */
function Backup({ from }: { from: Page }) {
  const { model, face } = useApp();
  const isSaved = useWallet((s) => s.isBackedUp);
  const hasFace = useWallet((s) => s.hasFace);
  const [backup] = useState(() => new BackupModel(model));
  const { step, words, isAsking } = useStore(backup, (s) => s);
  const { question } = backup;
  const leave = () => model.go(from);
  useBack(step === "ask" || step === "wrong" ? () => backup.seeAgain() : leave);
  useEffect(() => () => backup.close(), [backup]);
  // A phone that was put away can come back in other hands, opened with its passcode. The words then take the password again.
  // Apple's passcode page may lie over the app while Face ID asks, and nothing is shown yet then.
  useSight(() => prompt.isUp || backup.close());
  return (
    <>
      <PageTitle text={t("Backup")} glide="title-backup" />
      {step === "closed" && (
        <Note key="closed" icon={isSaved ? "check" : "key"} isMain title={isSaved ? t("Your seed phrase is on paper") : t("Back up your seed phrase")} text={isSaved ? t("Look at it again any time.") : t("If you lose this phone, it brings your money back. All you need is a pen and paper.")}>
          <GoodToKnow />
        </Note>
      )}
      {step === "words" && (
        <Scroller key="words">
          <p className="lead" data-enter="fade" data-leave="">
            {t("Write all 12 words on paper, in this order. Anyone who sees them can take your money.")}
          </p>
          <section className="card solid" data-enter="fade" data-leave="">
            <Covered>
              <ol className="words" data-testid="words">
                {words.map((word, i) => (
                  <li key={i}>
                    <span className="word-place">{i + 1}</span>
                    {word}
                  </li>
                ))}
              </ol>
            </Covered>
          </section>
          <p className="lead words-paper" data-enter="fade" data-leave="">
            {t("Paper, not a photo or a note on your phone. Those get copied to other places.")}
          </p>
        </Scroller>
      )}
      {question && <Ask key={`ask-${question.place}`} backup={backup} />}
      {step === "wrong" && <Note key="wrong" icon="refund" title={t("That's not word {number}", { number: backup.state.questions[backup.state.turn]!.place })} text={t("Look at your seed phrase again and fix your paper. Then we ask once more.")} id="backup-wrong" />}
      {step === "done" && <Note key="done" icon="check" isMain title={t("You're backed up")} text={t("Keep the paper where only you can find it.")} id="backup-done" />}
      {!question && (
        <Foot key={`${step}-foot`}>
          {step === "closed" && <Button onClick={() => backup.ask(true)} id="show-words">{t("Show seed phrase")}</Button>}
          {step === "words" && (isSaved ? <Button onClick={leave} id="words-seen">{t("button|Done")}</Button> : <Button onClick={() => backup.check()} id="wrote">{t("I wrote it down")}</Button>)}
          {step === "wrong" && <Button onClick={() => backup.seeAgain()} id="words-again">{t("See the seed phrase again")}</Button>}
          {step === "done" && <Button onClick={leave} id="backup-leave">{t("button|Done")}</Button>}
        </Foot>
      )}
      {isAsking && (
        <PasswordSheet
          title={t("Your seed phrase")}
          text={hasFace ? t("Anyone who reads it can take all your money, so open it in private. Enter your wallet password, then {face}.", { face }) : t("Anyone who reads it can take all your money, so open it in private. Enter your wallet password.")}
          action={t("Show seed phrase")}
          submit={(password) => backup.open(password)}
          explain={(problem) => (problem.kind === "faceRefused" ? hasFace ? t("{face} has to say yes too. Try again.", { face: capital(face) }) : t("Turn on {face} in Settings first. Your seed phrase needs it too.", { face }) : reason(problem, face))}
          close={() => backup.ask(false)}
        />
      )}
    </>
  );
}

/** Nothing secret is on the phone's own picture of the app, or on screen while somebody looks elsewhere. */
function Covered({ children }: { children: ReactNode }) {
  const isCovered = useStore(sight, (s) => s.isCovered);
  return isCovered ? (
    <p className="words-cover" data-testid="words-cover">
      <Icon name="eyeOff" size={24} /> {t("Hidden while you look away")}
    </p>
  ) : (
    children
  );
}

/** A picture, a line and what to do: the same shape as how a move went. */
function Note({ icon, title, text, isMain = false, id, children }: { icon: IconName; title: string; text: string; isMain?: boolean; id?: string; children?: ReactNode }) {
  useEffect(() => say(t("{title}. {text}", { title, text })), [title, text]);
  return (
    <div className="outcome-middle" data-testid={id}>
      <span className="outcome-mark" data-status={isMain ? "done" : undefined} data-enter="fade" data-enter-wait={60} data-leave="">
        <span className="outcome-icon">
          <Icon name={icon} size={36} />
        </span>
      </span>
      <h2 className="outcome-title note-title" data-enter="rise" data-enter-wait={90} data-leave="up">
        {title}
      </h2>
      <p className="outcome-text" data-enter="rise" data-enter-wait={90 + stagger} data-leave="up">
        {text}
      </p>
      {children}
    </div>
  );
}

/** "What is word 4?" and four words to tap. Nothing to type. */
function Ask({ backup }: { backup: BackupModel }) {
  const { turn, questions, found } = useStore(backup, (s) => s);
  const { place, choices } = questions[turn]!;
  const title = t("What is word {number}?", { number: place }), text = t("Look at your paper. {turn} of {turns}", { turn: turn + 1, turns: questions.length });
  useEffect(() => say(`${title} ${text}`), [title, text]);
  return (
    <div className="ask">
      <h2 className="outcome-title note-title" data-enter="rise" data-enter-wait={90} data-leave="up" data-testid="question">
        {title}
      </h2>
      <p className="outcome-text" data-enter="rise" data-enter-wait={90 + stagger} data-leave="up">
        {text}
      </p>
      <div className="ask-choices" data-enter="rise" data-enter-wait={90 + stagger * 2} data-leave="up">
        <Covered>
          {choices.map((word) => (
            <button key={word} type="button" className="ask-choice" data-found={found === word || undefined} data-testid="choice" onClick={() => void backup.pick(word)}>
              {word}
              {found === word && <Icon name="check" size={20} />}
            </button>
          ))}
        </Covered>
      </div>
    </div>
  );
}

const good = () => [
  t("Nobody from Ryme will ever ask for it. If somebody does, it's a scam."),
  t("This phone can lose your key, for one when its passcode is removed. Without the paper the money is then gone, and nobody can reset it."),
];

/** Everything that can wait, behind one line. */
function GoodToKnow() {
  const [isOpen, setOpen] = useState(false);
  return (
    <section className="good" data-open={isOpen || undefined} data-enter="fade" data-enter-wait={200} data-leave="">
      <button type="button" className="good-head" aria-expanded={isOpen} data-testid="good-to-know" onClick={() => glide(() => setOpen(!isOpen))}>
        {t("Good to know")} <Icon name={isOpen ? "chevronUp" : "chevronDown"} size={18} />
      </button>
      {isOpen && (
        <div className="good-lines" data-enter="fade" data-enter-wait={60} data-leave="">
          {good().map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </section>
  );
}
