import { type ComponentType, useEffect, useState } from "react";
import type { Phone } from "../telegram/phone";
import { telegram } from "../telegram/webapp";
import { App as Context, useApp, useWallet } from "./context";
import { Shut, Start } from "./start/Start";
import { Unlock } from "./start/Unlock";
import { Cubes } from "./kit/Cubes";
import { Wordmark } from "./kit/Wordmark";
import type { WalletModel } from "./model";
import { isMac } from "./device";
import { t } from "./i18n";
import { Pages } from "./Pages";
import { sight, useSight } from "./shell";
import { useStore } from "./store";
import { fetchGuide } from "./tabs/Part";
import { Tabs } from "./tabs/Tabs";

export function App({ model, face }: { model: WalletModel; face: Phone["face"]["name"] }) {
  useSight(() => model.left(), () => model.returned());
  return (
    <Context value={{ model, face }}>
      <div id="frame">
        <Door />
        <Pages />
        <Cover />
      </div>
      <div id="sheets" />
      <Guided />
      <p id="live" className="spoken" aria-live="polite" />
    </Context>
  );
}

/**
 * The guide, once Home has its coins: before that there is nothing to point at. Whoever is quicker and is on another page by then is left alone:
 * it would lie over that page and point at nothing. They find it in Settings, or the next time, and so it is when its code does not come.
 */
function Guided() {
  const { model } = useApp();
  const isOn = useWallet((s) => s.guide && s.door === "open" && s.page === null && s.snapshot !== null);
  const [Guide, setGuide] = useState<ComponentType | null>(null), [runs, setRuns] = useState(false);
  useEffect(() => {
    if (isOn && !Guide) fetchGuide().then((found) => setGuide(() => found), () => undefined);
  }, [isOn, Guide]);
  useEffect(() => {
    if (!isOn) return setRuns(false);
    if (!Guide) return;
    if (model.state.tab === "wallet" && model.state.stage.at === "list") setRuns(true);
    else model.set({ guide: false });
  }, [isOn, Guide, model]);
  return isOn && runs && Guide ? <Guide /> : null;
}

/** The phone keeps a picture of the last page for its app switcher. Nobody's money or chat is on it. */
function Cover() {
  const isHidden = useStore(sight, (s) => s.isHidden), door = useWallet((s) => s.door);
  if (!isHidden || door !== "open") return null;
  return (
    <div className="cover" aria-hidden="true" data-testid="cover">
      <Cubes size={40} />
      <span className="brand-name">
        <Wordmark />
      </span>
    </div>
  );
}

function Door() {
  const { model } = useApp();
  const door = useWallet((s) => s.door);
  const isOwed = useWallet((s) => s.isOwed);
  switch (door) {
    case null:
      return <Waiting />;
    case "open":
      return <Tabs />;
    case "locked":
      return <Unlock />;
    case "empty":
      return <Start isOwed={isOwed} />;
    case "leftBehind":
      return (
        <Shut
          title={isMac() ? t("Your wallet is still on this Mac") : t("Your wallet is still on this phone")}
          text={t("Your key stayed here when Telegram was logged out. Telegram asks you once, and then everything is back.")}
          action={{ name: t("Bring it back"), run: () => model.bringBack() }}
          other={{ name: t("I can't, or it is not mine"), run: () => model.goWithout() }}
        />
      );
    case "older":
      return (
        <Shut
          title={t("An older key is still here")}
          text={
            isMac()
              ? t("You're logged out. Telegram also keeps a key on this Mac from an earlier login, and only Telegram can hand it over. Bring it back to open that wallet, or to log out of it too.")
              : t("You're logged out. Telegram also keeps a key on this phone from an earlier login, and only Telegram can hand it over. Bring it back to open that wallet, or to log out of it too.")
          }
          action={{ name: t("Bring it back"), run: () => model.bringBack() }}
          other={{ name: t("Leave it here"), run: () => model.goWithout() }}
        />
      );
    case "without":
      return <Start old="here" back={() => model.goWithout(false)} />;
    case "keyGone":
      return <Start old="gone" />;
    case "unsupported":
      return <Closed />;
    case "unreadable":
      return <Unreadable retry={() => model.open()} />;
  }
}

/** Until the phone has said what it holds. It shows only when that takes long. */
function Waiting() {
  return (
    <div className="front late" role="status" aria-label={t("Opening")}>
      <Cubes size={56} isWorking />
    </div>
  );
}

/**
 * A phone that can't say what it holds is not a phone without a wallet, so this never offers to make one. The usual reason
 * is a phone without a passcode: it keeps no secrets at all.
 */
export function Unreadable({ retry }: { retry: () => Promise<void> }) {
  return (
    <Shut
      title={t("Ryme can't open yet")}
      text={
        isMac()
          ? t("This Mac did not let Ryme use its safe place for keys. If it has no password, set one in the Settings app. Check that you are online too, then try again. A wallet that is already here is not lost.")
          : t("This phone did not let Ryme use its safe place for keys. If it has no passcode, set one in the Settings app. Check that you are online too, then try again. A wallet that is already here is not lost.")
      }
      action={{ name: t("Try again"), run: retry }}
    />
  );
}

/** Every Telegram on a computer that is not Telegram for Mac: the Qt app on Windows, Linux and Mac, and the two in a browser. */
const computers = ["tdesktop", "web", "weba", "webk"];

/** No wallet can live here: a plain browser, a phone Ryme is not open on yet, or a Telegram without a safe place for a key. */
export function Closed({ isOutside = false }: { isOutside?: boolean }) {
  if (isOutside) return <Shut title={t("Open Ryme in Telegram")} text={t("Ryme lives inside Telegram on your iPhone and your Mac. Open it from its chat there.")} />;
  const platform = telegram()?.platform ?? "";
  if (computers.includes(platform)) return <Shut title={t("Not in this Telegram")} text={t("This version of Telegram has no safe place for your key. Open Ryme on your iPhone, or in Telegram for Mac from the App Store.")} />;
  if (platform === "macos") return <Shut title={t("Ryme can't open here")} text={t("This Telegram has no safe place for your key yet. Update Telegram, then open Ryme again.")} />;
  return <Shut title={t("Ryme is on iPhone and Mac for now")} text={t("Open it in the Telegram app there. If this is your iPhone, update Telegram first.")} />;
}
