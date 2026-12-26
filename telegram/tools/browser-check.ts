// Runs inside a real browser, from the built bundle and under the live CSP. tools/check-bundle.mjs starts it.
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { build } from "../src/engine/build";
import { realClock } from "../src/engine/clock";
import { coin, gramAsset } from "../src/engine/coins";
import { NoAnswer, realHttp } from "../src/engine/http";
import { openKeys } from "../src/engine/keys";
import { makeLocks } from "../src/engine/locks";
import { signNearDeposit } from "../src/engine/near-transaction";
import { nodes } from "../src/engine/near-rpc";
import { OneClick, Refused } from "../src/engine/one-click";
import { MoveStore } from "../src/engine/store";
import { Toncenter } from "../src/engine/toncenter";
import type { Phone, Store } from "../src/telegram/phone";
import { sampleSecrets } from "./browser-sample";

const base = new Promise<IDBDatabase>((resolve, reject) => {
  const asked = indexedDB.open("phone", 1);
  asked.onupgradeneeded = () => asked.result.createObjectStore("items");
  asked.onsuccess = () => resolve(asked.result);
  asked.onerror = () => reject(asked.error);
});
async function ask<T>(mode: IDBTransactionMode, work: (items: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const turn = (await base).transaction("items", mode), asked = work(turn.objectStore("items"));
  return new Promise((resolve, reject) => {
    turn.oncomplete = () => resolve(asked.result);
    turn.onerror = () => reject(turn.error);
  });
}
/**
 * A phone whose two stores outlive the page, so that a second page is a second copy of the app. Not localStorage: two pages
 * of WebKit can read different things from it for a moment, and Telegram's own storage is one place for both.
 */
const kept = (name: string): Store => ({
  get: async (key) => ((await ask("readonly", (items) => items.get(`${name}.${key}`))) as string | undefined) ?? null,
  set: async (key, value) => void (await ask("readwrite", (items) => items.put(value, `${name}.${key}`))),
  remove: async (key) => void (await ask("readwrite", (items) => items.delete(`${name}.${key}`))),
});
const phone: Phone = {
  secrets: { ...kept("secrets"), isLeftBehind: async () => false, bringBack: async () => "nothing", clear: async () => undefined },
  losesSecrets: false, showsWords: true,
  messages: { want: () => undefined, backUp: () => undefined, pointsFullAt: () => undefined },
  notes: kept("notes"),
  flag: { isUp: async () => false, raise: async () => undefined, lower: async () => undefined },
  face: { name: "Face ID", isAvailable: async () => true, isKept: async () => true, read: () => kept("face").get("token"), write: async (secret) => (await kept("face").set("token", secret), true), forget: async () => true },
};

const app = build({ phone, http: () => Promise.reject(new NoAnswer()), clock: realClock, locks: makeLocks(navigator.locks) });
const timed = async (work: () => unknown) => {
  const start = performance.now();
  await work();
  return Math.round(performance.now() - start);
};

Object.assign(globalThis, {
  engine: {
    hasBuffer: () => "Buffer" in globalThis,
    async door() {
      return app.service.open();
    },
    async restore() {
      const { words, password, orders } = sampleSecrets;
      const times = { restore: await timed(() => app.service.restore(words, password)) };
      const near = await app.vault.withKeys(app.wallet.account.id, { kind: "face", reason: "x" }, async (keys) => keys.near.hex);
      const lib = await import("../src/engine/ton-message"), keys = openKeys(sampleSecrets.entropy(), wordlist);
      const digest = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const signed = [];
      for (const order of orders) signed.push(await digest((await lib.signOrder(order, keys.ton)).boc));
      const deposit = signNearDeposit({ plain: 5n, wrapped: 0n, needsRegistration: true }, keys.near.hex, 42n, new Uint8Array(32).fill(7), keys.near);
      return {
        near,
        ton: (await app.service.deposit("GRAM", { id: "ton", name: "TON", canSend: true, takesComment: true })).address,
        signed,
        nearHash: deposit.hash,
        words: (await app.service.backupWords(password)).join(" ") === words.join(" "),
        times: { ...times, password: await timed(() => app.service.unlock({ kind: "password", password })), face: await timed(() => app.service.unlock({ kind: "face" })), keys: await timed(() => openKeys(sampleSecrets.entropy(), wordlist)) },
      };
    },
    /** Two pages add moves to one book at the same time. Without a lock across pages some would be lost. */
    async write(count: number, hasLocks: boolean) {
      const id = (await app.vault.state()) as { account: { id: string } }, money = { symbol: "USDC", amount: { units: 1n, scale: 6 } };
      const book = hasLocks ? app.store : new MoveStore(phone.notes, makeLocks(undefined), realClock);
      for (let index = 0; index < count; index += 1) {
        await book.add({ id: crypto.randomUUID(), account: id.account.id, kind: "swap", date: 1, out: money, into: money, legs: [{ address: "x", out: money.amount, deadline: 1, state: "done" }] });
      }
    },
    /** The real services, asked from a page: what CORS and the CSP let through. The wallet is the empty one made above. */
    async live() {
      const real = build({ phone, http: realHttp, clock: realClock, locks: makeLocks(navigator.locks) }), start = performance.now();
      await real.service.open();
      const { coins } = await real.service.snapshot(), took = Math.round(performance.now() - start), center = new Toncenter(realHttp, realClock);
      const chart = await real.service.chart("GRAM", "1D"), tip = await center.tip();
      const me = (await real.service.deposit("NEAR", { id: "near", name: "NEAR", canSend: true, takesComment: false })).address, ton = (await real.service.deposit("GRAM", { id: "ton", name: "TON", canSend: true, takesComment: true })).address;
      const oneClick = new OneClick({ http: realHttp, clock: realClock });
      const quote = (into: string, recipient: string, to: "INTENTS" | "DESTINATION_CHAIN") =>
        oneClick.quote({ dry: true, kind: "EXACT_INPUT", origin: coin("USDC")!.receives, destination: into, units: 5_000_000n, slippage: 50, from: "INTENTS", recipient, to, refundTo: me, refund: "INTENTS", needsMemo: false, deadline: Date.now() + 600_000 });
      const ether = await quote(coin("ETH")!.receives, me, "INTENTS");
      // 1Click closes its way to TON at times. Then GRAM has no price in the app either, and that is its answer, not ours.
      const gram = await quote(gramAsset, ton, "DESTINATION_CHAIN").then(({ unitsOut }) => Number(unitsOut) / 1e9, (error: unknown) => {
        if (error instanceof Refused) return error.words;
        throw error;
      });
      // Each of the two NEAR nodes by itself: in everyday use the second is never heard of.
      const nearNodes = await Promise.all(
        nodes.map(async (node) => {
          const answer = await realHttp({ url: node, method: "POST", body: '{"jsonrpc":"2.0","id":"1","method":"block","params":{"finality":"final"}}', timeout: 10_000 }).catch(() => null);
          return answer?.status === 200 && new TextDecoder().decode(answer.body).includes("timestamp_nanosec");
        }),
      );
      return { nearNodes, coins: coins.length, prices: coins.filter((one) => one.price !== null).length, took, chart: chart.length, lag: Date.now() / 1000 - tip, ether: Number(ether.unitsOut) / 1e18, gram };
    },
    async moves() {
      const id = (await app.vault.state()) as { account: { id: string } };
      return (await app.store.all(id.account.id)).length;
    },
  },
});
