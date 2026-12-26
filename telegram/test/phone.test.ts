import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPhone, prompt } from "../src/telegram/phone";

/** A Telegram that puts its question up and never says what came of it. Nobody may wait for that for ever. */
const touch = () => window.dispatchEvent(new Event("pointerdown"));
let lock: Record<"authenticate" | "requestAccess" | "updateBiometricToken", ReturnType<typeof vi.fn>> & { isAccessGranted: boolean };
let posted: string[];
beforeEach(() => {
  vi.useFakeTimers();
  posted = [];
  lock = { isInited: true, isBiometricAvailable: true, biometricType: "face", isAccessGranted: true, isBiometricTokenSaved: true, authenticate: vi.fn(), requestAccess: vi.fn(), updateBiometricToken: vi.fn() } as never;
  const answers = (_: string, done: (error: null, value: null) => void) => done(null, null);
  const WebApp = { initData: "x", platform: "ios", isVersionAtLeast: () => true, BiometricManager: lock, SecureStorage: { getItem: answers }, DeviceStorage: {}, CloudStorage: {} };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { Telegram: { WebApp, WebView: { receiveEvent: () => undefined, postEvent: (name: string) => void posted.push(name) } } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** What it came to, or `waiting`. */
function watch<T>(work: Promise<T>): () => T | "waiting" {
  let answer: T | "waiting" = "waiting";
  void work.then((value) => (answer = value));
  return () => answer;
}

describe("Telegram for Mac", () => {
  const onMac = async (type: string) => {
    Object.assign(window.Telegram!.WebApp!, { platform: "macos" });
    Object.assign(lock, { biometricType: type });
    return (await openPhone())!;
  };
  it("keeps a key, and is a place where the 12 words never show", async () => {
    const phone = await onMac("finger");
    expect([phone.secrets !== null, phone.showsWords, phone.face.name, await phone.face.isAvailable()]).toEqual([true, false, "Touch ID", true]);
    Object.assign(window.Telegram!.WebApp!, { platform: "ios" });
    expect((await openPhone())!.showsWords).toBe(true);
  });
  it("has no Touch ID where it names none, though its script takes the word 'false' for a yes", async () => {
    const { face } = await onMac("unknown");
    expect([await face.isAvailable(), await face.write("secret", "x")]).toEqual([false, false]);
    expect(lock.updateBiometricToken).not.toHaveBeenCalled();
  });
});

describe("a question that is never answered comes to an end", () => {
  it("the Face ID prompt after two minutes, and no touch before that makes it look refused", async () => {
    const { face } = (await openPhone())!, said = watch(face.read("Send 10 USDC"));
    expect(prompt.isUp).toBe(true);
    await vi.advanceTimersByTimeAsync(119_000);
    touch();
    await vi.advanceTimersByTimeAsync(0);
    expect([said(), prompt.isUp]).toEqual(["waiting", true]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([said(), prompt.isUp]).toEqual([null, false]);
  });

  it("and one that is answered is over at once, also when Telegram's script throws", async () => {
    const { face } = (await openPhone())!;
    lock.authenticate.mockImplementationOnce((_: object, done: (passed: boolean, token: string) => void) => done(true, "secret"));
    expect([await face.read("x"), prompt.isUp]).toEqual(["secret", false]);
    lock.authenticate.mockImplementationOnce(() => {
      throw new Error("WebAppBiometricManagerAuthenticationRequested");
    });
    expect([await face.read("x"), prompt.isUp]).toEqual([null, false]);
  });

  it("keeping the secret after eight seconds", async () => {
    const { face } = (await openPhone())!, said = watch(face.write("secret", "x"));
    await vi.advanceTimersByTimeAsync(7_900);
    expect(said()).toBe("waiting");
    await vi.advanceTimersByTimeAsync(200);
    expect(said()).toBe(false);
  });

  it("'Allow Face ID?' with a finger on the page, or after a minute. Telegram's script is then free to ask again", async () => {
    lock.isAccessGranted = false;
    const { face } = (await openPhone())!, closed = watch(face.write("secret", "x"));
    // The tap that asked is no answer.
    touch();
    await vi.advanceTimersByTimeAsync(1_100);
    expect([closed(), posted]).toEqual(["waiting", []]);
    touch();
    await vi.advanceTimersByTimeAsync(0);
    expect([closed(), posted]).toEqual([false, ["web_app_biometry_get_info"]]);
    const left = watch(face.write("secret", "x"));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(left()).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_100);
    expect(left()).toBe(false);
    expect(lock.updateBiometricToken).not.toHaveBeenCalled();
  });
});
