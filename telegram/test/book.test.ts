import { createDecipheriv, createPrivateKey, createPublicKey, hkdfSync, pbkdf2Sync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base64, hex } from "@scure/base";
import { describe, expect, it, test } from "vitest";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { isPaid, type Leg, type Move, type State } from "../src/engine/activity";
import { bookKeys, mergeMove, open, readRecord, recordOf, seal } from "../src/engine/book";
import { fromSeed, readWords } from "../src/engine/keys";
import { makeLocks } from "../src/engine/locks";
import { PointsKey } from "../src/engine/points-key";
import { MoveStore } from "../src/engine/store";
import { PretendStore } from "./pretend-phone";
import { phraseWords } from "./support";

/** The values every side is held to: this app, the server and the iPhone app. */
const vectors = JSON.parse(readFileSync(new URL("../../server/tests/fixtures/book-vectors.json", import.meta.url), "utf8"));
const bytes = (text: string) => new TextEncoder().encode(text);
const keyOf = (words: readonly string[]) => fromSeed(readWords(words, wordlist) as Uint8Array, wordlist, PointsKey.from);
const theWords = (vectors.words as string).split(" ");
const sealed = vectors.sealed as { id: string; nonce: string; boundTo: string; plain: string; blob: string };
const theMove = () => readRecord(sealed.plain, sealed.id, vectors.account)!;

describe("the shared values", () => {
  test("the same seed phrase gives the same book on every device", async () => {
    expect(hex.encode(fromSeed(readWords(theWords, wordlist) as Uint8Array, wordlist, (seed) => seed.slice()))).toBe(vectors.seed);
    const key = keyOf(theWords), secrets = key.bookSecrets();
    expect(key.name).toBe(vectors.points.key);
    expect([hex.encode(secrets.seal), hex.encode(secrets.sign)]).toEqual([vectors.book.seal, vectors.book.sign]);
    expect((await bookKeys(key)).id).toBe(vectors.book.id);
  });

  test("a record seals to the same bytes with the same nonce, and opens to the move it was", async () => {
    const keys = await bookKeys(keyOf(theWords));
    expect(await seal(keys.seal, sealed.id, sealed.plain, hex.decode(sealed.nonce))).toBe(sealed.blob);
    expect(await open(keys.seal, sealed.id, sealed.blob)).toBe(sealed.plain);
    const move = theMove();
    expect([move.kind, move.rev, move.legs[0]!.state, move.out.amount.units, move.card]).toEqual(["swap", 2, "moving", 10_000_000n, "7c1e0a52-9d44-4b1f-8e2a-6f3b5c7d9e11"]);
    expect(JSON.parse(recordOf(move))).toEqual(JSON.parse(sealed.plain));
  });

  test("a request is signed the same", async () => {
    const { body, text, signature, path } = vectors.request, keys = await bookKeys(keyOf(theWords));
    expect(text).toBe(`Ryme book request\n${path}\n${hex.encode(sha256(bytes(body)))}`);
    expect(base64.encode(ed25519.sign(bytes(text), keys.sign))).toBe(signature);
  });

  test("Node's own crypto, which is not the one the app uses, finds every value the same", () => {
    const empty = Buffer.alloc(0), derive = (key: string | Buffer, info: string) => Buffer.from(hkdfSync("sha256", key, empty, info, 32)).toString("hex");
    expect(pbkdf2Sync(vectors.words, "mnemonic", 2048, 64, "sha512").toString("hex")).toBe(vectors.seed);
    expect(derive(Buffer.from(vectors.seed, "hex"), "ryme points 1")).toBe(vectors.points.secret);
    const secret = Buffer.from(vectors.points.secret, "hex");
    expect([derive(secret, "ryme book 1"), derive(secret, "ryme book sign 1")]).toEqual([vectors.book.seal, vectors.book.sign]);
    const signer = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(vectors.book.sign, "hex")]), format: "der", type: "pkcs8" });
    expect(createPublicKey(signer).export({ format: "der", type: "spki" }).subarray(-32).toString("hex")).toBe(vectors.book.id);
    expect(sign(null, Buffer.from(vectors.request.text), signer).toString("base64")).toBe(vectors.request.signature);
    const all = Buffer.from(sealed.blob, "base64"), opener = createDecipheriv("aes-256-gcm", Buffer.from(vectors.book.seal, "hex"), all.subarray(1, 13));
    opener.setAAD(Buffer.from(sealed.boundTo));
    opener.setAuthTag(all.subarray(-16));
    expect([all[0], Buffer.concat([opener.update(all.subarray(13, -16)), opener.final()]).toString()]).toEqual([1, sealed.plain]);
  });
});

describe("what does not open", () => {
  test("a record changed anywhere by one bit, also where it would make an amount another", async () => {
    const keys = await bookKeys(keyOf(theWords)), all = base64.decode(sealed.blob);
    // AES-GCM without its tag would let one flipped bit turn a "1" of an amount into a "0": the byte under it is the same one in the sealed box.
    const digit = 13 + sealed.plain.indexOf('"units":"10000000"') + 9;
    for (const at of [0, 1, 12, digit, all.length - 1]) {
      const changed = all.slice();
      changed[at]! ^= 1;
      expect(await open(keys.seal, sealed.id, base64.encode(changed)), `byte ${at}`).toBeNull();
    }
    expect(await open(keys.seal, sealed.id, sealed.blob.slice(0, 40))).toBeNull();
    expect(await open(keys.seal, sealed.id, "not base64 at all")).toBeNull();
  });

  test("a record of another book: another seed phrase has another key", async () => {
    const [mine, theirs] = await Promise.all([bookKeys(keyOf(theWords)), bookKeys(keyOf(phraseWords))]);
    expect(mine.id).not.toBe(theirs.id);
    const blob = await seal(mine.seal, sealed.id, sealed.plain);
    expect([await open(mine.seal, sealed.id, blob), await open(theirs.seal, sealed.id, blob)]).toEqual([sealed.plain, null]);
  });

  test("a record under the id of another move", async () => {
    const keys = await bookKeys(keyOf(theWords));
    expect(await open(keys.seal, "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6c", sealed.blob)).toBeNull();
  });

  test("a record that is not whole, is about another move, or is another wallet's", () => {
    const base = JSON.parse(sealed.plain), read = (change: (record: Record<string, unknown>) => void, id = sealed.id, account: string = vectors.account) => {
      const record = structuredClone(base);
      change(record);
      return readRecord(JSON.stringify(record), id, account);
    };
    expect(read(() => undefined)).not.toBeNull();
    expect(read(() => undefined, sealed.id, "a".repeat(64))).toBeNull();
    expect(read(() => undefined, "3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6c")).toBeNull();
    const broken: ((record: Record<string, any>) => void)[] = [
      (one) => delete one.legs,
      (one) => (one.legs = []),
      (one) => (one.legs[0].state = "gone"),
      (one) => (one.out.amount.units = "-5"),
      (one) => (one.out.amount.units = 5),
      (one) => (one.out.amount.scale = 65),
      (one) => (one.date = 1.5),
      (one) => (one.date = -1),
      (one) => (one.network = "mars"),
      (one) => delete one.rev,
      (one) => (one.kind = "gift"),
      (one) => (one.seen = "never"),
      (one) => (one.transaction = { hash: "h", bytes: "b", nonce: "1e3", lastBlock: 1 }),
    ];
    for (const [index, change] of broken.entries()) expect(read(change), `change ${index}`).toBeNull();
  });

  test("fields another app knows and this one does not are read past and left out", () => {
    const record = { ...JSON.parse(sealed.plain), hash: "x" };
    record.legs[0] = { ...record.legs[0], hash: "abc", found: { units: "1", scale: 6 }, told: "0xabc", link: "https://example.com" };
    const move = readRecord(JSON.stringify(record), sealed.id, vectors.account)!;
    expect(move).toEqual(theMove());
  });
});

describe("the record", () => {
  test("carries the rev and nothing that only this device needs", () => {
    const move: Move = { ...theMove(), elsewhere: true, inBook: 7 };
    delete move.rev;
    const written = JSON.parse(recordOf(move));
    expect([written.rev, "elsewhere" in written, "inBook" in written, written.legs[0].out.units]).toEqual([0, false, false, "10000000"]);
  });
});

/** A move of another device, as this one has it, with one leg in this state. */
const of = (state: State, rev: number, more: Partial<Move> = {}): Move => {
  const move = theMove();
  delete move.isUntold;
  return { ...move, legs: [{ ...move.legs[0]!, state } as Leg], rev, elsewhere: true, ...more };
};

describe("putting two words about one move together", () => {
  test("an end is never undone, and otherwise the leg that has come further stays", () => {
    for (const [mine, theirs, kept] of vectors.merge.legs as [State, State, State][]) {
      expect(mergeMove(of(mine, 1), of(theirs, 2))!.legs[0]!.state, `${mine} and then ${theirs}`).toBe(kept);
    }
    const ends: State[] = ["done", "returned", "neverLeft"], all: State[] = ["waiting", "short", "checking", "moving", "held", "expired", ...ends];
    for (const mine of all) {
      for (const theirs of all) {
        const kept = mergeMove(of(mine, 1), of(theirs, 2))!.legs[0]!.state;
        if (ends.includes(mine)) expect(kept).toBe(mine);
        else if (ends.includes(theirs)) expect(kept).toBe(theirs);
        expect([mine, theirs]).toContain(kept);
      }
    }
  });

  test("an older or the same word of its maker changes nothing, and neither does any word about a move made here", () => {
    expect(mergeMove(of("checking", 3), of("done", 3))).toBeNull();
    expect(mergeMove(of("checking", 3), of("done", 2))).toBeNull();
    const own = { ...of("checking", 1) };
    delete own.elsewhere;
    expect(mergeMove(own, of("done", 9))).toBeNull();
    expect(mergeMove(of("checking", 1), { ...of("done", 2), legs: [of("done", 2).legs[0]!, of("done", 2).legs[0]!] })).toBeNull();
  });

  test("a new move comes in as another device's", () => {
    const theirs = of("moving", 4);
    delete theirs.elsewhere;
    expect(mergeMove(undefined, theirs)).toEqual({ ...theirs, elsewhere: true });
  });

  test("told is told on either device, and what was seen on either counts", () => {
    const merged = (mine: Partial<Move>, theirs: Partial<Move>) => mergeMove(of("moving", 1, mine), of("moving", 2, theirs))!;
    expect(merged({ isUntold: true }, { isUntold: true }).isUntold).toBe(true);
    expect(merged({}, { isUntold: true }).isUntold).toBeUndefined();
    expect(merged({ isUntold: true }, { isUntold: undefined }).isUntold).toBeUndefined();
    expect(merged({ isWarned: true }, {}).isWarned).toBe(true);
    expect(merged({}, { isWarned: true }).isWarned).toBe(true);
    expect(merged({ seen: "over" }, { seen: "underWay" }).seen).toBe("over");
    expect(merged({ seen: "underWay" }, { seen: "held" }).seen).toBe("held");
    expect(merged({}, {}).seen).toBeUndefined();
  });

  test("once every leg has ended, what arrived is what it says", () => {
    const leg = { ...theMove().legs[0]!, state: "done" as State, received: { units: 4_995_000_000_000_000n, scale: 18 } };
    const merged = mergeMove(of("moving", 1), { ...of("done", 2), legs: [leg] })!;
    expect(merged.into.amount).toEqual({ units: 4_995_000_000_000_000n, scale: 18 });
  });

  test("a card another device paid with is paid here too, once its move is here", () => {
    const theirs = mergeMove(undefined, of("checking", 0, { card: "card one", elsewhere: undefined }))!;
    expect(isPaid({ card: "card one", instead: [] }, [theirs])).toBe(true);
    expect(isPaid({ card: "card two", instead: ["card one"] }, [theirs])).toBe(true);
  });
});

describe("the moves on this phone", () => {
  const made = () => {
    const notes = new PretendStore(), writes: string[] = [];
    const store = new MoveStore(notes, makeLocks(undefined), { now: () => 1, steady: () => 1, pause: async () => undefined });
    store.onWrite = () => writes.push("write");
    return { notes, store, writes };
  };
  const mine = (): Move => {
    const move = { ...theMove(), id: crypto.randomUUID() };
    delete move.rev;
    delete move.card;
    return move;
  };

  it("count up a move's rev when it changes here, and not for a move of another device or for no change", async () => {
    const { store, writes } = made(), move = mine(), other = { ...of("moving", 5), id: crypto.randomUUID(), account: move.account };
    await store.add(move);
    await store.sync(({ moves }) => void moves.push(other));
    expect(writes).toEqual(["write"]);
    await store.change(move.id, (one) => void (one.seen = "underWay"));
    await store.change(move.id, (one) => void (one.seen = "underWay"));
    await store.change(other.id, (one) => void (one.seen = "over"));
    const [now, theirs] = await Promise.all([move.id, other.id].map(async (id) => (await store.all(move.account)).find((one) => one.id === id)!));
    expect([now!.rev, theirs!.rev, theirs!.seen]).toEqual([1, 5, "over"]);
    expect(writes).toEqual(["write", "write", "write"]);
  });

  it("keep the cursor beside the moves, so a lost book of moves is read again from the start", async () => {
    const { store, notes } = made(), move = mine();
    await store.add(move);
    await store.sync(({ cursors }) => void (cursors[move.account] = 41));
    expect(await store.sync(({ cursors }) => cursors[move.account])).toBe(41);
    notes.items.set("ryme.moves", "{ cut short");
    expect(await store.sync(({ cursors }) => cursors[move.account] ?? 0)).toBe(0);
  });
});
