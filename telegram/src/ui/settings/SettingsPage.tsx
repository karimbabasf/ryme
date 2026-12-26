import { type ReactNode, useEffect, useRef, useState } from "react";
import { support } from "../../support";
import { useApp, useHasSnapshot, useWallet } from "../context";
import { isMac } from "../device";
import { glide } from "../glide";
import { lang, names, t } from "../i18n";
import { faceIcon, PasswordSheet } from "../kit/Approve";
import { Cubes } from "../kit/Cubes";
import { Mail } from "../kit/Help";
import { Icon, type IconName } from "../kit/Icon";
import { PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { Spinner } from "../kit/Spinner";
import { SwitchCard } from "../kit/SwitchCard";
import { useCopied } from "../kit/useCopied";
import { Wordmark } from "../kit/Wordmark";
import type { Care } from "../model";
import { problemOf } from "../problems";
import { sight, succeeded, tap, useBack } from "../shell";
import { useStore } from "../store";
import { capital, consent, reason } from "../words";
import { LogOutSheet } from "./LogOutSheet";

export function SettingsPage() {
  const { model, face } = useApp();
  const isBackedUp = useWallet((s) => s.isBackedUp);
  const hasFace = useWallet((s) => s.hasFace);
  // Without the coins there is nothing it could point at.
  const hasGuide = useHasSnapshot();
  const [asksFace, setAsksFace] = useState(false);
  const [care, setCare] = useState<Care | null>(null);
  const [isLooking, setLooking] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => void (isHere.current = false);
  }, []);
  useBack(() => model.go(null));
  const askToLeave = async () => {
    if (isLooking) return;
    tap();
    setLooking(true);
    const found = await model.care();
    if (!isHere.current) return;
    setLooking(false);
    // Nobody is asked anything while the app is put away.
    if (!sight.state.isAway) glide(() => setCare(found));
  };
  return (
    <>
      <PageTitle text={t("Settings")} />
      <Scroller className="form settings">
        <section className="card rows" data-enter="fade" data-enter-wait={60} data-leave="">
          <Row icon="key" id="backup" title={t("Backup")} glide="title-backup" note={isBackedUp ? t("Your seed phrase is on paper") : t("Not backed up yet")} isWrong={!isBackedUp} onClick={() => model.go({ at: "backup", from: { at: "settings" } })} />
          {!hasFace && <Row icon={faceIcon(face)} id="turn" title={t("Turn on {face}", { face })} note={t("Opens your wallet and approves moves")} onClick={() => glide(() => setAsksFace(true))} />}
          <Row icon="bot" id="agent" title={t("Agent")} glide="title-agent" onClick={() => model.go({ at: "agent" })} />
        </section>
        {model.points.isOpen && <Points />}
        <section className="card rows" data-enter="fade" data-enter-wait={60} data-leave="">
          <Row icon="password" id="change" title={t("Change password")} glide="title-password" onClick={() => model.go({ at: "password" })} />
          <Row icon="language" id="language" title={t("Language")} glide="title-language" note={names[lang()]} onClick={() => model.go({ at: "language" })} />
          {hasGuide && <Row icon="guide" id="guide" title={t("How Ryme works")} side={null} onClick={() => model.startGuide()} />}
          <Row icon="words" id="terms" title={t("Terms")} glide="title-terms" onClick={() => model.go({ at: "terms" })} />
          <div className="row">
            <RowMark icon="info" />
            <span className="row-words">{t("Version")}</span>
            <span className="row-side">1.0</span>
          </div>
        </section>
        <section className="card rows" data-enter="fade" data-enter-wait={60} data-leave="">
          <HelpRow />
          <Row icon="lock" id="lock" title={t("Lock now")} side={null} onClick={() => (tap(), model.lockNow())} />
          <Row icon="leave" id="log" title={t("Log out")} side={isLooking ? <Spinner size={18} /> : null} isBusy={isLooking} onClick={() => void askToLeave()} />
        </section>
        <p className="maker">
          <Cubes size={28} />
          <span className="brand-name">
            <Wordmark />
          </span>
          <span>rymewallet.com</span>
        </p>
      </Scroller>
      {asksFace && (
        <PasswordSheet
          title={t("Turn on {face}", { face })}
          text={
            isMac()
              ? t("Everyone whose {face} is set up on this Mac, or who knows its password, can then open your wallet and send your money.", { face })
              : face === "Face ID"
                ? t("Everyone whose {face} is set up on this phone, or who knows its passcode, can then open your wallet and send your money.", { face })
                : t("Everyone whose {face} is set up on this phone can then open your wallet and send your money.", { face })
          }
          action={t("Turn on {face}", { face })}
          submit={async (password) => {
            try {
              await model.service.turnOnFace(password);
              succeeded();
              model.noteKeys();
              return null;
            } catch (error) {
              return problemOf(error);
            }
          }}
          explain={(problem) => (problem.kind === "faceRefused" ? t("{face} is still off. Try again, or check it in the Settings app first.", { face: capital(face) }) : reason(problem, face))}
          close={() => glide(() => setAsksFace(false))}
        />
      )}
      {care && <LogOutSheet care={care} save={() => model.go({ at: "backup", from: { at: "settings" } })} close={() => glide(() => setCare(null))} />}
    </>
  );
}

/** No page of its own: the address, and a button that copies it. */
function HelpRow() {
  const [isCopied, copy] = useCopied();
  return (
    <div className="row" data-testid="settings-help">
      <RowMark icon="info" />
      <span className="row-words">
        <span>{t("Help")}</span>
        <span className="row-note"><Mail /></span>
      </span>
      <button type="button" className="proof-copy" aria-label={isCopied ? t("Copied") : t("Copy the email address")} data-testid="copy-help" onClick={() => copy(support)}>
        <Icon name={isCopied ? "check" : "copy"} size={16} />
      </button>
    </div>
  );
}

/** Off is off: nothing is sent and nothing is shown. */
function Points() {
  const { points } = useApp().model, isOn = useStore(points, (s) => s.isOn === true);
  const turn = (next: boolean) => {
    points.turn(next);
    void points.sayHello();
  };
  return <SwitchCard title={t("Points")} icon="boxes" note={isOn ? consent() : t("Off. Nothing is sent, and what was counted waits for you.")} isOn={isOn} turn={turn} id="settings-points" />;
}

function RowMark({ icon }: { icon: IconName }) {
  return (
    <span className="row-mark">
      <Icon name={icon} size={20} />
    </span>
  );
}

interface RowProps {
  icon: IconName;
  /** The test id, the same in every language. */
  id: string;
  title: string;
  glide?: string;
  note?: string;
  isWrong?: boolean;
  isBusy?: boolean;
  /** Instead of the arrow, for a line that opens no page. */
  side?: ReactNode;
  onClick: () => void;
}

function Row({ icon, id, title, glide: key, note, isWrong = false, isBusy = false, side = <Icon name="chevronRight" size={18} />, onClick }: RowProps) {
  return (
    <button type="button" className="row" data-testid={`settings-${id}`} aria-busy={isBusy || undefined} onClick={onClick}>
      <RowMark icon={icon} />
      <span className="row-words">
        <span data-glide={key} data-glide-as={key && "source"}>
          {capital(title)}
        </span>
        {note && <span className={isWrong ? "row-note wrong" : "row-note"}>{note}</span>}
      </span>
      {side && <span className="row-turn">{side}</span>}
    </button>
  );
}
