import { hex } from "@scure/base";
import { describe, expect, it } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { fromIso } from "../src/engine/clock";
import { at, type Json, type JsonObject, list, parse, stableText, text, units } from "../src/engine/json";
import { openKeys, readWords } from "../src/engine/keys";
import { signNearDeposit } from "../src/engine/near-transaction";
import { isSigned, signedText, signingKey } from "../src/engine/quote";
import { Nonce, payloadHash, payloadOf } from "../src/engine/transfer";
import { fixture, sampleKeys } from "./support";

/** Our engine beside what NEAR Intents' own packages made. tools/sdk-vectors.cjs of the iPhone app wrote the file. */
const vectors = fixture("sdk-vectors");
function rows(name: string, count: number): Json[] {
  const found = list(at(vectors, name))!;
  expect(found).toHaveLength(count);
  return found;
}
const read = (row: Json, name: string): string => text(at(row, name))!;

describe("NEAR Intents' own packages", () => {
  /** Every field of a quote changed and removed in turn: our check notices exactly the changes theirs does. */
  it("read a quote the way we do", () => {
    for (const row of rows("quotes", 91)) {
      const response = at(row, "response")!;
      expect(signedText(response), read(row, "name")).toBe(read(row, "text"));
      expect(isSigned(response, read(vectors, "venue")), read(row, "name")).toBe(at(row, "verifies"));
      expect(isSigned(response, signingKey)).toBe(false);
    }
  });

  it("write the same nonces", () => {
    for (const row of rows("nonces", 24)) {
      const deadline = fromIso(read(row, "deadline"))!, nonce = Nonce.make(hex.decode(read(row, "salt")), deadline, hex.decode(read(row, "random")));
      expect(nonce.text).toBe(read(row, "nonce"));
      expect([hex.encode(Nonce.read(nonce.text)!.salt), Nonce.read(nonce.text)!.deadline]).toEqual([read(row, "salt"), deadline]);
    }
  });

  /** The same fields with the same values. The order differs, and neither the contract nor 1Click minds. */
  it("write payloads that say the same thing", () => {
    for (const row of rows("payloads", 8)) {
      const written = read(row, "payload"), theirs = parse(written), intent = list(at(theirs, "intents"))![0];
      const [asset, amount] = Object.entries(at(intent, "tokens") as JsonObject)[0]!;
      const transfer = { signer: read(theirs, "signer_id"), receiver: text(at(intent, "receiver_id"))!, asset, units: units(amount)! };
      expect(parse(payloadOf(transfer, Nonce.read(read(theirs, "nonce"))!, fromIso(read(theirs, "deadline"))!))).toEqual(theirs);
      expect(stableText(parse(payloadOf(transfer, Nonce.read(read(theirs, "nonce"))!, fromIso(read(theirs, "deadline"))!)))).toBe(stableText(theirs));
      expect(payloadHash(written)).toBe(read(row, "hash"));
    }
  });

  it("make the same NEAR deposit, signed bytes and all", () => {
    const { near } = sampleKeys();
    for (const row of rows("transactions", 8)) {
      const waiting = { plain: units(at(row, "plain"))!, wrapped: units(at(row, "wrapped"))!, needsRegistration: at(row, "needsRegistration") === true };
      const signed = signNearDeposit(waiting, near.hex, BigInt(read(row, "nonce")), hex.decode(read(row, "blockHash")), near);
      expect(signed).toEqual({ bytes: read(row, "signed"), hash: read(row, "hash") });
    }
  });

  it("open the same account from the same words", () => {
    for (const row of rows("accounts", 24)) expect(openKeys(readWords([read(row, "words")], wordlist) as Uint8Array, wordlist).near.hex).toBe(read(row, "account"));
  });

  it("would not sign a NEAR transaction for somebody else", () => {
    const { near } = sampleKeys(), waiting = { plain: 1n, wrapped: 0n, needsRegistration: false }, block = new Uint8Array(32).fill(7);
    expect(() => signNearDeposit(waiting, "a".repeat(64), 1n, block, near)).toThrow(expect.objectContaining({ problem: "wrongSigner" }));
    expect(() => signNearDeposit(waiting, near.hex, 1n, block.slice(1), near)).toThrow(expect.objectContaining({ problem: "unreadable" }));
  });
});
