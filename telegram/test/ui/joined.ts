import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";

const root = new URL("../..", import.meta.url).pathname;

/** The app as it ships: a normal build, served with the headers of vercel.json. */
export interface Shipped {
  readonly url: string;
  readonly folder: string;
  close(): void;
}

/** Vite runs one build of a project at a time, and more than one file in here needs one. The next waits its turn. */
async function buildInto(folder: string): Promise<void> {
  for (let left = 60; ; left -= 1) {
    try {
      execFileSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--outDir", folder, "--logLevel", "error"], { cwd: root, env: { ...process.env, NODE_ENV: "production", VITE_SAMPLE: "" }, stdio: "pipe" });
      return;
    } catch (error) {
      if (left === 0 || !String(error).includes("Found another Vite build process")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

export async function ship(): Promise<Shipped> {
  const folder = mkdtempSync(join(tmpdir(), "ryme-app-"));
  await buildInto(folder);
  const rules = (JSON.parse(readFileSync(join(root, "vercel.json"), "utf8")) as { headers: { source: string; headers: { key: string; value: string }[] }[] }).headers;
  const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".webp": "image/webp" };
  const server: Server = createServer((asked, answer) => {
    const path = new URL(asked.url!, "http://here").pathname;
    for (const { source, headers } of rules) if (new RegExp(`^${source}$`).test(path)) for (const { key, value } of headers) if (key !== "Strict-Transport-Security") answer.setHeader(key, value);
    try {
      const file = readFileSync(join(folder, path === "/" ? "index.html" : path));
      answer.setHeader("Content-Type", types[extname(path === "/" ? "index.html" : path)] ?? "application/octet-stream");
      answer.end(file);
    } catch {
      answer.statusCode = 404;
      answer.end();
    }
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    folder,
    close: () => {
      server.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

type Reply = [event: string, data: object];

/**
 * The Telegram app around the page: its Keychain, its notes and its Face ID. It talks to the real telegram-web-app.js in
 * the real protocol, and it is kept here, outside the browser, so a page that is closed and opened again finds it as it was.
 */
export class PretendTelegram {
  readonly secrets = new Map<string, string>();
  readonly notes = new Map<string, string>();
  /** What the Telegram account remembers on every phone. */
  readonly cloud = new Map<string, string>();
  /** Items of an earlier login on this phone, and whether the person lets Telegram hand them over. */
  readonly old = new Map<string, string>();
  closesSheet = false;
  isCloudSilent = false;
  token = "";
  hasFace = true;
  isAllowed = false;
  saysYes = true;
  /** What every ask of the safe place is answered with. `silent` is no answer at all. */
  trouble: "UNSUPPORTED" | "UNKNOWN_ERROR" | "silent" | null = null;
  /** iPhone without a passcode: a read finds nothing, a write fails. */
  hasPasscode = true;
  version = "9.1";
  platform = "ios";
  readonly asked: string[] = [];
  /** Everything the page wrote to its console. */
  readonly heard: string[] = [];

  logout(): void {
    for (const [key, value] of this.secrets) this.old.set(key, value);
    this.secrets.clear();
    this.notes.clear();
    this.token = "";
    this.isAllowed = false;
  }

  answer(type: string, data: { req_id?: string; key?: string; value?: string | null; token?: string; method?: string; params?: { key?: string; keys?: string[]; value?: string } }): Reply[] {
    this.asked.push(type);
    const { req_id, key = "", value } = data, info: Reply = ["biometry_info_received", { available: this.hasFace, type: "face", access_requested: this.isAllowed, access_granted: this.isAllowed, token_saved: this.token !== "", device_id: "here" }];
    const keep = (name: "secure" | "device", items: Map<string, string>): Reply[] => {
      if (type.endsWith("get_key")) return [[`${name}_storage_key_received`, { req_id, value: items.get(key) ?? null, ...(name === "secure" && !items.has(key) && this.old.has(key) ? { canRestore: true } : {}) }]];
      if (type.endsWith("_clear")) {
        items.clear();
        return [[`${name}_storage_cleared`, { req_id }]];
      }
      if (type.endsWith("restore_key")) {
        if (this.closesSheet) return [];
        if (!this.old.has(key)) return [["secure_storage_failed", { req_id, error: "RESTORE_UNAVAILABLE" }]];
        this.old.forEach((kept, at) => items.set(at, kept));
        this.old.clear();
        return [["secure_storage_key_restored", { req_id, value: items.get(key) }]];
      }
      if (value === null || value === undefined) items.delete(key);
      else items.set(key, value);
      return [[`${name}_storage_key_saved`, { req_id }]];
    };
    if (type.startsWith("web_app_secure_storage")) {
      if (this.trouble === "silent") return [];
      if (this.trouble) return [["secure_storage_failed", { req_id, error: this.trouble }]];
      if (!this.hasPasscode && type.endsWith("save_key")) return [["secure_storage_failed", { req_id, error: "UNKNOWN_ERROR" }]];
      return keep("secure", this.secrets);
    }
    if (type.startsWith("web_app_device_storage")) return keep("device", this.notes);
    if (type === "web_app_invoke_custom_method") {
      // Without a network the iPhone says nothing at all.
      if (this.isCloudSilent) return [];
      if (data.method === "saveStorageValue") this.cloud.set(data.params!.key!, data.params!.value!);
      if (data.method === "deleteStorageValues") data.params!.keys!.forEach((one) => this.cloud.delete(one));
      return [["custom_method_invoked", { req_id, result: data.method === "getStorageKeys" ? [...this.cloud.keys()] : true }]];
    }
    switch (type) {
      case "web_app_biometry_get_info":
        return [info];
      case "web_app_biometry_request_access":
        this.isAllowed = this.saysYes;
        return [["biometry_info_received", { ...info[1], access_requested: true, access_granted: this.isAllowed }]];
      case "web_app_biometry_update_token":
        this.token = data.token ?? "";
        return [["biometry_token_updated", { status: this.token ? "updated" : "removed" }]];
      case "web_app_biometry_request_auth":
        return [["biometry_auth_requested", this.saysYes && this.token ? { status: "authorized", token: this.token } : { status: "failed" }]];
      default:
        return [];
    }
  }

  /** The app, opened in this Telegram. `said` gets everything a person should never see. */
  async open(browser: Browser, url: string, said: string[] = []): Promise<{ page: Page; context: BrowserContext }> {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), page = await context.newPage();
    await page.exposeFunction("__native", (type: string, data: string) => this.answer(type, (JSON.parse(data) as object | null) ?? {}));
    await page.addInitScript(() => {
      const native = window as unknown as { __native: (type: string, data: string) => Promise<Reply[]>; TelegramGameProxy: { receiveEvent: (event: string, data: object) => void }; TelegramWebviewProxy: object };
      native.TelegramWebviewProxy = {
        postEvent: (type: string, data: string) => void native.__native(type, data || "{}").then((replies) => replies.forEach(([event, what]) => native.TelegramGameProxy.receiveEvent(event, what))),
      };
    });
    page.on("console", (message) => void this.heard.push(message.text()));
    page.on("console", (message) => ["error", "warning"].includes(message.type()) && said.push(message.text()));
    page.on("pageerror", (error) => said.push(String(error)));
    page.setDefaultTimeout(15_000);
    await this.go(page, url);
    return { page, context };
  }

  go(page: Page, url: string): Promise<unknown> {
    const start = new URLSearchParams({ tgWebAppData: "query_id=pretend&auth_date=1&hash=0", tgWebAppVersion: this.version, tgWebAppPlatform: this.platform });
    return page.goto(`${url}#${start}`);
  }

  /** Telegram puts the app aside, or brings it back. */
  static show(page: Page, isVisible: boolean): Promise<void> {
    return page.evaluate((is_visible) => (window as unknown as { Telegram: { WebView: { receiveEvent: (event: string, data: object) => void } } }).Telegram.WebView.receiveEvent("visibility_changed", { is_visible }), isVisible);
  }
}
