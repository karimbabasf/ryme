import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64, hex } from "@scure/base";
import { describe, expect, test } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { tryParse } from "../src/engine/json";
import { openKeys, readWords } from "../src/engine/keys";
import { keptPass, linkText, makePass, readPass } from "../src/engine/points-key";
import type { Vault, VaultState } from "../src/engine/vault";
import { PretendNetwork } from "./pretend-network";
import { PretendPhone } from "./pretend-phone";
import { password, phraseWords, sampleEntropy, sampleKeys } from "./support";

const utf8 = (text: string) => new TextEncoder().encode(text);
const standard = readWords(Array.from({ length: 12 }, (_, at) => (at < 11 ? "abandon" : "about")), wordlist) as Uint8Array;
const pass = () => makePass(sampleEntropy(), wordlist);

const isSigned = (signature: string, text: Uint8Array, key: Uint8Array) => ed25519.verify(base64.decode(signature), text, key, { zip215: false });

describe("the points key", () => {
  // Another key here is another key on the server, and every wallet's points are gone.
  test("is the one the iPhone makes from the same words", () => {
    const wanted = readFileSync(new URL("../../server/tests/fixtures/points-key.txt", import.meta.url), "utf8").trim();
    expect(wanted).toHaveLength(64);
    expect(makePass(standard, wordlist).key.name).toBe(wanted);
    expect(makePass(standard, wordlist).key.name).toBe(makePass(standard.slice(), wordlist).key.name);
    expect(pass().key.name).not.toBe(wanted);
  });

  test("is no key of the wallet, and no step on the way to one", () => {
    const { near, ton } = sampleKeys(), { key, wallet } = pass();
    expect(wallet).toBe(near.hex);
    expect([near.hex, ton.hex]).not.toContain(key.name);
    expect(hex.encode(base64.decode(key.kept))).not.toBe(hex.encode(sampleEntropy()));
  });

  test("signs requests and nothing else", () => {
    const { key } = pass(), body = utf8('{"code":"abc"}'), signature = key.sign("/points/claim", body), name = hex.decode(key.name);
    const text = (path: string, of: Uint8Array) => utf8(`Ryme points request\n${path}\n${hex.encode(sha256(of))}`);
    expect(isSigned(signature, text("/points/claim", body), name)).toBe(true);
    expect(isSigned(signature, text("/points/hello", body), name)).toBe(false);
    expect(isSigned(signature, text("/points/claim", utf8("{}")), name)).toBe(false);
  });

  test("the chats are locked with what comes of it, the same for the same words, and nobody can read that key", async () => {
    const one = await pass().key.chatKey(), same = await pass().key.chatKey(), other = await makePass(standard, wordlist).key.chatKey();
    const iv = new Uint8Array(12), box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, one, utf8("hi"));
    expect(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, same, box))).toBe("hi");
    await expect(crypto.subtle.decrypt({ name: "AES-GCM", iv }, other, box)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("raw", one)).rejects.toThrow();
  });
});

describe("the link between the two keys", () => {
  test("is signed by the wallet and says both names", () => {
    const { wallet, key, link } = pass(), text = linkText(wallet, key.name);
    expect(isSigned(link, utf8(text), hex.decode(wallet))).toBe(true);
    expect(text).toContain(`Wallet: ${wallet}\n`);
    expect(text).toContain(`Points key: ${key.name}\n`);
  });

  // intents.near takes JSON that starts with a brace, and a hash of 32 bytes in every other form it knows. A NEAR transaction, TON and TON Connect sign 32 bytes too.
  test("can't be taken for a payment", () => {
    for (const [wallet, key] of [[pass().wallet, pass().key.name], ["{", "}"], ["", ""], ["0".repeat(64), "0".repeat(64)]] as const) {
      const text = linkText(wallet, key), raw = utf8(text);
      expect(tryParse(text)).toBeUndefined();
      expect(text.startsWith("Ryme points\n")).toBe(true);
      expect(raw.length).toBeGreaterThan(32);
      // The last 32 bytes are ours and not his who picks the names: that is where a hash would be.
      expect(text.endsWith("It only counts points. This text can't move any money.\n")).toBe(true);
    }
  });

  test("is the only thing the wallet key signs for points", () => {
    const { near } = openKeys(sampleEntropy(), wordlist), { wallet, key, link } = pass();
    expect(base64.encode(near.sign(utf8(linkText(wallet, key.name))))).toBe(link);
    expect(base58.encode(hex.decode(wallet))).toBe(base58.encode(near.publicKey));
  });
});

describe("the pass", () => {
  test("comes back as it was, and what is no key is none", () => {
    const made = pass(), kept = keptPass(sampleEntropy(), wordlist);
    expect(readPass(JSON.parse(JSON.stringify(kept)) as typeof kept, made.wallet)).toEqual(made);
    for (const broken of [{ ...kept, secret: "AAAA" }, { ...kept, secret: "?" }, { ...kept, link: 5 as never }]) expect(readPass(broken, made.wallet)).toBeNull();
  });

  const account = (state: VaultState) => (state.kind === "ready" ? state.account.id : "");
  type Kept = { points?: unknown; turn: number; face: { box: string } };
  const slot = (phone: PretendPhone) => {
    const [[name, text]] = [...phone.secrets.items] as [[string, string]];
    expect(phone.secrets.items.size).toBe(1);
    return { name, record: JSON.parse(text) as Kept };
  };
  async function start(phone = new PretendPhone()) {
    const app = new PretendNetwork().app(phone);
    return { ...app, id: account(await app.vault.state()) };
  }
  /** A wallet with the sample's words, and one from before the app learned to count points. */
  async function made(phone = new PretendPhone()) {
    const { vault } = await start(phone);
    await vault.restore(phraseWords, password);
    return start(phone);
  }
  async function older(phone = new PretendPhone(), points?: unknown) {
    await made(phone);
    const { name, record } = slot(phone);
    phone.secrets.items.set(name, JSON.stringify({ ...record, points }));
    return start(phone);
  }
  const name = async (vault: Vault, id: string) => (await vault.points(id))?.key.name ?? null;

  test("is written in the same step as the wallet, and opens without a face", async () => {
    const phone = new PretendPhone(), { vault, id } = await made(phone), asked = phone.face.reasons.length;
    expect(slot(phone).record).toMatchObject({ turn: 1, points: keptPass(sampleEntropy(), wordlist) });
    expect(await name(vault, id)).toBe(pass().key.name);
    expect(phone.face.reasons).toHaveLength(asked);
    const other = await start(), { id: fresh } = await other.vault.create(password);
    expect((await other.vault.points(fresh))?.wallet).toBe(fresh);
  });

  test("a face can't make it, and the first password does", async () => {
    for (const open of [
      (vault: Vault, id: string) => vault.check(id, { kind: "password", password }),
      (vault: Vault, id: string) => vault.words(id, password),
      (vault: Vault, id: string) => vault.setPassword(id, "another good one", password),
      (vault: Vault, id: string) => vault.enrolFace(id, password),
      (vault: Vault) => vault.restore(phraseWords, "another good one"),
    ]) {
      const { vault, id, phone } = await older();
      await vault.check(id, { kind: "face", reason: "Test" });
      expect(await name(vault, id)).toBeNull();
      // Nothing new lies behind the face: two signing keys, and no word of the seed phrase.
      expect(base64.decode(slot(phone).record.face.box)).toHaveLength(64 + 16);
      await open(vault, id);
      expect(await name(vault, id)).toBe(pass().key.name);
      expect(slot(phone).record.turn).toBe(2);
      await vault.check(id, { kind: "face", reason: "Test" });
    }
  });

  test("a phone that can't keep it does not stand in the way of the wallet", async () => {
    const { vault, id, phone } = await older(), { set } = phone.secrets;
    phone.secrets.set = () => Promise.reject(new Error("UNKNOWN_ERROR"));
    await vault.check(id, { kind: "password", password });
    expect(await name(vault, id)).toBeNull();
    phone.secrets.set = set;
    await vault.check(id, { kind: "password", password });
    expect(await name(vault, id)).toBe(pass().key.name);
  });

  test("a kill while it is written loses nothing", async () => {
    for (const kill of [{ before: 0 }, { before: 1 }, { before: 2 }, { before: 3 }, { before: 4 }, { after: 3 }, { after: 4 }, { after: 5 }]) {
      const { vault, id, phone } = await older();
      await vault.check(id, { kind: "password", password }).then(() => phone.secrets.arm(kill));
      await vault.points(id).catch(() => undefined);
      phone.secrets.arm();
      const again = await start(phone);
      expect(again.id, JSON.stringify(kill)).toBe(id);
      await again.vault.check(id, { kind: "password", password });
      expect(await name(again.vault, id), JSON.stringify(kill)).toBe(pass().key.name);
    }
  });

  test("is put into the record as it is when it gets there, and never brings an old password back", async () => {
    const { vault, id } = await older(), next = "another good one";
    // The pass is still being made while the password changes.
    await vault.check(id, { kind: "password", password });
    await vault.setPassword(id, next, password);
    expect(await name(vault, id)).toBe(pass().key.name);
    await vault.check(id, { kind: "password", password: next });
    await expect(vault.check(id, { kind: "password", password })).rejects.toMatchObject({ trouble: { kind: "wrongPassword" } });
  });

  test("one that is damaged is none, and takes the wallet nothing", async () => {
    for (const points of [{ secret: "?", link: "" }, { secret: 5 }]) {
      const { vault, id } = await older(undefined, points);
      expect(await name(vault, id)).toBeNull();
      await vault.check(id, { kind: "password", password });
    }
  });

  test("goes with a log out, and one that is late is not written after it", async () => {
    const { vault, id, phone } = await older(), other = new PretendNetwork().app(phone);
    await vault.check(id, { kind: "password", password });
    await other.vault.erase(id, password);
    await expect(vault.points(id)).rejects.toMatchObject({ trouble: { kind: "noWallet" } });
    expect([...phone.secrets.items]).toEqual([]);
  });

  test("comes back with the key that an earlier login left in the phone", async () => {
    const phone = new PretendPhone(), { id } = await made(phone);
    phone.secrets.logout();
    const { vault } = new PretendNetwork().app(phone);
    expect((await vault.state()).kind).toBe("leftBehind");
    await vault.bringBack();
    expect(account(await vault.state())).toBe(id);
    expect(await name(vault, id)).toBe(pass().key.name);
  });

  // The notes are no place for a key: whoever gets at them would read the chats.
  test("is not in the second record that some phones keep among their notes", async () => {
    const phone = new PretendPhone();
    phone.losesSecrets = true;
    await made(phone);
    expect([...phone.notes.items.values()].join()).not.toContain(keptPass(sampleEntropy(), wordlist).secret);
    expect(phone.notes.items.has("ryme.spare")).toBe(true);
  });
});
