import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { Bytes } from "../src/engine/buffer";
import type * as TonLibrary from "../src/engine/ton-message";
import { sampleKeys, tonOrders } from "./support";

const Real = globalThis.Buffer;
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
const same = (ours: Uint8Array, theirs: Uint8Array) => expect([...ours]).toEqual([...theirs]);

/** On a phone there is no Buffer, and the TON library runs on this one. */
describe("our Buffer beside Node's", () => {
  it("reads and writes the same text", () => {
    const words = ["", "a", "é😀", "memo 1234", "\u0000\u2028", "x".repeat(300)];
    for (let round = 0; round < 500; round += 1) {
      const bytes = random(round % 70), [ours, theirs] = [Bytes.from(bytes), Real.from(bytes)];
      for (const encoding of ["hex", "base64"] as const) {
        expect(ours.toString(encoding)).toBe(theirs.toString(encoding));
        same(Bytes.from(theirs.toString(encoding), encoding), theirs);
      }
      same(Bytes.from(theirs.toString("base64").replace(/=+$/, "").replaceAll("+", "-").replaceAll("/", "_"), "base64"), theirs);
    }
    for (const word of words) {
      same(Bytes.from(word), Real.from(word));
      same(Bytes.from(word, "utf-8"), Real.from(word, "utf-8"));
      expect(Bytes.from(word).toString()).toBe(Real.from(word).toString());
    }
    for (const odd of ["abc", "zz", "12zz34", "ABCDEF"]) same(Bytes.from(odd, "hex"), Real.from(odd, "hex"));
    expect(() => Bytes.from("a", "latin1")).toThrow("No such encoding");
  });

  it("cuts, joins, copies and compares the same way", () => {
    for (let round = 0; round < 500; round += 1) {
      const a = random(40), b = random(round % 30), from = round % 45, to = (round * 7) % 45;
      const [ours, theirs] = [Bytes.from(a), Real.from(a)];
      same(ours.subarray(from, to), theirs.subarray(from, to));
      same(ours.slice(-from, to), theirs.slice(-from, to));
      same(Bytes.concat([ours, b]), Real.concat([theirs, b]));
      const [mine, real] = [Bytes.alloc(25), Real.alloc(25)];
      expect(ours.copy(mine, round % 25, from % 40, to)).toBe(theirs.copy(real, round % 25, from % 40, to));
      same(mine, real);
      expect([ours.equals(Bytes.from(a)), ours.equals(Bytes.from(b))]).toEqual([true, theirs.equals(Real.from(b))]);
    }
    const whole = Bytes.from([1, 2, 3, 4]), piece = whole.slice(1, 3);
    piece[0] = 9;
    expect([whole[1], Bytes.isBuffer(piece), Bytes.isBuffer(new Uint8Array(1)), Bytes.isBuffer(whole.subarray(1))]).toEqual([9, true, false, true]);
  });

  it("writes numbers the same way", () => {
    for (const value of [0, 1, -1, 2 ** 31 - 1, -(2 ** 31), 0x0f8a7ea5]) {
      const [ours, theirs] = [Bytes.alloc(12), Real.alloc(12)];
      expect(ours.writeInt32LE(value, 4)).toBe(theirs.writeInt32LE(value, 4));
      expect(ours.writeUInt32BE(value >>> 0, 8)).toBe(theirs.writeUInt32BE(value >>> 0, 8));
      same(ours, theirs);
    }
  });
});

describe("the TON library on our Buffer", () => {
  let lib: typeof TonLibrary;
  beforeAll(async () => {
    globalThis.Buffer = Bytes as unknown as typeof Buffer;
    lib = await import("../src/engine/ton-message");
    return () => void (globalThis.Buffer = Real);
  });

  it("makes the same address and signs the same bytes", async () => {
    expect(globalThis.Buffer).toBe(Bytes);
    const { ton } = sampleKeys();
    for (const { order, boc, body } of tonOrders) {
      const proof = await lib.signOrder(order, ton);
      expect([createHash("sha256").update(proof.boc).digest("hex"), proof.body]).toEqual([boc, body]);
    }
    expect(lib.addressOf(ton.publicKey)).toMatch(/^UQ[A-Za-z0-9_-]{46}$/);
  });
});
