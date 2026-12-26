import { readFileSync } from "node:fs";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { expect } from "vitest";
import { type Amount, amount, exactText, floorTo, parseAmount } from "../src/amount";
import { fromIso } from "../src/engine/clock";
import { at, type Json, number, parse, text, units } from "../src/engine/json";
import { openKeys, readWords } from "../src/engine/keys";
import type { NetworkId } from "../src/engine/networks";
import type { QuoteRequest } from "../src/engine/quote";
import { WalletError, type WalletProblem } from "../src/wallet";

/** The iPhone app's own fixtures, unchanged. */
export const fixtureText = (name: string): string => readFileSync(new URL(`../../RymeTests/Fixtures/${name}.json`, import.meta.url), "utf8");
export const fixture = (name: string): Json => parse(fixtureText(name));

export const phrase = "shoot island position soft burden budget tooth cruel issue economy destroy above";
export const phraseWords = phrase.split(" ");
export const password = "correct horse";
export const sampleEntropy = (): Uint8Array => readWords(phraseWords, wordlist) as Uint8Array;
export const sampleKeys = () => openKeys(sampleEntropy(), wordlist);

/** "12.5" at that many decimals. */
export const some = (text: string, scale: number): Amount => floorTo(parseAmount(text)!, scale);
export const none = (scale: number): Amount => amount(0n, scale);
export const says = (a: Amount | null | undefined): string | null => (a ? exactText(a) : null);

export const face = { kind: "face" } as const;
/**
 * The one prompt of a wallet that is made or brought back, since the third review (M1): a Face ID copy is kept only after the face gave its secret
 * back. Tests that count prompts name it, so that any other one still shows.
 */
export const firstLook = "Turn on Face ID for your wallet";
export const byPassword = (given = password) => ({ kind: "password", password: given }) as const;

/** The problem a call to the service was refused with. */
export async function problem(work: Promise<unknown>): Promise<WalletProblem> {
  const error = await work.then(
    () => expect.fail("It went through"),
    (error: unknown) => error,
  );
  if (!(error instanceof WalletError)) throw error;
  return error.problem;
}

/** One address per network, most of them 1Click's own, so the deposit check is known to take what it sends. */
export const goodAddresses: readonly (readonly [NetworkId, string])[] = [
  ["base", "0xb9Dbe955A7384beFB90E42860B754a02102B7a00"],
  ["sol", "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu"],
  ["near", "7d76635fd72cf746499a75f690f55b61c7f4d8b0133ea6e68d38349790247109"],
  ["near", "root.near"],
  ["near", "a-b_c.d.near"],
  ["btc", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
  ["btc", "3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy"],
  ["btc", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"],
  ["btc", "bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0"],
  ["ltc", "LbP9x7rQ9bMSLpCmwbRAhTgjdCiBd6bckX"],
  ["doge", "DM3GzLVoMfJcMHJvvdyQnvLF94KAUtFpjU"],
  ["bch", "bitcoincash:qp5769dktq0u2zghs84nknwj7e7ha4q3qytweta99z"],
  ["bch", "qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a"],
  ["bch", "bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq"],
  ["zec", "t1QtW2PV1Upo17LX4bJYqJbXEWzrFqAWTmH"],
  ["tron", "TWCB54NKsrMmH9pGjis2imz1QkBw2x3iYM"],
  ["cardano", "addr1v8zj0hsjpggvqggnthqs8uvemme3ewjwftwrejuuh90a6esp5l3z9"],
  ["sui", "0xe2be6eab43d91ba7bb366013ff4fe12598ac7be91cb171437d1ee6be6e79843b"],
  ["aptos", "0x07c328f5f5dec89829c3e827597a8187bb79d3e5df1e407b09f8aa2507cc3804"],
  ["xrp", "rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa"],
  ["ton", "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P"],
  ["stellar", "GDJ4JZXZELZD737NVFORH4PSSQDWFDZTKW3AIDKHYQG23ZXBPDGGQBJK"],
];

export const friend = "0xb9Dbe955A7384beFB90E42860B754a02102B7a00";
/** Three more good EVM addresses, for deposits that must not share one. */
export const freshAddresses = [
  "0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97",
  "0xdAC17F958D2ee523a2206206994597C13D831ec7",
  "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
];

/** The request a recorded quote was asked with. */
export const requestOf = (echo: Json | undefined): QuoteRequest => ({
  dry: at(echo, "dry") === true,
  kind: text(at(echo, "swapType")) as QuoteRequest["kind"],
  origin: text(at(echo, "originAsset"))!,
  destination: text(at(echo, "destinationAsset"))!,
  units: units(at(echo, "amount"))!,
  slippage: number(at(echo, "slippageTolerance"))!,
  from: text(at(echo, "depositType")) as QuoteRequest["from"],
  recipient: text(at(echo, "recipient"))!,
  to: text(at(echo, "recipientType")) as QuoteRequest["to"],
  refundTo: text(at(echo, "refundTo"))!,
  refund: text(at(echo, "refundType")) as QuoteRequest["refund"],
  needsMemo: at(echo, "depositMode") === "MEMO",
  deadline: fromIso(text(at(echo, "deadline")))!,
  referral: text(at(echo, "referral")) || null,
});

const tonOrder = { to: "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", units: 2_000_000_000n, comment: "memo 1234", bounce: false, seqno: 7, until: 1_797_665_505, isFirst: false };
/** Payments signed by the sample wallet: the SHA-256 of the message, and the hash of its body. A signature has no chance in it. */
export const tonOrders = [
  { order: tonOrder, boc: "94462f18745d673a00ef19445bbf74f710831a3e4dbb12bf54e969b640a2da73", body: "QV8bu56XIAQpoy0FcJx72kJqP9zfqGUaSf7w3DAHbNo=" },
  { order: { ...tonOrder, comment: "", seqno: 0, isFirst: true }, boc: "96ea92b4b15352f816822b8a193dff2676f9f54bf5cf5be9810d8fbdfe8920e1", body: "7lNIVu+v+wR9q/CU3Dgj5hIcU9BETrgUOWgBRWZcVgg=" },
  { order: { ...tonOrder, comment: "é😀".repeat(60), bounce: true, units: 1n }, boc: "071016fe38564e424b7667a14825f0c7a1a52f28704b31426e62b3ba8c27c85c", body: "eXZzyfr51rrvMrh5b5o+9Ai0p2yfv8bGJeBufAOfQF8=" },
];
