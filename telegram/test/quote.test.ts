import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, hex } from "@scure/base";
import { describe, expect, it, test } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { days, fromIso, iso } from "../src/engine/clock";
import { at, type Json, list, parse, stableText, text, units } from "../src/engine/json";
import { nearText, openKeys } from "../src/engine/keys";
import { lossOf } from "../src/engine/offer";
import { isSigned, type QuoteRequest, readQuote, signedText, signingKey } from "../src/engine/quote";
import { checkPayload, Nonce, payloadOf, signTransfer, type Transfer } from "../src/engine/transfer";
import { setting, Venue } from "./pretend-network";
import { fixture, requestOf, sampleKeys } from "./support";

/** A live quote 1Click signed on 2026-12-19 for an account nobody holds: 5 USDC to ETH. */
const answer = fixture("quote-live");
const request = requestOf(at(answer, "quoteRequest"));
const now = fromIso(text(at(answer, "timestamp")))!;
const refused = (problem: string, field?: string) => expect.objectContaining(field === undefined ? { problem } : { problem, field });

describe("a quote", () => {
  it("is signed by the key in the app", () => {
    const quote = readQuote(answer, request, now);
    expect(quote.unitsIn).toBe(5_000_000n);
    expect(quote.minimumOut).toBe(units(at(answer, "quote", "minAmountOut")));
    expect(quote.address).toHaveLength(64);
    expect(lossOf([quote])).toBeLessThan(0.01);
    expect(stableText(parse(quote.receipt))).toBe(stableText(answer));
  });

  it("verifies dry, and for a deposit", () => {
    for (const name of ["quote-dry", "quote-deposit"]) {
      const one = fixture(name);
      expect(readQuote(one, requestOf(at(one, "quoteRequest")), now).address === null).toBe(name === "quote-dry");
    }
  });

  /** The status endpoint sends the same quote with its keys in another order and nulls where fields were missing. */
  it("carries the same signature in the status endpoint's copy", () => {
    const copy = at(fixture("status-waiting"), "quoteResponse")!;
    expect(at(copy, "signature")).toBe(at(answer, "signature"));
    expect(signedText(copy)).toBe(signedText(answer));
    expect(isSigned(copy, signingKey)).toBe(true);
  });

  it("verifies in the fixtures of 1Click's own SDK, signed by its staging key", () => {
    const vectors = list(fixture("quote-vendor"))!;
    expect(vectors).toHaveLength(2);
    for (const vector of vectors) {
      expect(isSigned(vector, "ed25519:5J5tkaxyPoR3Q9S8LXfo5bWnXK5Z2bctJ4mB9gENh7co")).toBe(true);
      expect(isSigned(vector, signingKey)).toBe(false);
    }
  });

  test.each([
    ["quote", "depositAddress"], ["quote", "amountIn"], ["quote", "amountOut"], ["quote", "minAmountOut"], ["quote", "amountInUsd"], ["quote", "amountOutUsd"],
    ["quote", "deadline"], ["quote", "depositMemo"], ["quote", "withdrawFee"], ["quote", "timeEstimate"], ["quoteRequest", "recipient"], ["quoteRequest", "refundTo"],
    ["quoteRequest", "originAsset"], ["quoteRequest", "destinationAsset"], ["quoteRequest", "amount"], ["quoteRequest", "recipientType"], ["quoteRequest", "refundType"],
    ["quoteRequest", "customRecipientMsg"], ["quoteRequest", "referral"], ["timestamp"],
  ])("with %s %s changed on the way is a bad signature", (...path) => {
    expect(() => readQuote(setting(answer, path, "2"), request, now)).toThrow(refused("badSignature"));
  });

  it("without a signature, or with a forged one, is refused", () => {
    expect(() => readQuote(setting(answer, ["signature"], undefined), request, now)).toThrow(refused("badSignature"));
    const forged = nearText(ed25519.sign(new TextEncoder().encode(signedText(answer)), ed25519.utils.randomSecretKey()));
    for (const bad of [forged, "", "ed25519:", "ed25519:0OIl", "x"]) expect(() => readQuote(setting(answer, ["signature"], bad), request, now)).toThrow(refused("badSignature"));
  });

  /** 1Click signed these, but not for what this app asked. */
  test.each<[string, Partial<QuoteRequest>]>([
    ["recipient", { recipient: "a".repeat(64) }], ["refundTo", { refundTo: "a".repeat(64) }], ["originAsset", { origin: "nep141:usdt.tether-token.near" }],
    ["destinationAsset", { destination: "nep141:wrap.near" }], ["amount", { units: 5_000_001n }], ["slippageTolerance", { slippage: 10 }],
    ["recipientType", { to: "DESTINATION_CHAIN" }], ["depositType", { from: "ORIGIN_CHAIN" }], ["swapType", { kind: "FLEX_INPUT" }], ["refundType", { refund: "ORIGIN_CHAIN" }],
    ["deadline", { deadline: request.deadline + 1 }], ["depositMode", { needsMemo: true }], ["dry", { dry: true }],
  ])("for another %s is refused by name", (field, change) => {
    expect(() => readQuote(answer, { ...request, ...change }, now)).toThrow(refused("notWhatWasAsked", field));
  });

  /** A dry quote's signature covers no address, so an address pasted into one still verifies. */
  it("that is dry, with an address pasted in, is refused", () => {
    const dry = setting(fixture("quote-dry"), ["quote", "depositAddress"], "e".repeat(64));
    expect(isSigned(dry, signingKey)).toBe(true);
    expect(() => readQuote(dry, { ...requestOf(at(dry, "quoteRequest")), dry: false }, now)).toThrow(refused("notWhatWasAsked", "dry"));
  });

  it("with a fee to a stranger is refused, and one to 1Click is not", () => {
    const fees = (recipient: string) => setting(answer, ["quoteRequest", "appFees"], [{ recipient, fee: parse("25") }]);
    expect(() => readQuote(fees("mallory.near"), request, now)).toThrow(refused("strangeFee"));
    readQuote(fees("5880ad2b362620fadf759cbceb1cd5737ce8c6ed7fb8e9942881e6731f9247dd"), request, now);
  });

  it("that is old and played back is refused", () => {
    for (const off of [301_000, -301_000]) expect(() => readQuote(answer, request, now + off)).toThrow(refused("notFresh"));
  });

  it("is refused under the minimum the slippage allows, for another amount, or with no address", () => {
    const venue = new Venue(), read = (path: string[], value: Json | undefined) => () => readQuote(venue.sign(setting(answer, path, value)), request, now, venue.publicKey);
    expect(read(["quote", "minAmountOut"], "1")).toThrow(refused("notWhatWasAsked", "minAmountOut"));
    expect(read(["quote", "amountIn"], "4999999")).toThrow(refused("notWhatWasAsked", "amountIn"));
    expect(read(["quote", "depositAddress"], undefined)).toThrow(refused("missing", "depositAddress"));
  });
});

const keys = sampleKeys(), salt = hex.decode("252812b3"), today = 1_797_665_415_000, receiver = "5".repeat(64);
const transfer: Transfer = { signer: keys.near.hex, receiver, asset: near(), units: 5_000_000n };
function near() {
  return "nep141:wrap.near";
}

describe("a transfer", () => {
  it("signs one move for three minutes", () => {
    const signed = signTransfer(transfer, keys.near, salt, today), payload = text(signed.body.payload!)!, body = parse(payload);
    expect(at(body, "signer_id")).toBe(keys.near.hex);
    expect(at(body, "verifying_contract")).toBe("intents.near");
    expect(stableText(at(body, "intents")!)).toBe(`[{"intent":"transfer","receiver_id":"${receiver}","tokens":{"nep141:wrap.near":"5000000"}}]`);
    expect(fromIso(text(at(body, "deadline")))! - today).toBe(180_000);
    expect(ed25519.verify(base58.decode(text(signed.body.signature!)!.slice(8)), new TextEncoder().encode(payload), hex.decode(keys.near.hex))).toBe(true);
    expect(signed.body.public_key).toBe(nearText(keys.near.publicKey));
  });

  /** The layout in near/intents: magic 5628f6c6, version 00, salt, date in nanoseconds little-endian, 15 random bytes. */
  it("has a nonce in the contract's layout", () => {
    const nonce = Nonce.make(salt, 1_797_665_595_000, new Uint8Array(15).fill(7));
    expect(hex.encode(nonce.bytes)).toBe(`5628f6c600252812b3008eea8e5597f218${"07".repeat(15)}`);
    const read = Nonce.read(nonce.text)!;
    expect([hex.encode(read.salt), read.deadline]).toEqual(["252812b3", 1_797_665_595_000]);
    for (const bad of [btoa("\u0001".repeat(32)), "", "x", null]) expect(Nonce.read(bad)).toBeNull();
  });

  it("gets a nonce of its own every time", () => {
    expect(new Set(Array.from({ length: 200 }, () => signTransfer(transfer, keys.near, salt, today).nonce.text)).size).toBe(200);
  });

  it("is read back before it is signed", () => {
    expect(() => signTransfer({ ...transfer, units: 0n }, keys.near, salt, today)).toThrow(refused("wrongAmount"));
  });

  it("is not signed by another wallet's key", () => {
    expect(() => signTransfer(transfer, openKeys(crypto.getRandomValues(new Uint8Array(16)), wordlist).near, salt, today)).toThrow(refused("wrongSigner"));
  });

  it("is not signed when the payload says anything else", () => {
    const good = text(signTransfer(transfer, keys.near, salt, today).body.payload!)!, body = parse(good), one = list(at(body, "intents"))![0]!;
    const check = (payload: string) => () => checkPayload(transfer, payload, salt, today);
    const intent = (path: string[], value: Json) => stableText(setting(body, ["intents"], [setting(one, path, value)]));
    check(good)();
    expect(check(intent(["receiver_id"], "mallory.near"))).toThrow(refused("wrongReceiver"));
    expect(check(intent(["tokens"], { "nep141:usdt.tether-token.near": "5000000" }))).toThrow(refused("wrongAsset"));
    expect(check(intent(["tokens"], { [near()]: "5000000", "nep141:usdt.tether-token.near": "1" }))).toThrow(refused("wrongAsset"));
    expect(check(intent(["tokens"], { [near()]: "5000001" }))).toThrow(refused("wrongAmount"));
    expect(check(intent(["tokens"], { [near()]: parse("5000000") }))).toThrow(refused("wrongAmount"));
    expect(check(intent(["memo"], "x"))).toThrow(refused("stranger"));
    expect(check(intent(["intent"], "ft_withdraw"))).toThrow(refused("notOneTransfer"));
    expect(check(stableText(setting(body, ["signer_id"], "mallory.near")))).toThrow(refused("wrongSigner"));
    expect(check(stableText(setting(body, ["verifying_contract"], "intents.far")))).toThrow(refused("wrongContract"));
    expect(check(stableText(setting(body, ["extra"], parse("1"))))).toThrow(refused("stranger"));
    expect(check(stableText(setting(body, ["intents"], [])))).toThrow(refused("notOneTransfer"));
    expect(check(stableText(setting(body, ["intents"], [one, one])))).toThrow(refused("notOneTransfer"));
    expect(check(good.replace('"signer_id"', '"nonce":"x","signer_id"'))).toThrow(refused("unreadable"));
    expect(check("{")).toThrow(refused("unreadable"));
  });

  it("is not signed for longer than three minutes or after its end", () => {
    const nonce = Nonce.fresh(salt, today + days(1)), check = (off: number) => () => checkPayload(transfer, payloadOf(transfer, nonce, today + off), salt, today);
    check(180_000)();
    for (const off of [180_001, 0, -1000]) expect(check(off), iso(today + off)).toThrow(refused("deadline"));
  });

  it("is not signed under another salt, or a nonce that ends before it does", () => {
    const deadline = today + 180_000, check = (nonce: Nonce) => () => checkPayload(transfer, payloadOf(transfer, nonce, deadline), salt, today);
    expect(check(Nonce.fresh(hex.decode("e110f317"), deadline + 60_000))).toThrow(refused("wrongNonce"));
    expect(check(Nonce.fresh(salt, deadline - 1000))).toThrow(refused("wrongNonce"));
  });
});
