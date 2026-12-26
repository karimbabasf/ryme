import type { TelegramWebApp } from "../telegram/webapp";
import "./telegram.css";

/** Enough of Telegram for a plain browser: its bar with a back button, and a record of every haptic. */
export function pretendTelegram(platform: string): { haptics: string[]; guards: string[]; scanned: (text: string) => void } {
  const haptics: string[] = [];
  const guards: string[] = [];
  const backs = new Set<() => void>();
  let onScan: ((text: string) => boolean | void) | null = null;

  const bar = document.createElement("div");
  bar.className = "pretend-bar";
  const back = document.createElement("button");
  back.type = "button";
  back.textContent = "Close";
  back.dataset.testid = "tg-back";
  back.addEventListener("click", () => [...backs].forEach((handler) => handler()));
  const name = document.createElement("span");
  name.textContent = "Ryme Wallet";
  const more = document.createElement("span");
  more.textContent = "•••";
  bar.append(back, name, more);
  document.body.append(bar);
  document.documentElement.style.setProperty("--tg-content-safe-area-inset-top", "52px");

  const nothing = () => {};
  const refuse = { setItem: nothing, getItem: nothing, removeItem: nothing };
  const app: TelegramWebApp = {
    initData: "sample", initDataUnsafe: {}, requestWriteAccess: (done) => done(false), version: "9.9", platform,
    ready: nothing, expand: nothing, close: nothing, isVersionAtLeast: () => true,
    setHeaderColor: nothing, setBackgroundColor: nothing, setBottomBarColor: nothing,
    enableClosingConfirmation: () => void guards.push("on"),
    disableClosingConfirmation: () => void guards.push("off"),
    disableVerticalSwipes: () => void guards.push("swipes off"),
    hideKeyboard: nothing,
    showScanQrPopup: (_, onText) => void (onScan = onText),
    closeScanQrPopup: () => void (onScan = null),
    onEvent: nothing, offEvent: nothing,
    BackButton: {
      show: () => void (back.textContent = "‹ Back"),
      hide: () => void (back.textContent = "Close"),
      onClick: (handler) => void backs.add(handler),
      offClick: (handler) => void backs.delete(handler),
    },
    HapticFeedback: {
      impactOccurred: (style) => void haptics.push(style),
      notificationOccurred: (type) => void haptics.push(type),
      selectionChanged: () => void haptics.push("selection"),
    },
    BiometricManager: {
      isInited: true, isBiometricAvailable: true, biometricType: "face", isAccessRequested: true, isAccessGranted: true, isBiometricTokenSaved: true,
      init: nothing, requestAccess: nothing, authenticate: nothing, updateBiometricToken: nothing, openSettings: nothing,
    },
    SecureStorage: { ...refuse, restoreItem: nothing, clear: nothing },
    DeviceStorage: refuse,
    CloudStorage: { ...refuse, getKeys: nothing },
  };
  window.Telegram = { WebApp: app };
  return { haptics, guards, scanned: (text) => void (onScan?.(text) && (onScan = null)) };
}
