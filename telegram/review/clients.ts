import { readFileSync } from "node:fs";
import vm from "node:vm";
import { openPhone, type Phone } from "../src/telegram/phone";

/**
 * The two Telegram clients as they are, not as one would wish them: each method is the one in their source, line by line.
 * In front of them stand the pinned telegram-web-app.js and the app's own openPhone(), so a test here goes the whole way
 * from the vault to the phone and back.
 *
 * Android: github.com/DrKLO/Telegram at 4a0740dc (2026-12-08), ui/bots/BotStorage.java and BotBiometry.java.
 * iPhone:  github.com/TelegramMessenger/Telegram-iOS at 4334a025 (2026-11-30), WebUI/Sources/WebAppSecureStorage.swift,
 *          WebAppController.swift, LocalAuth.swift, TelegramCore/Sources/Account/AccountManager.swift.
 */
type Fields = Record<string, unknown>;
type Say = (event: string, data: Fields) => void;

export interface Client {
  readonly platform: "ios" | "android";
  receive(event: string, data: Fields, say: Say): void;
}

/** The app was stopped here: swiped away, out of memory, or an empty battery. */
export class Stopped extends Error {}

const bot = "7700000001";

/** Telegram's CloudStorage: kept with the person's account at Telegram, so it is the same on every phone they log in on. */
export class Cloud extends Map<string, string> {
  /**
   * `silent`: the request fails, and the iPhone says nothing (WebAppController.swift:2552 listens for an answer alone).
   * `unreadable`: it hands on {} for an answer it could not read (:2561).
   */
  trouble: "silent" | "unreadable" | null = null;
}
function cloudStorage(cloud: Cloud, { req_id, method, params }: Fields, say: Say): void {
  const { key, keys, value } = params as { key?: string; keys?: string[]; value?: string };
  if (cloud.trouble === "silent") return;
  if (cloud.trouble === "unreadable") return say("custom_method_invoked", { req_id, result: {} });
  const done = (result: unknown) => say("custom_method_invoked", { req_id, result });
  switch (method) {
    case "saveStorageValue":
      cloud.set(key!, value!);
      return done(true);
    case "getStorageValues":
      return done(Object.fromEntries(keys!.map((one) => [one, cloud.get(one) ?? ""])));
    case "deleteStorageValues":
      keys!.forEach((one) => cloud.delete(one));
      return done(true);
    case "getStorageKeys":
      return done([...cloud.keys()]);
  }
}

// iPhone

interface TelegramAccount {
  /** WebAppSecureStorage names every Keychain item after this. It is made once and kept in the account's own folder. */
  uuid: string;
  /** DeviceStorage. The same folder, which a logout deletes and a backup leaves out. */
  notes: Map<string, string>;
  face: { requested: boolean; granted: boolean; token: string | null };
}

export class IPhone implements Client {
  readonly platform = "ios";
  /** Stays through a logout and through deleting Telegram. Never leaves this phone. */
  readonly keychain = new Map<string, string>();
  private account: TelegramAccount | null = null;
  private logins = 0;
  /** What the person at the phone passes the prompt with. The key behind it is .userPresence, so both will do. */
  passesWith: "face" | "passcode" | null = "face";
  /**
   * What the person does with Telegram's sheet for an old storage. Closing it sends no answer at all: the close button and a
   * swipe only dismiss it (WebAppSecureStorageTransferScreen.swift:105, :353), and `completion(nil)` is never called.
   */
  sheet: "picks" | "closes" = "picks";
  /** Whether a read says that the item could come back. A client that does not is still asked. */
  givesTheSign = true;
  /** Face ID is set up and allowed for Telegram. Without it the app says no more than that (WebAppController.swift:2607). */
  hasFace = true;
  /** Items the Keychain has and does not open: any error but "not found" is answered like nothing there (WebAppController.swift:2039). */
  readonly shut = new Set<string>();

  cloud: Cloud;

  constructor(cloud = new Cloud()) {
    this.cloud = cloud;
    this.login();
  }

  /** The same person again, or somebody else with a cloud of their own. */
  login(cloud = this.cloud): void {
    this.cloud = cloud;
    this.logins += 1;
    this.account = { uuid: `${this.logins}000`, notes: new Map(), face: { requested: false, granted: false, token: null } };
  }

  /** By hand, by "Terminate all other sessions" on another device, or by deleting Telegram. AccountManager.swift:370 and :468. */
  logout(): void {
    this.account = null;
  }

  private prefix = (uuid: string): string => `WebBot${bot}U${uuid}Key_`;

  get hasSecret(): boolean {
    return this.account?.face.token != null;
  }

  receive(event: string, data: Fields, say: Say): void {
    const account = this.account!, req_id = data.req_id, key = String(data.key), item = this.prefix(account.uuid) + key;
    switch (event) {
      case "web_app_invoke_custom_method":
        return cloudStorage(this.cloud, data, say);
      case "web_app_secure_storage_save_key": {
        // Null takes the item away, text replaces it. 10 items.
        if (data.value === null) this.keychain.delete(item);
        else this.keychain.set(item, String(data.value));
        return say("secure_storage_key_saved", { req_id });
      }
      case "web_app_secure_storage_get_key": {
        if (this.shut.has(key)) return say("secure_storage_key_received", { req_id, value: null });
        const value = this.keychain.get(item);
        if (value !== undefined) return say("secure_storage_key_received", { req_id, value });
        // Spelled like this in WebAppController.swift:2034. The script reads `can_restore`.
        return say("secure_storage_key_received", this.givesTheSign && this.leftBehind(key).length > 0 ? { req_id, value: null, canRestore: true } : { req_id, value: null });
      }
      case "web_app_secure_storage_restore_key": {
        if ([...this.keychain.keys()].some((name) => name.startsWith(this.prefix(account.uuid)))) return say("secure_storage_failed", { req_id, error: "STORAGE_NOT_EMPTY" });
        const [found] = this.leftBehind(key);
        if (!found) return say("secure_storage_failed", { req_id, error: "RESTORE_UNAVAILABLE" });
        if (this.sheet === "closes") return;
        // The person picks the old account in Telegram's own sheet. All its items move over.
        for (const [name, value] of [...this.keychain]) {
          if (!name.startsWith(this.prefix(found))) continue;
          this.keychain.set(this.prefix(account.uuid) + name.slice(this.prefix(found).length), value);
          this.keychain.delete(name);
        }
        return say("secure_storage_key_restored", { req_id, value: this.keychain.get(item) ?? null });
      }
      // Every item of this login. It never says that one of them stayed (WebAppSecureStorage.swift, clearStorage).
      case "web_app_secure_storage_clear":
        for (const name of [...this.keychain.keys()]) if (name.startsWith(this.prefix(account.uuid))) this.keychain.delete(name);
        return say("secure_storage_cleared", { req_id });
      case "web_app_device_storage_save_key":
        if (data.value === null) account.notes.delete(key);
        else account.notes.set(key, String(data.value));
        return say("device_storage_key_saved", { req_id });
      case "web_app_device_storage_get_key":
        return say("device_storage_key_received", { req_id, value: account.notes.get(key) ?? null });
      case "web_app_biometry_get_info":
        return say("biometry_info_received", this.info(account));
      case "web_app_biometry_request_access":
        if (!account.face.requested) Object.assign(account.face, { requested: true, granted: true });
        return say("biometry_info_received", this.info(account));
      // An empty one takes it away, and that asks for no Face ID and no permission (:2825).
      case "web_app_biometry_update_token":
        account.face.token = data.token ? String(data.token) : null;
        return say("biometry_token_updated", { status: data.token ? "updated" : "removed" });
      case "web_app_biometry_request_auth":
        return this.passesWith && account.face.granted
          ? say("biometry_auth_requested", { status: "authorized", token: account.face.token ?? "" })
          : say("biometry_auth_requested", { status: "failed" });
    }
  }

  private info = ({ face }: TelegramAccount): Fields => !this.hasFace ? { available: false } : ({
    available: true, type: "face", access_requested: face.requested, access_granted: face.granted, token_saved: face.token !== null, device_id: "00",
  });

  /** Storages on this phone that belong to no account that is logged in. */
  private leftBehind(key: string): string[] {
    return [...this.keychain.keys()].flatMap((name) => {
      const found = /^WebBot\d+U(\d+)Key_(.*)$/.exec(name);
      return found && found[2] === key && found[1] !== this.account!.uuid ? [found[1]!] : [];
    });
  }
}

// Android

export class Android implements Client {
  readonly platform = "android";
  /** The app's private folder. The bot's secure items are one file, and which file is whose stands in another. */
  readonly files = new Map<string, string>();
  /**
   * How many of the next keystore calls fail. Android calls this "a transient error that prevented a key operation from being
   * created. Callers should try again" (BackendBusyException).
   */
  keystoreIsBusyFor = 0;
  /** Stops the app inside the write with this number, counting from now: the old file is cut to nothing, the new one not written yet. */
  stopInWrite: number | null = null;
  private readonly face = { requested: false, granted: false, token: "" };
  private readonly user = 42;
  private storageId = "";
  private made = 0;
  isStopped = false;
  readonly cloud: Cloud;

  constructor(cloud = new Cloud()) {
    this.cloud = cloud;
  }

  private keystore(): void {
    if (this.keystoreIsBusyFor > 0) {
      this.keystoreIsBusyFor -= 1;
      throw new Error("android.security.keystore.BackendBusyException");
    }
  }

  /** FileOutputStream: the file is empty from here until the write is through. */
  private overwrite(name: string, make: () => string): void {
    this.files.set(name, "");
    if (this.stopInWrite !== null && this.stopInWrite-- === 0) {
      this.isStopped = true;
      throw new Stopped();
    }
    this.files.set(name, make());
  }

  // BotStorage.java:435 and :457. One file for every bot and every account.
  readConfig(): Record<string, { user_id: number }> {
    try {
      return JSON.parse(this.files.get("secure_config.json")!) as Record<string, { user_id: number }>;
    } catch {
      return {};
    }
  }
  saveConfig(config: object): void {
    this.overwrite("secure_config.json", () => JSON.stringify(config));
  }

  // :129
  private file(secured: boolean): string {
    if (!secured) return `${this.user}_${bot}`;
    if (this.storageId === "") {
      const config = this.readConfig();
      this.storageId = Object.entries(config).find(([, one]) => one.user_id === this.user)?.[0] ?? "";
      if (this.storageId === "") {
        this.storageId = `storage-${(this.made += 1)}`;
        this.saveConfig({ ...config, [this.storageId]: { user_id: this.user } });
      }
    }
    return `${this.storageId}_${bot}_s`;
  }

  // :178
  private getBytes(file: string, secured: boolean): string {
    const bytes = this.files.get(file)!;
    if (!secured) return bytes;
    if (bytes === "") throw new Error("NegativeArraySizeException");
    try {
      this.keystore();
      return Buffer.from(bytes, "base64").toString();
    } catch {
      // :204, as it stands there: what could not be opened just now is replaced by nothing.
      this.setBytes(file, "{}", secured);
      throw new Error("UNKNOWN_ERROR");
    }
  }

  // :211
  private setBytes(file: string, bytes: string, secured: boolean): void {
    this.overwrite(file, () => {
      if (!secured) return bytes;
      this.keystore();
      return Buffer.from(bytes).toString("base64");
    });
  }

  // :234
  private getJSON(secured: boolean): Fields {
    const file = this.file(secured);
    if (!this.files.has(file)) return {};
    try {
      return JSON.parse(this.getBytes(file, secured)) as Fields;
    } catch (error) {
      if (error instanceof Stopped) throw error;
      return {};
    }
  }

  // :267. Android's JSONObject.optString gives the text "null" for a null, so "remove" keeps the word instead.
  private setKey(key: string, value: unknown, secured: boolean): void {
    const items = { ...this.getJSON(secured), [key]: String(value) };
    if (secured && Object.keys(items).length > 10) throw new Error("QUOTA_EXCEEDED");
    this.setBytes(this.file(secured), JSON.stringify(items), secured);
    if (secured) this.saveConfig(this.readConfig());
  }

  /** Telegram was closed and opened again. */
  restart(): void {
    this.storageId = "";
    this.stopInWrite = null;
    this.isStopped = false;
  }

  receive(event: string, data: Fields, say: Say): void {
    if (this.isStopped) return;
    if (event === "web_app_invoke_custom_method") return cloudStorage(this.cloud, data, say);
    const { req_id } = data, secured = event.includes("secure_storage"), store = secured ? "secure_storage" : "device_storage";
    // BotStorage.java, clear(): an empty object, and no names.
    if (event.endsWith("_storage_clear")) {
      this.setBytes(this.file(secured), "{}", secured);
      return say(`${store}_cleared`, { req_id });
    }
    if (event.endsWith("_storage_save_key")) {
      try {
        this.setKey(String(data.key), data.value, secured);
      } catch (error) {
        if (error instanceof Stopped) throw error;
        return say(`${store}_failed`, { req_id, error: (error as Error).message });
      }
      return say(`${store}_key_saved`, { req_id });
    }
    // :335. This model has one account, and it is logged in, so there is never another one's storage to offer.
    if (event.endsWith("_storage_restore_key")) return say(`${store}_failed`, { req_id, error: Object.keys(this.getJSON(true)).length > 0 ? "STORAGE_NOT_EMPTY" : "RESTORE_UNAVAILABLE" });
    // :298. optString again: nothing there is "", so "can_restore" is never reached.
    if (event.endsWith("_storage_get_key")) return say(`${store}_key_received`, { req_id, value: (this.getJSON(secured)[String(data.key)] as string | undefined) ?? "" });
    const info = { available: true, type: "unknown", access_requested: this.face.requested, access_granted: this.face.granted, token_saved: this.face.token !== "", device_id: "00" };
    switch (event) {
      case "web_app_biometry_get_info":
        return say("biometry_info_received", info);
      case "web_app_biometry_request_access":
        Object.assign(this.face, { requested: true, granted: true });
        return say("biometry_info_received", { ...info, access_requested: true, access_granted: true });
      case "web_app_biometry_update_token":
        if (!this.face.granted) return say("biometry_token_updated", { status: "failed" });
        this.face.token = String(data.token);
        return say("biometry_token_updated", { status: data.token ? "updated" : "removed" });
      case "web_app_biometry_request_auth":
        return say("biometry_auth_requested", { status: "authorized", token: this.face.token });
    }
  }
}

// The page

/** Something that takes every call and property the script makes on the page while it loads. */
const anything = (): unknown => new Proxy(function () {}, { get: (_, name) => (name === Symbol.toPrimitive ? () => "" : name === "length" ? 0 : anything()), apply: () => anything(), set: () => true });

interface WebStorageItem {
  setItem(key: string, value: string, done: (error: string | null) => void): void;
  getItem(key: string, done: (error: string | null, value: string | null) => void): void;
  restoreItem(key: string, done: (error: string | null, value: string | null) => void): void;
}

export interface Page {
  readonly phone: Phone;
  /** What anybody at the page's console can call, and all they need. */
  readonly telegram: { SecureStorage: WebStorageItem; BiometricManager: { authenticate(asked: object, done: (passed: boolean, token?: string) => void): void } };
  /** Everything that was written to the page's console. */
  readonly console: string[];
  /** What our own code sees as `window`. A finger on the page is an event there. */
  readonly window: EventTarget;
}

/** The scripts index.html loads before the app, in its order. Today that is the pinned telegram-web-app.js alone. */
const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const scripts = [...index.matchAll(/<script src="\/([^"]+)"/g)].map((found) => readFileSync(new URL(`../public/${found[1]!}`, import.meta.url), "utf8"));

/** Every kind of phone there is a model of, also one the app is closed on today. */
export const everywhere = ["ios", "android"];

/** Opens the Mini App in that client: what index.html loads from public/, and openPhone() on top of it. */
export async function openPage(client: Client, platforms?: readonly string[]): Promise<Page> {
  const said: string[] = [], kept = new Map<string, string>();
  const note = (...words: unknown[]) => void said.push(words.map((word) => (typeof word === "string" ? word : JSON.stringify(word))).join(" "));
  const page: Fields = {
    location: { hash: `#tgWebAppData=query_id%3D1&tgWebAppVersion=9.5&tgWebAppPlatform=${client.platform}` },
    sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) },
    document: anything(), navigator: { userAgent: "" }, console: { log: note, warn: note, error: note, info: note },
    setTimeout, clearTimeout, setInterval: () => 0, innerHeight: 800, innerWidth: 400, addEventListener: () => {}, removeEventListener: () => {},
  };
  page.window = page;
  page.parent = page;
  // WebAppWebView.swift:307 calls the one, BotWebViewContainer.java:1245 the other.
  const view = () => (client.platform === "ios" ? (page.TelegramGameProxy as { receiveEvent: Say }) : (page.Telegram as { WebView: { receiveEvent: Say } }).WebView);
  page.TelegramWebviewProxy = {
    postEvent: (event: string, data: string) => {
      const asked = JSON.parse(data) as Fields | "";
      // The answer comes later and as data, the way evaluateJavaScript brings it. A stopped app says nothing more.
      setImmediate(() => {
        try {
          client.receive(event, asked === "" ? {} : asked, (name, answer) => view().receiveEvent(name, JSON.parse(JSON.stringify(answer)) as Fields));
        } catch (error) {
          if (!(error instanceof Stopped)) throw error;
        }
      });
    },
  };
  vm.createContext(page);
  for (const script of scripts) vm.runInContext(script, page);
  const web = (page.Telegram as { WebApp: never }).WebApp, seen = Object.assign(new EventTarget(), { Telegram: page.Telegram, TelegramGameProxy: page.TelegramGameProxy });
  const before = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = seen;
  try {
    return { phone: (await openPhone(platforms))!, telegram: web, console: said, window: seen };
  } finally {
    (globalThis as { window?: unknown }).window = before;
  }
}
