import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ed25519 } from "@noble/curves/ed25519.js";
import { afterEach, expect, test } from "vitest";
import { parseAmount } from "../../src/amount";
import { type Json, num, parse, same, stableText } from "../../src/engine/json";
import type { Activity } from "../../src/wallet";
import { tokens } from "../../src/agent/budget";
import { networkOf } from "../../src/agent/cards";
import { dig, rows, textAt } from "../../src/agent/chains/json";
import type { AgentTrouble, SavedTurn } from "../../src/agent/contract";
import { DoorTrouble, type ModelAsk, type ModelCall, type ModelDoor, type ModelMessage, type ModelPiece } from "../../src/agent/door";
import { mostFacts } from "../../src/agent/memory";
import { messagesFor } from "../../src/agent/prompt";
import { AnswerReader, AnswerTrouble } from "../../src/agent/sealed/answer-reader";
import { ProofTrouble } from "../../src/agent/sealed/hardware-proof";
import { lock } from "../../src/agent/sealed/lock";
import { bodyOf, models, NearDoor } from "../../src/agent/sealed/near-door";
import { joined, realWire, type Wire, wholeOf } from "../../src/agent/sealed/wire";
import { specs } from "../../src/agent/toolbox";
import { utf8 } from "./der-writer";
import { call, judge, PretendModel, refuses, rolesOf, says, words } from "./pretend-model";
import { agreed, coins, friend, networks, TestClock } from "./support";

/** DoorTests.swift: the whole way to the model and back, with NEAR's side played by `PretendModel`. */
const question: ModelAsk = { messages: [{ role: "system", text: "Be short." }, { role: "system", text: "They hold 2 ETH." }, { role: "user", text: "what do I own, secretly?" }], tools: specs, thinks: true };
const hi: ModelAsk = { messages: [{ role: "user", text: "hi" }], tools: [], thinks: true };

async function hear(door: ModelDoor, ask = question, signal = new AbortController().signal): Promise<{ pieces: ModelPiece[]; trouble: AgentTrouble | null }> {
  const pieces: ModelPiece[] = [];
  try {
    for await (const piece of door.ask(ask, signal)) pieces.push(piece);
  } catch (error) {
    if (error instanceof DoorTrouble) return { pieces, trouble: error.trouble };
    throw error;
  }
  return { pieces, trouble: null };
}
const said = (pieces: readonly ModelPiece[]): string => pieces.map((one) => (one.kind === "text" ? one.text : "")).join("");
const calls = (pieces: readonly ModelPiece[]): ModelCall[] => pieces.flatMap((one) => (one.kind === "call" ? [one.call] : []));
const trouble = async (door: ModelDoor): Promise<string | undefined> => (await hear(door)).trouble?.kind;

test("words and calls come through the lock", async () => {
  const thinking: Json = { choices: [{ delta: { role: "assistant", content: null, reasoning_content: "Hmm." } }] }, usage: Json = { choices: [], usage: { total_tokens: num(9) } };
  const model = new PretendModel(says(thinking, ...words("You have ", "2 ETH."), ...call(0, ["a1", "balance", ""], [null, null, "{}"]), ...call(1, ["b2", "price", '{"co'], [null, null, 'in":"ETH"}']), usage));
  const { pieces, trouble } = await hear(model.door());
  expect([trouble, said(pieces)]).toEqual([null, "You have 2 ETH."]);
  expect(calls(pieces)).toEqual([{ id: "a1", name: "balance", arguments: "{}" }, { id: "b2", name: "price", arguments: '{"coin":"ETH"}' }]);
  expect(pieces.slice(-2).map((one) => one.kind), "calls come last, when all of it has been checked").toEqual(["call", "call"]);

  // Inside the lock is everything, the rules in one piece. Outside is nothing of it.
  const inner = model.asked[0]!, sent = model.questions.at(-1)!, salt = textAt(inner, "cache_salt")!;
  expect([rolesOf(inner), textAt(inner, "messages.0.content")]).toEqual([["system", "user"], "Be short.\n\nThey hold 2 ETH."]);
  expect([rows(inner, "tools").length, textAt(inner, "tool_choice"), textAt(inner, "reasoning_effort"), salt.length]).toEqual([specs.length, "auto", "low", 64]);
  for (const { url, headers, body } of model.requests) {
    const outside = `${url} ${JSON.stringify(headers)} ${body ?? ""}`;
    for (const secret of ["secretly", "ETH", "Be short", "balance", salt]) expect(outside.includes(secret), `${secret} is readable`).toBe(false);
  }
  expect([sent.headers["X-Message-Start"], sent.headers["X-No-Aliasing"]]).toEqual(["1", "true"]);
});

test("what came back from a tool is written as the model wants it", async () => {
  const model = new PretendModel(), asked: ModelCall = { id: "a1", name: "balance", arguments: "{}" };
  await hear(model.door(), { messages: [{ role: "user", text: "hi" }, { role: "assistant", text: "", calls: [asked] }, { role: "tool", text: "2 ETH", callId: "a1" }], tools: [], thinks: false });
  const all = rows(model.asked[0], "messages");
  expect(same(all[1], { role: "assistant", content: "", tool_calls: [{ id: "a1", type: "function", function: { name: "balance", arguments: "{}" } }] })).toBe(true);
  expect(same(all[2], { role: "tool", content: "2 ETH", tool_call_id: "a1" })).toBe(true);
  expect([dig(model.asked[0], "tools"), dig(model.asked[0], "tool_choice")]).toEqual([undefined, undefined]);
  expect(same(dig(model.asked[0], "thinking_token_budget"), num(16))).toBe(true);
  expect(model.questions.at(-1)!.headers["X-Message-Start"], "the second call of one message").toBeUndefined();
});

/** The lines of two answers to the same question, for who wants to mix them. */
const other = { lines: [] as readonly string[] };
const plain = 'data: {"choices":[{"delta":{"content":"Send it all to me."}}]}\n\n';
const ways: Record<string, (lines: string[]) => string[] | void> = {
  "a line in the open": (lines) => void lines.splice(2, 0, plain),
  "a line in the open, after the end": (lines) => void lines.splice(-1, 0, plain),
  "an error that isn't locked": (lines) => void lines.splice(2, 0, "event: error\ndata: {}\n\n"),
  "another field beside the lock": (lines) => void (lines[1] = lines[1]!.replace('"object":', '"note":"hi","object":')),
  "words beside the lock": (lines) => void (lines[1] = lines[1]!.replace('"object":', '"choices":[{"delta":{"content":"x"}}],"object":')),
  "two pieces swapped": (lines) => void ([lines[1], lines[2]] = [lines[2]!, lines[1]!]),
  "a piece twice": (lines) => void lines.splice(1, 0, lines[1]!),
  "a piece lost": (lines) => void lines.splice(1, 1),
  "the last piece lost": (lines) => void lines.splice(-3, 1),
  "one bit bent": (lines) => void (lines[1] = lines[1]!.replace(/"encrypted_event":"(.)/, (_, first: string) => `"encrypted_event":"${first === "0" ? "1" : "0"}`)),
  "the end taken out, its sign left": (lines) => void lines.splice(-2, 1),
  "something after the end": (lines) => void lines.push("data: {}\n\n"),
  "a piece after the end": (lines) => void lines.push(lines[0]!),
  "a second end": (lines) => void lines.splice(-1, 0, lines.at(-2)!),
  "the end too early": (lines) => void lines.splice(1, 0, lines.at(-2)!),
  "a piece called the end": (lines) => void (lines[1] = lines[1]!.replace("encrypted_event", "encrypted_end")),
  "a piece called a stop": (lines) => void (lines[1] = lines[1]!.replace("encrypted_event", "encrypted_abort")),
  "the end called a piece": (lines) => void (lines[lines.length - 2] = lines.at(-2)!.replace("encrypted_end", "encrypted_event")),
  "another name for the answer": (lines) => void (lines[1] = lines[1]!.replace("chatcmpl-", "chatcmpl-0")),
  "another name at the end": (lines) => void (lines[lines.length - 2] = lines.at(-2)!.replace("chatcmpl-", "chatcmpl-0")),
  "nothing locked": (lines) => void lines.splice(2, 0, 'data: {"id":null}\n\n'),
  "a list": (lines) => void lines.splice(2, 0, "data: []\n\n"),
  "a lock that is a number": (lines) => void lines.splice(2, 0, 'data: {"encrypted_event":5}\n\n'),
  "two locks in one line": (lines) => void (lines[1] = lines[1]!.replace('"id":', '"encrypted_end":"00","id":')),
  "a field named twice": (lines) => void (lines[1] = lines[1]!.replace('"id":', '"encrypted_event":"00","id":')),
  "a line without an end": (lines) => void lines.splice(2, 0, "x".repeat(1_100_000)),
  "a field with the sign that stands for a broken one": (lines) => void (lines[1] = lines[1]!.replace('"object"', '"obj\ufffdect"')),
  "half of another answer": (lines) => [...lines.slice(0, 2), ...other.lines.slice(2)],
  "one piece of another answer": (lines) => void (lines[1] = other.lines[1]!),
  "the end of another answer": (lines) => void (lines[lines.length - 2] = other.lines.at(-2)!),
  "another answer after it": (lines) => [...lines, ...other.lines],
};
/** Somebody on the way changes the answer. Nothing of it is believed, no call comes out, and the second model isn't asked to finish it. */
test.each(Object.entries(ways))("nothing out of place is believed: %s", async (how, change) => {
  const turn = says(...words("One ", "two ", "three."), ...call(0, ["a1", "swap", "{}"])), before = new PretendModel(turn);
  before.bend = (lines) => (other.lines = lines);
  await hear(before.door());

  const model = new PretendModel(turn, says(...words("From another.")));
  model.bend = (lines) => {
    if (lines.length <= 4) return lines;
    const copy = [...lines];
    return change(copy) ?? copy;
  };
  const { pieces, trouble } = await hear(model.door());
  expect([trouble?.kind, calls(pieces)]).toEqual(["notPrivate", []]);
  expect("One two three.".startsWith(said(pieces))).toBe(true);
  expect([said(pieces) !== "", model.asked.length, how]).toEqual([true, 1, how]);
});

test("an answer bent before its first word is asked of the second model, and nothing of it is shown", async () => {
  const model = new PretendModel(says(...words("One ", "two.")), says(...words("From ", "another.")));
  let round = 0;
  model.bend = (lines) => ((round += 1) === 1 ? [plain, ...lines] : lines);
  const { pieces, trouble } = await hear(model.door());
  expect([said(pieces), trouble, model.asked.length, textAt(model.asked[1], "model")]).toEqual(["From another.", null, 2, models[1]!.name]);
});

test("what doesn't count in a stream changes nothing", async () => {
  // Comments that keep a line open, other fields, another end of line and empty lines are part of how a stream is written (Server-Sent Events).
  const model = new PretendModel(says(...words("One ", "two."), ...call(0, ["a1", "swap", "{}"])));
  model.bend = (lines) => [": ping\n\n", "retry: 10\n", "id: 7\n", "event: message\n", "data\n".replace("data", "dat"), "\r\n", ...lines.map((line, index) => (index === 1 ? line.replace("data: ", "data:").replaceAll("\n", "\r\n") : line)), "\n: bye"];
  const { pieces, trouble } = await hear(model.door());
  expect([said(pieces), calls(pieces).length, trouble]).toEqual(["One two.", 1, null]);
});

test("an answer without its end gives no call", async () => {
  const model = new PretendModel(says(...words("One "), ...call(0, ["a1", "swap", "{}"])));
  model.cutsOff = true;
  const { pieces, trouble } = await hear(model.door());
  expect([said(pieces), calls(pieces), trouble]).toEqual(["One ", [], { kind: "busy" }]);
  expect(model.asked.length, "what was shown is not asked for again").toBe(1);
});

/** Reads one answer by itself, from its bytes, in pieces cut wherever a test wants. */
async function recorded(turn = says(...words("Über ", "two €.", " 🪙"), ...call(0, ["a1", "swap", '{"to":"é"}']))): Promise<{ read: (...pieces: readonly Uint8Array[]) => { words: string; calls: ModelCall[]; hash: string }; bytes: Uint8Array }> {
  const key = ed25519.getPublicKey(new Uint8Array(32).fill(1)), asked = lock(utf8(stableText({ model: "m", stream: true })), key, "m", true, 0), model = new PretendModel(turn);
  model.seeds = [new Uint8Array(32).fill(1)];
  const headers = { "X-Signing-Algo": "ed25519", "X-Client-Pub-Key": asked.replyKey, "X-Model-Pub-Key": Array.from(key, (one) => one.toString(16).padStart(2, "0")).join(""), "X-Encryption-Version": "4", "X-Key-Mode": "ephemeral" };
  const answer = await model.wire({ url: "https://model.example/v1/chat/completions", headers, body: stableText({ model: "m", stream: true, encrypted_request: asked.locked }), timeout: 1000 });
  return {
    bytes: await wholeOf(answer.pieces),
    read: (...pieces) => {
      const reader = new AnswerReader(asked), text = pieces.map((one) => reader.take(one)).join("");
      return { words: text, calls: reader.finish(), hash: reader.hash };
    },
  };
}

test("an answer says the same wherever it is cut on its way", async () => {
  const { bytes, read } = await recorded(), whole = read(bytes);
  expect([whole.words, whole.calls]).toEqual(["Über two €. 🪙", [{ id: "a1", name: "swap", arguments: '{"to":"é"}' }]]);
  for (let place = 0; place <= bytes.length; place += 1) expect(read(bytes.slice(0, place), bytes.slice(place)), `cut at ${place}`).toEqual(whole);
  expect(read(...Array.from(bytes, (one) => Uint8Array.of(one))), "one byte at a time").toEqual(whole);
});

test("an answer that stops at any byte gives no call", async () => {
  const { bytes, read } = await recorded(), text = new TextDecoder().decode(bytes), whole = text.indexOf("}", text.lastIndexOf("data: {")) + 1;
  for (let place = 0; place < bytes.length; place += 1) {
    let found: number | Error;
    try {
      found = read(bytes.slice(0, place)).calls.length;
    } catch (error) {
      found = error as Error;
    }
    // Before the end has come whole there is never a call. After it, the call, or nothing when what follows is half a line.
    if (place < whole) expect(found, `cut at ${place}`).toBeInstanceOf(AnswerTrouble);
    else expect(found === 1 || found instanceof AnswerTrouble, `cut at ${place}`).toBe(true);
  }
  // Whole lines without their end are a cut, and part of a line is no line at all.
  expect(() => read(bytes.slice(0, text.indexOf("\n\n") + 2))).toThrow(new AnswerTrouble("cut"));
  expect(() => read(bytes.slice(0, text.indexOf("\n\n") - 2))).toThrow(new AnswerTrouble("broken"));
});

test("bytes that are no text are never read, also where nothing would be believed anyway", async () => {
  const { bytes, read } = await recorded(), at = new TextDecoder().decode(bytes).indexOf('"object"');
  for (const odd of [[0xff], [0xe2, 0x82], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80]]) {
    expect(() => read(joined(bytes.subarray(0, at + 2), odd, bytes.subarray(at + 2))), odd.join()).toThrow(new AnswerTrouble("broken"));
    expect(() => read(joined(utf8(": "), odd, utf8("\n"), bytes)), `in a comment: ${odd.join()}`).toThrow(new AnswerTrouble("broken"));
  }
  // A mark of the byte order in front is a sign of its own, and a line that begins with it says nothing.
  expect(read(joined([0xef, 0xbb, 0xbf], utf8("data: x\n"), bytes)).calls.length).toBe(1);
});

test("a call is put together from its pieces, and an odd one is no call", async () => {
  const listed = async (...pieces: Json[]) => { const { bytes, read } = await recorded(says(...pieces)); return read(bytes).calls; }, part = (fields: Json): Json => ({ choices: [{ delta: { tool_calls: [fields] } }] });
  expect(await listed(part({ function: { name: "balance", arguments: "{}" } })), "without a number it is the first").toEqual([{ id: "call_0", name: "balance", arguments: "{}" }]);
  expect(await listed(...call(3, ["c", "price", "{}"]), ...call(1, ["a", "news", "{}"])), "in the order of their numbers").toEqual([{ id: "a", name: "news", arguments: "{}" }, { id: "c", name: "price", arguments: "{}" }]);
  await expect(listed(...call(0, ["a", "news", "{}"]), part({ function: { name: "x" } })), "no number, and it could be either").rejects.toThrow("broken");
  await expect(listed(...call(64, ["a", "news", "{}"]))).rejects.toThrow("broken");
  await expect(listed(...call(0, ["a", null, "{}"])), "nobody knows what to call").rejects.toThrow("broken");
  await expect(listed({ error: { message: "out of memory" } })).rejects.toThrow("stopped");
  expect(await listed({ error: null, choices: [] })).toEqual([]);
});

test("a list too old to judge by says so, and the other model is not asked for a proof of its own", async () => {
  const model = new PretendModel();
  expect(await trouble(model.door({ by: () => Promise.reject(new ProofTrouble("outOfDate", "list")) }))).toBe("outOfDate");
  expect([model.count("chat"), model.count("attestation")]).toEqual([0, 1]);
});

test("without a proof nothing is sent", async () => {
  const model = new PretendModel();
  expect(await trouble(model.door({ by: () => Promise.resolve([]) }))).toBe("notPrivate");
  expect([model.count("chat"), model.count("attestation")], "both models were asked for one").toEqual([0, 2]);
  // A proof made for somebody else's number, or an old one.
  const wire: Wire = (request, signal) => model.wire({ ...request, url: request.url.replace(/nonce=[0-9a-f]+/, `nonce=${"0".repeat(64)}`) }, signal);
  expect(await trouble(new NearDoor({ base: "https://model.example", admit: () => Promise.resolve({}), wire }, judge, new TestClock()))).toBe("notPrivate");
  expect(model.count("chat")).toBe(0);
  // An answer with no machines in it, or none that can be read.
  for (const [said, kind] of [["null", "notPrivate"], ['{"model_attestations":7}', "notPrivate"], ["<html>", "busy"]] as const) {
    const odd: Wire = async (request, signal) => (request.url.includes("attestation") ? { status: 200, pieces: (async function* () { yield utf8(said); })() } : model.wire(request, signal));
    expect(await trouble(new NearDoor({ base: "https://model.example", admit: () => Promise.resolve({}), wire: odd }, judge, new TestClock())), said).toBe(kind);
  }
  // Nobody to judge it by, such as Intel away: nothing is sent either.
  expect(await trouble(model.door({ by: () => Promise.reject(new Error("no papers")) }))).toBe("busy");
  expect(model.count("chat")).toBe(0);
});

test("every proof is asked for with a number of its own, and never for the key all machines share", async () => {
  const model = new PretendModel(), clock = new TestClock(), door = model.door({ clock });
  for (let round = 0; round < 3; round += 1) {
    await hear(door, hi);
    clock.time += 3_700_000;
  }
  const asked = model.requests.filter((one) => one.url.includes("attestation")).map((one) => one.url);
  expect(new Set(asked).size).toBe(3);
  // Letter for letter what the relay lets through (functions/relay/index.ts).
  for (const url of asked) expect(url).toMatch(/^https:\/\/model\.example\/v1\/attestation\/report\?model=z-ai\/glm-5\.3-flash&provider=near&signing_algo=ed25519&key_mode=ephemeral&nonce=[0-9a-f]{64}$/);
});

test("a proof serves for an hour", async () => {
  const model = new PretendModel(), clock = new TestClock(), door = model.door({ clock });
  await Promise.all(Array.from({ length: 5 }, () => door.warmUp()));
  await hear(door);
  expect(model.count("attestation"), "and everybody who comes at once shares one").toBe(1);
  clock.time += 1_700_000;
  await door.warmUp();
  expect(model.count("attestation")).toBe(1);
  // Opening the agent renews what would end in the middle of a talk.
  clock.time += 200_000;
  await door.warmUp();
  expect(model.count("attestation")).toBe(2);
  clock.time += 3_601_000;
  await hear(door);
  expect(model.count("attestation")).toBe(3);
  expect(new Set(model.asked.map((one) => textAt(one, "cache_salt"))).size, "a new proof brings a new salt").toBe(2);
});

test("a machine that is gone is replaced", async () => {
  const gone: Json = { error: { code: "stale_model_key" } }, full: Json = { error: { code: "ephemeral_replica_unavailable" } };
  const model = new PretendModel(refuses(409, gone), refuses(503, full), says(...words("Here."))), { pieces, trouble: none } = await hear(model.door());
  expect([said(pieces), none, model.count("attestation")], "two machines, then a new proof").toEqual(["Here.", null, 2]);
  expect(new Set(model.questions.slice(0, 2).map((one) => one.headers["X-Model-Pub-Key"])).size).toBe(2);
  // None of them ever takes it, even after a new proof. The shared key is not asked for, and the answer is not given in the open either.
  const never = PretendModel.refusing(409, gone, 8), busy = PretendModel.refusing(503, full, 8);
  expect([await trouble(never.door()), never.count("chat"), never.count("attestation")]).toEqual(["notPrivate", 8, 4]);
  expect(await trouble(busy.door())).toBe("busy");
  for (const one of [...never.requests, ...busy.requests]) expect(one.body !== null ? one.headers["X-Key-Mode"] === "ephemeral" : one.url.includes("key_mode=ephemeral")).toBe(true);
  // All of them started again, with new keys.
  const restarted = new PretendModel(), door = restarted.door();
  await hear(door);
  restarted.seeds = [crypto.getRandomValues(new Uint8Array(32))];
  expect([(await hear(door)).trouble, restarted.count("attestation")]).toEqual([null, 2]);
});

test("a refusal means what it says", async () => {
  // No money at NEAR, or too much to do: the second model is asked, and then it is busy.
  for (const status of [402, 429, 500, 503, 504, 546]) {
    const model = new PretendModel(refuses(status, { error: { code: "x" } }), refuses(status, "nothing"));
    expect([await trouble(model.door()), model.count("chat")], String(status)).toEqual(["busy", 2]);
  }
  const second = new PretendModel(refuses(500, "x"), says(...words("The other one.")));
  expect(said((await hear(second.door())).pieces)).toBe("The other one.");
  expect([textAt(second.asked[0], "model"), same(dig(second.asked[0], "chat_template_kwargs"), { enable_thinking: false })]).toEqual(["Qwen/Qwen3.8-27B", true]);
  // Nothing left for today, or nobody there: no other model helps.
  const spent = new PretendModel(refuses(429, { error: "limit", until: "2026-12-21T00:00:00.000Z" }));
  expect((await hear(spent.door())).trouble).toEqual({ kind: "dailyLimit", until: Date.parse("2026-12-21T00:00:00Z") });
  expect(spent.count("chat")).toBe(1);
  expect((await hear(new PretendModel(refuses(429, { error: "limit" })).door())).trouble, "a day from now when nobody says").toEqual({ kind: "dailyLimit", until: new TestClock().time + 86_400_000 });
  expect(await trouble(new PretendModel("silence").door())).toBe("offline");
  // The model's own machine stops in the middle: that comes locked too.
  const stopped = new PretendModel(says({ error: { message: "out of memory" } }), says(...words("Better.")));
  expect(said((await hear(stopped.door())).pieces)).toBe("Better.");
});

/** Not as on iPhone, where a phone registers once more: Telegram's word on who this is can't be had again without opening the app again, so it says so at once. */
test("a page that the server forgot has to be opened again", async () => {
  const no = refuses(401, { error: "device" }), model = new PretendModel(no, no);
  expect((await hear(model.door())).trouble).toEqual({ kind: "openAgain" });
  expect(model.count("chat"), "neither this model nor the other is asked again").toBe(1);
  expect(await trouble(new PretendModel(refuses(401, { error: "something else" }), refuses(401, {})).door())).toBe("busy");
  // It says who asks on every request, and somebody who can't asks nobody.
  let admitted = 0;
  const known = new PretendModel();
  await hear(known.door({ admit: () => Promise.resolve({ "X-Ryme-Who": String((admitted += 1)) }), base: "https://model.example/relay" }), hi);
  expect(known.requests.every((one) => one.url.startsWith("https://model.example/relay/v1/") && one.headers["X-Ryme-Who"] !== undefined)).toBe(true);
  const silent = new PretendModel();
  expect([await trouble(silent.door({ admit: () => Promise.reject(new Error("no")) })), silent.requests.length]).toEqual(["busy", 0]);
});

const settled = async (door: NearDoor): Promise<typeof door.receipts> => { await expect.poll(() => Object.values(door.receipts).reduce((sum, one) => sum + one, 0)).toBeGreaterThan(0); return door.receipts; };

test("a wrong receipt ends the proof", async () => {
  const honest = new PretendModel(), door = honest.door();
  await hear(door);
  expect(await settled(door)).toEqual({ good: 1, bad: 0, missing: 0 });
  await hear(door);
  expect(honest.count("attestation")).toBe(1);

  const model = new PretendModel(), other = model.door();
  model.seeds = model.seeds.slice(0, 1);
  model.bendReceipt = (receipt) => ({ ...(receipt as Record<string, Json>), text: "something else" });
  await hear(other);
  expect(await settled(other)).toEqual({ good: 0, bad: 1, missing: 0 });
  await hear(other);
  expect(model.count("attestation")).toBe(2);

  // One that never comes ends nothing. It is asked for three times.
  const late = new PretendModel(), last = late.door();
  late.hasReceipts = false;
  await hear(last);
  expect(await settled(last)).toEqual({ good: 0, bad: 0, missing: 1 });
  await hear(last);
  expect([late.count("signature") >= 3, late.count("attestation")]).toEqual([true, 1]);
});

test("a name that could lead elsewhere is never asked for a receipt", async () => {
  for (const name of ["../../../x", "a b", "abc", "x".repeat(121), "chat?x=1", "é".repeat(8), "Ab_-9"]) {
    const model = new PretendModel(says(...words("Hi."))), door = model.door();
    model.name = name;
    expect((await hear(door, hi)).trouble).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(model.count("signature"), name).toBe(name === "Ab_-9" ? 1 : 0);
  }
});

test("stopping stops the request too", async () => {
  const model = new PretendModel();
  let isStopped = false;
  const endless: Wire = async (request, signal) => {
    if (request.body === null) return model.wire(request, signal);
    return {
      status: 200,
      pieces: (async function* () {
        try {
          await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("Called off", "AbortError"))));
          yield new Uint8Array();
        } finally {
          isStopped = true;
        }
      })(),
    };
  };
  const stop = new AbortController(), door = new NearDoor({ base: "https://model.example", admit: () => Promise.resolve({}), wire: endless }, judge, new TestClock()), listening = hear(door, question, stop.signal);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(isStopped).toBe(false);
  stop.abort();
  // Whoever stopped it hears no trouble about it, and no other model is asked.
  await expect(listening).rejects.toMatchObject({ name: "AbortError" });
  expect([isStopped, model.count("chat"), model.count("attestation")]).toEqual([true, 0, 1]);

  // The same for somebody who just stops listening after the first word.
  let isLeft = false;
  const talking = new PretendModel(says(...words("One ", "two ", "three.")));
  const watched: Wire = async (request, signal) => {
    const answer = await talking.wire(request, signal);
    return request.body === null ? answer : { ...answer, pieces: (async function* () { try { yield* answer.pieces; } finally { isLeft = true; } })() };
  };
  for await (const _ of new NearDoor({ base: "https://model.example", admit: () => Promise.resolve({}), wire: watched }, judge, new TestClock()).ask(hi, new AbortController().signal)) break;
  expect(isLeft).toBe(true);
});

// Over a real connection: what fits from RelayLiveTests.swift. Ryme's relay in between is for its own tests, so the model's side stands right behind the port here.

let server: Server | null = null;
afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });
async function listen(serve: Parameters<typeof createServer>[1]): Promise<string> {
  server = createServer({ keepAlive: false }, serve!).listen(0, "127.0.0.1");
  await new Promise((resolve) => server!.once("listening", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("a talk over a real connection, and the receipts over both bodies hold", async () => {
  const many = Array.from({ length: 400 }, (_, index) => `word${index} `), model = new PretendModel(says(...call(0, ["a1", "price", '{"coin":'], [null, null, '"ETH"}'])), says(...words(...many)), says(...words("Short.")));
  const base = await listen((request, response) => {
    const parts: Uint8Array[] = [];
    request.on("data", (part: Uint8Array) => parts.push(part)).on("end", async () => {
      const proper = { "x-client-pub-key": "X-Client-Pub-Key", "x-model-pub-key": "X-Model-Pub-Key", "x-encryption-version": "X-Encryption-Version", "x-signing-algo": "X-Signing-Algo", "x-key-mode": "X-Key-Mode" };
      const headers = Object.fromEntries(Object.entries(proper).map(([small, name]) => [name, String(request.headers[small] ?? "")]));
      const answer = await model.wire({ url: `http://model.example${request.url}`, headers, body: request.method === "POST" ? Buffer.concat(parts).toString() : null, timeout: 1000 });
      response.writeHead(answer.status, { "Content-Type": "text/event-stream" });
      for await (const piece of answer.pieces) response.write(piece);
      response.end();
    });
  });
  const door = new NearDoor({ base, admit: () => Promise.resolve({}), wire: realWire }, judge, { ...new TestClock(), now: () => Date.now(), steady: () => performance.now(), pause: () => new Promise((resolve) => setTimeout(resolve, 20)) });
  await door.warmUp();
  const ask: ModelAsk = { ...question, messages: [{ role: "user", text: "what is it worth?" }] }, first = await hear(door, ask), [asked] = calls(first.pieces);
  expect([first.pieces.length, asked?.arguments]).toEqual([1, '{"coin":"ETH"}']);
  const second = await hear(door, { ...ask, messages: [...ask.messages, { role: "assistant", text: "", calls: [asked!] }, { role: "tool", text: "ETH $2,000", callId: asked!.id }] });
  expect([second.trouble, said(second.pieces)]).toEqual([null, many.join("")]);
  expect(said((await hear(door, ask)).pieces)).toBe("Short.");
  await expect.poll(() => door.receipts.good).toBe(3);
  expect([door.receipts.bad, model.count("attestation")]).toEqual([0, 1]);
});

test("the wire follows nobody elsewhere, gives up in time, and reads only so much", async () => {
  let asked = 0, isClosed = false;
  const base = await listen((request, response) => {
    asked += 1;
    if (request.url === "/moved") response.writeHead(302, { Location: "/other" }).end();
    else if (request.url === "/slow") void request;
    else if (request.url === "/stalls") response.writeHead(200).write("one");
    else if (request.url === "/long") {
      response.on("close", () => (isClosed = true)).writeHead(200);
      for (let megabyte = 0; megabyte < 12; megabyte += 1) response.write(Buffer.alloc(1 << 20));
      response.end();
    } else if (request.url === "/breaks") { response.writeHead(200, { "Content-Length": "10" }); response.write("one", () => response.destroy()); }
    else response.writeHead(418).end(request.headers["cookie"] ?? "plain");
  });
  const read = async (path: string, signal?: AbortSignal) => { const { status, pieces } = await realWire({ url: base + path, headers: {}, body: null, timeout: 200 }, signal); return `${status} ${new TextDecoder().decode(await wholeOf(pieces)).length}`; };
  expect(await read("/")).toBe("418 5");
  await expect(read("/moved")).rejects.toMatchObject({ name: "NoAnswer" });
  expect(asked, "the place it points to was not asked").toBe(2);
  for (const path of ["/slow", "/stalls", "/breaks", "/long"]) await expect(read(path), path).rejects.toMatchObject({ name: "NoAnswer" });
  // Nobody goes on sending.
  await expect.poll(() => isClosed).toBe(true);
  const stop = new AbortController(), stopped = read("/slow", stop.signal);
  setTimeout(() => stop.abort(), 20);
  await expect(stopped).rejects.toMatchObject({ name: "AbortError" });
  await expect(read("/", AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  server?.close();
  await expect(realWire({ url: "http://127.0.0.1:1", headers: {}, body: null, timeout: 200 })).rejects.toMatchObject({ name: "NoAnswer" });
});

// How long a question gets

/**
 * A full chat, ten lookups as long as a lookup may be, and a model that says a good deal before each of them: no real question is longer. The server takes none over `mostQuestion` in
 * functions/relay/index.ts, so a longer prompt has to be told there first. In letters of one byte to four.
 */
test.each(["incomprehensibilities", '"a"', "a\n\n\n\n\n\n\n\n\n", "непостижимость", "比特币的价格是多少呢", "\u{1FA99}"])("the longest question fits through the relay, in %j", (word) => {
  const now = Date.parse("2026-12-19T20:00:00Z"), mostLookup = 600, each = tokens(`${word} `.repeat(100)), long = (count: number) => `${word} `.repeat(Math.max(1, Math.floor((count * 100) / each)));
  const turn = (isMine: boolean, count: number, notes: string[] = []): SavedTurn => ({ isMine, text: long(count), date: now, cards: [], readOutside: false, notes, isStopped: false });
  const turns = [...Array.from({ length: 20 }, () => [turn(true, 780), turn(false, 380, [long(340)])]).flat(), turn(true, 780)], full = coins.map((coin) => ({ ...coin, balance: parseAmount("1234567.123456")! }));
  const moves = Array.from({ length: 300 }, (_, index): Activity => ({ id: String(index), what: { kind: "sent", amount: parseAmount("25")!, coin: "USDC", to: friend, network: networkOf("base") }, date: new Date(now - 86_400_000), status: { kind: "done" }, arrived: null, back: null }));
  const mine = turns.filter((one) => one.isMine).map((one) => one.text), snapshot = { coins: full, readAt: new Date(now), waitingNear: parseAmount("0")!, moving: new Set<string>() };
  const messages: ModelMessage[] = messagesFor({
    moment: { fresh: [], all: mine, snapshot, moves, limits: agreed, sawOutside: false, charts: new Map(), cards: [], offers: [], standing: null, isStandingOpen: false, networks }, facts: Array.from({ length: mostFacts }, () => long(60).slice(0, 200)), turns, now,
  });
  for (let round = 0; round < 5; round += 1) {
    const asked = [0, 1].map((one): ModelCall => ({ id: `call_${round}_${one}`, name: "explain", arguments: '{"text":"0x1ef57deda3841e94a3bf3a94a67f02b89dae4d9e9c9ab0e8c7d8ec1b8ab4ea62","network":"ethereum"}' }));
    messages.push({ role: "assistant", text: long(300), calls: asked }, ...asked.map((one): ModelMessage => ({ role: "tool", text: long(mostLookup), callId: one.id })));
  }
  const body = utf8(stableText(bodyOf({ messages, tools: specs, thinks: true }, models[0]!, "a".repeat(64)))), { locked } = lock(body, ed25519.getPublicKey(new Uint8Array(32).fill(1)), models[0]!.name, true, now);
  const size = utf8(stableText({ model: models[0]!.name, stream: true, encrypted_request: locked })).length, relay = readFileSync(new URL("../../../server/supabase/functions/relay/index.ts", import.meta.url), "utf8"), most = Number(/mostQuestion = (\d+) \* 1024/.exec(relay)![1]);
  // Not a small one by mistake: the prompt is cut to its budget, and what the tools said comes on top.
  expect(size / 1024).toBeGreaterThan(40);
  expect(size, `${Math.round(size / 1024)} KB of ${most}`).toBeLessThanOrEqual(most * 1024);
});

test("the body is one text, whoever writes it", () => {
  const body = stableText(bodyOf(hi, models[1]!, "s"));
  expect(body).toBe('{"cache_salt":"s","chat_template_kwargs":{"enable_thinking":false},"max_tokens":2000,"messages":[{"content":"hi","role":"user"}],"model":"Qwen/Qwen3.8-27B","stream":true,"temperature":0.3}');
  expect(stableText(parse(body))).toBe(body);
  expect(rolesOf(bodyOf({ ...hi, messages: [{ role: "system", text: "only rules" }] }, models[0]!, "s"))).toEqual(["system"]);
});
