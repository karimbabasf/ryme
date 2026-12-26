import { beforeEach, expect, it, vi } from "vitest";
import { makeLocks } from "../src/engine/locks";
import { addressOf } from "../src/engine/ton-message";
import { Vault } from "../src/engine/vault";
import { PretendNetwork } from "./pretend-network";
import { PretendPhone } from "./pretend-phone";
import { byPassword, password, phraseWords } from "./support";

// The word list is fetched after the app. Here it does not come until somebody says so.
const net = vi.hoisted(() => ({ isDown: false }));
vi.mock("../src/engine/word-list", async (real) => {
  const { wordList } = await real<typeof import("../src/engine/word-list")>();
  return { wordList: () => (net.isDown ? Promise.reject(new TypeError("Failed to fetch dynamically imported module")) : wordList()) };
});

const noAnswer = expect.objectContaining({ trouble: { kind: "noAnswer" } });
let phone: PretendPhone, vault: Vault;
beforeEach(() => {
  net.isDown = false;
  phone = new PretendPhone();
  const clock = new PretendNetwork().clock;
  vault = new Vault({ phone, secrets: phone.secrets, clock, locks: makeLocks(navigator.locks), time: async () => clock.now(), tonAddress: async (key) => addressOf(key), hardness: { N: 2, r: 8, p: 1 } });
});

it("without the word list nothing is made, and nothing of the phone is touched", async () => {
  net.isDown = true;
  await expect(vault.create(password)).rejects.toThrow(noAnswer);
  await expect(vault.restore(phraseWords, password)).rejects.toThrow(noAnswer);
  expect([phone.secrets.items.size, phone.face.token]).toEqual([0, null]);
});

it("without the word list a face still opens, and a right password is no wrong one", async () => {
  const { id } = await vault.create(password), before = JSON.stringify([...phone.secrets.items, ...phone.notes.items]);
  net.isDown = true;
  await vault.check(id, { kind: "face", reason: "Test" });
  for (let turn = 0; turn < 4; turn += 1) {
    await expect(vault.check(id, byPassword())).rejects.toThrow(noAnswer);
    await expect(vault.words(id, password)).rejects.toThrow(noAnswer);
    await expect(vault.enrolFace(id, password)).rejects.toThrow(noAnswer);
    await expect(vault.checkWords(id, phraseWords)).rejects.toThrow(noAnswer);
  }
  expect(JSON.stringify([...phone.secrets.items, ...phone.notes.items])).toBe(before);
  // It comes with the next try, and no wait has started meanwhile.
  net.isDown = false;
  await vault.check(id, byPassword());
  // Whoever leaves needs no words.
  net.isDown = true;
  expect(await vault.erase(id, password)).toBe(true);
});
