/** The slice of Telegram.WebApp Ryme uses: https://core.telegram.org/bots/webapps */
type Done<T> = (error: string | null, value?: T) => void;

export interface TelegramStorage {
  setItem(key: string, value: string, done: Done<boolean>): void;
  getItem(key: string, done: Done<string | null>): void;
  removeItem(key: string, done: Done<boolean>): void;
}

export interface TelegramWebApp {
  initData: string;
  /** Telegram's own reading of it, checked by nobody. Good for what is only asked and never believed. */
  initDataUnsafe?: { user?: { allows_write_to_pm?: boolean; language_code?: string } };
  version: string;
  platform: string;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor(color: string): void;
  enableClosingConfirmation(): void;
  disableClosingConfirmation(): void;
  disableVerticalSwipes(): void;
  hideKeyboard(): void;
  requestWriteAccess(done: (isAllowed: boolean) => void): void;
  showScanQrPopup(params: { text?: string }, onText: (text: string) => boolean | void): void;
  closeScanQrPopup(): void;
  onEvent(name: string, handler: () => void): void;
  offEvent(name: string, handler: () => void): void;
  BackButton: { show(): void; hide(): void; onClick(handler: () => void): void; offClick(handler: () => void): void };
  HapticFeedback: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
    selectionChanged(): void;
  };
  BiometricManager: {
    isInited: boolean;
    isBiometricAvailable: boolean;
    biometricType: "finger" | "face" | "unknown";
    isAccessRequested: boolean;
    isAccessGranted: boolean;
    isBiometricTokenSaved: boolean;
    init(done?: () => void): void;
    requestAccess(params: { reason?: string }, done: (granted: boolean) => void): void;
    authenticate(params: { reason?: string }, done: (passed: boolean, token?: string) => void): void;
    updateBiometricToken(token: string, done: (updated: boolean) => void): void;
    openSettings(): void;
  };
  SecureStorage: Omit<TelegramStorage, "getItem"> & {
    getItem(key: string, done: (error: string | null, value?: string | null, canRestore?: boolean | null) => void): void;
    restoreItem(key: string, done: Done<string | null>): void;
    clear(done: Done<boolean>): void;
  };
  DeviceStorage: TelegramStorage;
  CloudStorage: TelegramStorage & { getKeys(done: Done<string[]>): void };
}

type Receive = (name: string, data: unknown) => void;

/** What lies under the script: the events as Telegram sends and takes them. */
export interface TelegramWebView {
  receiveEvent: Receive;
  postEvent(name: string, done: false, data?: object): void;
  onEvent(name: string, handler: (name: string, data: { status?: string }) => void): void;
  offEvent(name: string, handler: (name: string, data: { status?: string }) => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp; WebView?: TelegramWebView };
    /** The name Telegram for iPhone hands its events to. */
    TelegramGameProxy?: { receiveEvent: Receive };
  }
}

const mended = new WeakSet<object>();

/**
 * Telegram for iPhone says `canRestore` where its own script listens for `can_restore`, so the script never hears that an earlier
 * login left something in the phone. The script stays as it is, byte for byte: the event gets the name it listens for.
 */
export function mendEvents(): void {
  const view = window.Telegram?.WebView;
  if (!view || mended.has(view)) return;
  mended.add(view);
  const receive = view.receiveEvent;
  view.receiveEvent = (name, data) => receive(name, (data as { canRestore?: unknown } | null)?.canRestore ? { ...(data as object), can_restore: true } : data);
  if (window.TelegramGameProxy) window.TelegramGameProxy.receiveEvent = view.receiveEvent;
}

/** Null in a plain browser, where the script exists but Telegram does not. */
export function telegram(): TelegramWebApp | null {
  const app = window.Telegram?.WebApp;
  return app?.initData ? app : null;
}

/**
 * Who is asking, in Telegram's own words and with its signature over them, for the header `X-Ryme-Telegram` of Ryme's server. It is as old as this page,
 * and the server takes it for a day. Never in a log, a URL or anything else that is sent.
 */
export const initData = (): string | null => telegram()?.initData ?? null;
