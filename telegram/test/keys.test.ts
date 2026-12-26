import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, hex } from "@scure/base";
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { initWasm, type WalletCore } from "@trustwallet/wallet-core";
import { beforeAll, describe, expect, it } from "vitest";
import { readTon } from "../src/engine/addresses";
import { nearText, openKeys, phraseBytes, readWords, showWords } from "../src/engine/keys";
import { addressOf } from "../src/engine/ton-message";
import { fixtureText, phrase, sampleKeys } from "./support";

let core: WalletCore;
beforeAll(async () => {
  core = await initWasm();
});

/** What the reference makes of the same words: the NEAR account, the TON key and the TON address. */
function reference(words: string) {
  const wallet = core.HDWallet.createWithMnemonic(words, "")!;
  const near = wallet.getKeyForCoin(core.CoinType.near)!, ton = wallet.getKeyForCoin(core.CoinType.ton)!;
  const nearKey = near.getPublicKeyEd25519(), tonKey = ton.getPublicKeyEd25519();
  const made = { near: hex.encode(nearKey.data()), ton: hex.encode(tonKey.data()), address: wallet.getAddressForCoin(core.CoinType.ton)! };
  for (const one of [wallet, near, ton, nearKey, tonKey]) one.delete();
  return made;
}

describe("the 12 words", () => {
  it("are the 24 English vectors BIP39 points to", () => {
    const vectors = JSON.parse(fixtureText("bip39-vectors")) as { entropy: string; words: string; seed: string }[];
    expect(vectors).toHaveLength(24);
    for (const { entropy, words } of vectors) {
      expect(showWords(hex.decode(entropy), wordlist).join(" ")).toBe(words);
      expect(hex.encode(readWords(words.split(" "), wordlist) as Uint8Array)).toBe(entropy);
      expect(new TextDecoder().decode(phraseBytes(hex.decode(entropy), wordlist))).toBe(words);
    }
  });

  /** near-seed-phrase's own test: other NEAR wallets open the same account from these words. */
  it("open the same account in other NEAR wallets", () => {
    const { near } = sampleKeys();
    expect(nearText(near.publicKey)).toBe("ed25519:r4yuiZE45mzeZAENDEF2pWeFBJkW8mQYGx3rU46zCqh");
    expect(near.hex).toBe(hex.encode(base58.decode("r4yuiZE45mzeZAENDEF2pWeFBJkW8mQYGx3rU46zCqh")));
  });

  it("open the same NEAR account and TON address as wallet-core: 600 random wallets of 12 to 24 words", () => {
    for (let round = 0; round < 600; round += 1) {
      const entropy = crypto.getRandomValues(new Uint8Array([16, 16, 20, 24, 28, 32][round % 6]!)), words = entropyToMnemonic(entropy, wordlist);
      const keys = openKeys(entropy, wordlist), theirs = reference(words), address = addressOf(keys.ton.publicKey);
      expect({ near: keys.near.hex, ton: keys.ton.hex }, `round ${round}`).toEqual({ near: theirs.near, ton: theirs.ton });
      expect(address.startsWith("UQ") && readTon(address)!.bounceable).toBe(false);
      expect(readTon(address)!.raw).toBe(readTon(theirs.address.replaceAll("+", "-").replaceAll("/", "_"))!.raw);
    }
  });

  it("are tidied, and what is wrong with them is named", () => {
    const messy = ["  Shoot ISLAND position soft burden budget\ntooth cruel issue economy destroy above "];
    expect(showWords(readWords(messy, wordlist) as Uint8Array, wordlist).join(" ")).toBe(phrase);
    expect(readWords(Array(12).fill("abandon"), wordlist)).toEqual({ kind: "checksum" });
    expect(readWords(phrase.split(" ").slice(1), wordlist)).toEqual({ kind: "count" });
    expect(readWords([...phrase.split(" ").slice(1), "ankor"], wordlist)).toEqual({ kind: "unknown", word: "ankor" });
    expect(readWords([], wordlist)).toEqual({ kind: "count" });
  });
});

describe("a key", () => {
  it("signs what its own account verifies, and nothing once it is closed", () => {
    const { near } = sampleKeys(), message = new TextEncoder().encode(`{"intents":[]}`), signature = near.sign(message);
    expect(ed25519.verify(signature, message, hex.decode(near.hex))).toBe(true);
    expect(ed25519.verify(signature, new Uint8Array([...message, 0]), hex.decode(near.hex))).toBe(false);
    near.close();
    expect(() => near.sign(message)).toThrow("closed");
  });

  it("leaves nothing of itself behind when it is closed", () => {
    const { near, ton } = sampleKeys();
    const secretOf = (key: object) => (key as { secret: Uint8Array }).secret;
    expect(secretOf(near).some((byte) => byte !== 0)).toBe(true);
    for (const key of [near, ton]) {
      key.close();
      expect(secretOf(key).every((byte) => byte === 0)).toBe(true);
    }
  });
});
