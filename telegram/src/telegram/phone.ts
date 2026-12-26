import { type Messages, messagesBy } from "./messages";
import { mendEvents, telegram, type TelegramStorage, type TelegramWebApp } from "./webapp";

/** Text kept on this phone. A read that fails rejects: it never looks like "nothing there". */
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** The safe place. It belongs to one login of one Telegram account: after a logout the old items stay in the phone and out of reach. */
export interface Secrets extends Store {
  /** Whether Telegram says that an earlier login left this item in the phone. */
  isLeftBehind(key: string): Promise<boolean>;
  /**
   * Telegram asks the person and hands over everything that login had. `nothing`: there is none to hand over. `refused`: there
   * is or may be, and it did not come. Rejects when this login's own place has something in it that a read did not show.
   */
  bringBack(key: string): Promise<"back" | "nothing" | "refused">;
  /**
   * Empties this login's place, names and all. On Android a removed item leaves its name, and Telegram would offer that to the next
   * login. On iPhone this never says that something stayed, and `remove` does, so that comes first.
   */
  clear(): Promise<void>;
}

/**
 * One word kept with the person's Telegram account, the same on every phone they log in on. Telegram can read it, so it says
 * that there is a wallet and nothing about it.
 */
export interface Flag {
  /** Rejects when Telegram did not say. */
  isUp(): Promise<boolean>;
  raise(): Promise<void>;
  /** Rejects until the account's own list says that it is gone. */
  lower(): Promise<void>;
}

/** A short secret the phone gives back only after Face ID, Touch ID or a fingerprint. */
export interface FaceLock {
  /** What to call it on a button. */
  readonly name: "Face ID" | "Touch ID" | "fingerprint" | "biometrics";
  isAvailable(): Promise<boolean>;
  /** Whether the phone still has our secret. A logout drops it. */
  isKept(): Promise<boolean>;
  /** Null when the person said no, or nothing is kept. */
  read(reason: string): Promise<string | null>;
  /** False when the person did not allow it. */
  write(secret: string, reason: string): Promise<boolean>;
  /** Takes the secret away and asks nobody, also when Face ID was switched off since. False when Telegram did not say that it is gone. */
  forget(): Promise<boolean>;
}

export interface Phone {
  /** Keychain on iPhone and Mac, Keystore on Android. 10 items. Null where Telegram has no such place. */
  readonly secrets: Secrets | null;
  /**
   * Telegram for Android keeps all secrets of the app in one file and puts an empty one in its place whenever a read or a write goes
   * wrong, be it for a moment (BotStorage.java:202-206, :211).
   */
  readonly losesSecrets: boolean;
  /**
   * Whether the 12 words may be on its screen. Not on a Mac: the assistant in Telegram for Mac reads an open Mini App and takes pictures
   * of the window without asking (Dictator 28c7c90, telegram-tools.json: `mini_app_read` and `screenshot` are "allow").
   */
  readonly showsWords: boolean;
  /** Plain storage for what is not secret. 5 MB. */
  readonly notes: Store;
  readonly flag: Flag;
  readonly face: FaceLock;
  readonly messages: Messages;
}

/**
 * Where a wallet may live today. Android waits until it was tried on a phone. Telegram Desktop ("tdesktop") refuses every call to the
 * safe place. On a Mac the 12 words are never shown (`showsWords`), and what else its assistant can do is in docs/security.md.
 */
const openOn: readonly string[] = ["ios", "macos"];

/** A native call that never answers must not leave a wallet hanging, nor pass as an answer. */
const patience = 8_000;
/** How long somebody may think about Telegram's own question. */
const thinking = 60_000;

/**
 * The phone's own Face ID prompt is up. The page only lies under it, so whoever wants to know if somebody left looks here too.
 * If the person does leave then, iOS ends the prompt with a no.
 */
export const prompt = { isUp: false, onTurn: () => {} };

function ask<T>(run: (answer: (error: string | null, value: T) => void) => void, limit = patience): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("SILENT")), limit);
    try {
      run((error, value) => {
        clearTimeout(timer);
        if (error) reject(new Error(error));
        else resolve(value);
      });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

/**
 * A question Telegram puts over the page. For iPhone it says nothing at all when the person closes it, by its button or by a tap
 * beside it. A finger on the page means that it is gone, and after a minute nobody is there any more.
 */
function askPerson<T>(run: (answer: (value: T) => void, fail: (error: unknown) => void) => void, unanswered: T): Promise<T> {
  const over = new AbortController();
  const silence = new Promise<T>((resolve) => {
    const touched = setTimeout(() => window.addEventListener("pointerdown", () => resolve(unanswered), { capture: true, signal: over.signal }), 1_000);
    const late = setTimeout(() => resolve(unanswered), thinking);
    over.signal.addEventListener("abort", () => [touched, late].forEach(clearTimeout));
  });
  return Promise.race([new Promise<T>(run), silence]).finally(() => over.abort());
}

function store(raw: TelegramStorage): Store {
  return {
    async get(key) {
      const value = await ask<string | null>((answer) => raw.getItem(key, (e, v) => answer(e, v ?? null)));
      // Android keeps this word where something was removed (BotWebViewContainer.java, optString of a null).
      return value === "null" ? null : value || null;
    },
    async set(key, value) {
      const stored = await ask<boolean>((answer) => raw.setItem(key, value, (e, ok) => answer(e, ok ?? false)));
      if (!stored) throw new Error("NOT_STORED");
    },
    remove: async (key) => void (await ask<boolean>((answer) => raw.removeItem(key, (e, ok) => answer(e, ok ?? false)))),
  };
}

function safe(raw: TelegramWebApp["SecureStorage"], isAndroid: boolean): Secrets {
  return {
    ...store(raw),
    isLeftBehind: (key) => ask<boolean>((answer) => raw.getItem(key, (error, _, canRestore) => answer(error, canRestore === true))),
    bringBack: (key) =>
      askPerson<"back" | "nothing" | "refused">(
        (resolve, reject) =>
          raw.restoreItem(key, (error, value) => {
            if (!error) return resolve(value ? "back" : "refused");
            if (error === "RESTORE_UNAVAILABLE") return resolve("nothing");
            if (error !== "STORAGE_NOT_EMPTY") return resolve("refused");
            // Android keeps an empty entry for everything that was ever removed, so there this says nothing.
            return isAndroid ? resolve("nothing") : reject(new Error(error));
          }),
        "refused",
      ),
    clear: async () => void (await ask<boolean>((answer) => raw.clear((error, isDone) => answer(error, isDone ?? false)))),
  };
}

const flagName = "ryme_wallet";
function flagIn(cloud: TelegramWebApp["CloudStorage"], isMac: boolean): Flag {
  async function isUp(): Promise<boolean> {
    // The list of names, because it is a list or it is no answer. Telegram for iPhone makes {} of an answer it could not read,
    // and asked for one name that looks exactly like "not there".
    const names = await ask<unknown>((answer) => cloud.getKeys((error, found) => answer(error, found)));
    if (!Array.isArray(names)) throw new Error("UNREADABLE");
    return names.includes(flagName);
  }
  return {
    isUp,
    raise: () => store(cloud).set(flagName, "1"),
    async lower() {
      // The wallet was made on an iPhone and may still be there. A flag that stays up too long only makes a new phone ask for the words.
      if (isMac) return;
      await store(cloud).remove(flagName);
      if (await isUp()) throw new Error("NOT_REMOVED");
    },
  };
}

/** Whether this Telegram really keeps secrets. The method exists on every client, and some refuse every call. */
async function keepsSecrets(secrets: Store): Promise<boolean> {
  try {
    await secrets.get("ryme.probe");
    return true;
  } catch (error) {
    if (error instanceof Error && error.message === "UNSUPPORTED") return false;
    throw error;
  }
}

/** `platforms` is for tests. The app never names any. */
export async function openPhone(platforms: readonly string[] = openOn): Promise<Phone | null> {
  const app = telegram();
  if (!app?.isVersionAtLeast("9.0")) return null;
  mendEvents();
  const isAndroid = app.platform === "android", secrets = safe(app.SecureStorage, isAndroid);
  const lock = app.BiometricManager, view = window.Telegram!.WebView!;
  let started: Promise<void> | null = null;
  // Telegram answers the first ask only. After that it says nothing, and what it said before still stands.
  const start = () => (started ??= lock.isInited ? Promise.resolve() : ask<void>((answer) => lock.init(() => answer(null, undefined))));
  const isMac = app.platform === "macos", isStarted = await start().then(() => true, () => false);
  // Telegram for Mac sends the word "false" where there is no Touch ID, and its script takes any word for a yes. The kind tells.
  const known = isStarted && lock.isBiometricAvailable && !(isMac && lock.biometricType === "unknown");
  const apple = app.platform === "ios" || isMac;

  const notes = store(app.DeviceStorage);

  return {
    secrets: platforms.includes(app.platform) && (await keepsSecrets(secrets)) ? secrets : null,
    losesSecrets: isAndroid,
    showsWords: !isMac,
    notes,
    flag: flagIn(app.CloudStorage, isMac),
    messages: messagesBy(app.initData, {
      isAllowed: app.initDataUnsafe?.user?.allows_write_to_pm === true,
      notes,
      ask: () => askPerson<boolean>((resolve) => app.requestWriteAccess(resolve), false),
    }),
    face: {
      name: lock.biometricType === "face" && apple ? "Face ID" : lock.biometricType === "finger" ? (apple ? "Touch ID" : "fingerprint") : "biometrics",
      isAvailable: async () => known,
      isKept: async () => known && lock.isAccessGranted && lock.isBiometricTokenSaved,
      async read(reason) {
        if (!known || !lock.isAccessGranted) return null;
        prompt.isUp = true;
        prompt.onTurn();
        // As long as a price can wait for a face. Never ended by a touch: a prompt that is slow to come must not look refused.
        return ask<string | null>((answer) => lock.authenticate({ reason }, (passed, token) => answer(null, passed && token ? token : null)), 2 * thinking)
          .catch(() => null)
          .finally(() => ((prompt.isUp = false), prompt.onTurn()));
      },
      async write(secret, reason) {
        if (!known) return false;
        if (!lock.isAccessGranted && !(await askPerson<boolean>((resolve) => lock.requestAccess({ reason }, resolve), false))) {
          // Telegram's script asks nothing more on this page while a question is open. Any news about Face ID closes it.
          view.postEvent("web_app_biometry_get_info", false);
          return false;
        }
        return ask<boolean>((answer) => lock.updateBiometricToken(secret, (isKept) => answer(null, isKept))).catch(() => false);
      },
      async forget() {
        // Past the script, which throws where Face ID is off or not allowed. Telegram takes the secret away all the same
        // (WebAppController.swift, requestBiometryUpdateToken).
        let heard = (_: string, __: { status?: string }): void => {};
        const status = await ask<string>((answer) => {
          heard = (_, data) => answer(null, data.status ?? "");
          view.onEvent("biometry_token_updated", heard);
          view.postEvent("web_app_biometry_update_token", false, { token: "" });
        }).catch(() => "silent");
        view.offEvent("biometry_token_updated", heard);
        // Android says `failed` where it was never allowed, and then it keeps none.
        return status === "removed" || (status === "failed" && !lock.isAccessGranted);
      },
    },
  };
}
