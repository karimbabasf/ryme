import { wordlist } from "@scure/bip39/wordlists/english.js";
import { readWords } from "../src/engine/keys";

/** The published test words of near-seed-phrase. Nobody's wallet. */
const words = "shoot island position soft burden budget tooth cruel issue economy destroy above".split(" ");
const order = { to: "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", units: 2_000_000_000n, comment: "memo 1234", bounce: false, seqno: 7, until: 1_797_665_505, isFirst: false };
export const sampleSecrets = {
  words,
  password: "correct horse",
  entropy: () => readWords(words, wordlist) as Uint8Array,
  orders: [order, { ...order, comment: "", seqno: 0, isFirst: true }, { ...order, comment: "é😀".repeat(60), bounce: true, units: 1n }],
};
