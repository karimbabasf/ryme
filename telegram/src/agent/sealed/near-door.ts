import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { type Clock, hours, type Moment, moment, since } from "../../engine/clock";
import { called, NoAnswer } from "../../engine/http";
import { type Json, num as number, stableText, tryParse } from "../../engine/json";
import { bytesOf } from "../chains/evm";
import { dateAt, dig, rows, textAt } from "../chains/json";
import { orNull } from "../chains/read";
import type { AgentTrouble } from "../contract";
import { DoorTrouble, type ModelAsk, type ModelDoor, type ModelMessage, type ModelPiece, specJson } from "../door";
import { AnswerReader, AnswerTrouble } from "./answer-reader";
import { hexOf } from "./der";
import { ProofTrouble } from "./hardware-proof";
import { lock, LockTrouble, random } from "./lock";
import { type Wire, type WireAnswer, wholeOf } from "./wire";

/** Where requests go, and what it takes to be let in there. */
export interface Line {
  /** Without a slash at its end. */
  readonly base: string;
  /** The headers that say who asks. */
  readonly admit: () => Promise<Readonly<Record<string, string>>>;
  readonly wire: Wire;
}

export interface Model {
  readonly name: string;
  /** How little it should think, which each of them is told in its own words. */
  readonly calm: Readonly<Record<string, Json>>;
  readonly calmer: Readonly<Record<string, Json>>;
}
const still = { chat_template_kwargs: { enable_thinking: false } };
/** The answer comes from the first. The second stands in while the first is away or can't prove itself. */
export const models: readonly Model[] = [
  { name: "z-ai/glm-5.3-flash", calm: { reasoning_effort: "low" }, calmer: { reasoning_effort: "low", thinking_token_budget: number(16) } }, { name: "Qwen/Qwen3.8-27B", calm: still, calmer: still },
];

/** The keys among these proofs that hold. */
export type Judge = (proofs: readonly Json[], model: string, nonce: Uint8Array) => Promise<readonly Uint8Array[]>;

interface Proof {
  /** One for each machine. The first is used for as long as it answers, because it remembers how the last question began. */
  keys: readonly Uint8Array[];
  /** Keeps this phone's questions apart from everybody else's inside the machine. It only ever travels inside the lock. */
  readonly salt: string;
  readonly made: Moment;
}

const life = hours(1), mostTokens = 2000, idOf = /^[A-Za-z0-9_-]{4,120}$/;
const hash = (text: string): string => hexOf(sha256(new TextEncoder().encode(text)));

/** This machine started again and knows the key no more, or it is too busy. */
class Gone extends Error {
  readonly isStale: boolean;
  constructor(isStale: boolean) {
    super("gone");
    this.isStale = isStale;
  }
}

/**
 * The way to the model at NEAR AI. Before anything is asked, the machine that will answer proves itself: a real sealed chip, NEAR's own system and programs on it, and a key that lives nowhere but in its
 * memory. The question is locked to that key on this phone, and the answer comes back locked to the question, so whoever carries them, Ryme's server too, sees sizes and times. When any of it doesn't
 * hold, nothing is sent. There is no other way through here, and none without the lock.
 */
export class NearDoor implements ModelDoor {
  /** How many receipts held, didn't, or never came. */
  readonly receipts = { good: 0, bad: 0, missing: 0 };
  private readonly line: Line;
  private readonly judge: Judge;
  private readonly clock: Clock;
  private readonly models: readonly Model[];
  private readonly proofs = new Map<string, Proof>();
  private readonly proving = new Map<string, Promise<Proof>>();

  constructor(line: Line, judge: Judge, clock: Clock, all: readonly Model[] = models) {
    [this.line, this.judge, this.clock, this.models] = [line, judge, clock, all];
  }

  /** Renews a proof that would run out in the middle of a talk. */
  async warmUp(): Promise<void> {
    await orNull(this.proofOf(this.models[0]!, life / 2));
  }

  async *ask(ask: ModelAsk, signal: AbortSignal): AsyncGenerator<ModelPiece> {
    const troubles: AgentTrouble[] = [];
    let hasSpoken = false;
    for (const model of this.models) {
      try {
        for await (const piece of this.answer(ask, model, signal)) {
          hasSpoken = true;
          yield piece;
        }
        return;
      } catch (error) {
        called(signal);
        const trouble = troubleOf(error);
        // Two models can't share one answer, and neither can help without a network or with nothing left for today.
        if (hasSpoken || (trouble.kind !== "busy" && trouble.kind !== "notPrivate")) throw new DoorTrouble(trouble);
        troubles.push(trouble);
      }
    }
    throw new DoorTrouble({ kind: troubles.some((one) => one.kind === "busy") ? "busy" : "notPrivate" });
  }

  // One question

  private async *answer(ask: ModelAsk, model: Model, signal: AbortSignal): AsyncGenerator<ModelPiece> {
    let last: Gone | null = null;
    // Every machine there is a proof of, and then one new proof. Nothing has been shown by then: a machine says this before its first word.
    for (let round = 0; round < 2; round += 1) {
      const { keys, salt } = await this.proofOf(model, life);
      for (const key of keys) {
        try {
          yield* this.send(ask, model, key, salt, signal);
          return;
        } catch (error) {
          if (!(error instanceof Gone)) throw error;
          last = error;
          this.retire(key, model.name);
        }
      }
    }
    // The key that all machines share would still open, and it is never asked for.
    throw new DoorTrouble({ kind: last?.isStale ? "notPrivate" : "busy" });
  }

  private async *send(ask: ModelAsk, model: Model, key: Uint8Array, salt: string, signal: AbortSignal): AsyncGenerator<ModelPiece> {
    const question = lock(new TextEncoder().encode(stableText(bodyOf(ask, model, salt))), key, model.name, true, this.clock.now()), body = stableText({ model: model.name, stream: true, encrypted_request: question.locked });
    const headers = {
      "Content-Type": "application/json", Accept: "text/event-stream", "X-Signing-Algo": "ed25519", "X-Client-Pub-Key": question.replyKey, "X-Model-Pub-Key": hexOf(key), "X-Encryption-Version": "4", "X-Key-Mode": "ephemeral",
      // One message can take several calls. The first one says so, for the count of messages.
      ...(ask.thinks && ask.messages.at(-1)?.role === "user" ? { "X-Message-Start": "1" } : {}),
    };
    const reader = new AnswerReader(question), answer = await this.open({ path: "/v1/chat/completions", headers, body, timeout: 60_000 }, signal);
    for await (const bytes of answer.pieces) {
      const text = reader.take(bytes);
      if (text !== "") yield { kind: "text", text };
    }
    called(signal);
    for (const call of reader.finish()) yield { kind: "call", call };
    if (reader.id !== null && idOf.test(reader.id)) void this.checkReceipt(reader.id, `${model.name}:${hash(body)}:${reader.hash}`, key, model.name);
  }

  // The proof

  private async proofOf(model: Model, younger: number): Promise<Proof> {
    const old = this.proofs.get(model.name), running = this.proving.get(model.name);
    if (old && old.keys.length > 0 && since(old.made, this.clock) < younger) return old;
    // Whoever comes while it is being made gets the same one.
    if (running) return running;
    const proving = this.prove(model.name).finally(() => this.proving.delete(model.name));
    this.proving.set(model.name, proving);
    const proof = await proving;
    this.proofs.set(model.name, proof);
    return proof;
  }

  /** Every machine has to answer for a number this phone has just thought up, so an old proof can't be shown again. */
  private async prove(model: string): Promise<Proof> {
    const nonce = random(32), said = await this.get(`/v1/attestation/report?model=${model}&provider=near&signing_algo=ed25519&key_mode=ephemeral&nonce=${hexOf(nonce)}`);
    const keys = await this.judge(rows(said, "model_attestations"), model, nonce);
    if (keys.length === 0) throw new DoorTrouble({ kind: "notPrivate" });
    return { keys: keys.map((key) => ({ key, at: random(4).join() })).sort((a, b) => (a.at < b.at ? -1 : 1)).map(({ key }) => key), salt: hexOf(random(32)), made: moment(this.clock) };
  }

  private retire(key: Uint8Array, model: string): void {
    const proof = this.proofs.get(model);
    if (proof) proof.keys = proof.keys.filter((one) => hexOf(one) !== hexOf(key));
  }

  // The receipt

  /**
   * The model signs what it was sent and what it said. The lock has proven both by now, so nobody waits for this. A receipt that is wrong ends the proof it goes with, and the next question needs a new
   * one.
   */
  private async checkReceipt(id: string, text: string, key: Uint8Array, model: string): Promise<void> {
    // It is written down a moment after the last word.
    for (const pause of [300, 1000, 3000]) {
      await this.clock.pause(pause);
      const said = await orNull(this.get(`/v1/signature/${id}?signing_algo=ed25519`));
      if (said === null || dig(said, "signature") === undefined) continue;
      if (isGood(said, text, key)) this.receipts.good += 1;
      else {
        this.receipts.bad += 1;
        this.retire(key, model);
      }
      return;
    }
    this.receipts.missing += 1;
  }

  // Requests

  private async get(path: string): Promise<Json> {
    const answer = await this.open({ path, headers: { Accept: "application/json" }, body: null, timeout: 20_000 }), said = tryParse(await wholeOf(answer.pieces));
    // Any JSON is an answer, also a null, which has no machines in it. What isn't JSON is no answer.
    if (said === undefined) throw new DoorTrouble({ kind: "busy" });
    return said;
  }

  private async open({ path, headers, body, timeout }: { path: string; headers: Readonly<Record<string, string>>; body: string | null; timeout: number }, signal?: AbortSignal): Promise<WireAnswer> {
    const { base, admit, wire } = this.line;
    // A name that stands for another model would go to a machine that has proven nothing.
    const answer = await wire({ url: base + path, headers: { ...headers, "X-No-Aliasing": "true", ...(await admit()) }, body, timeout }, signal);
    if (answer.status === 200) return answer;
    const said = tryParse(await wholeOf(answer.pieces)), word = textAt(said, "error.code") ?? textAt(said, "error");
    // Telegram's word on who this is can't be had again without opening the app again.
    if (answer.status === 401 && word === "device") throw new DoorTrouble({ kind: "openAgain" });
    if (answer.status === 409 || word === "ephemeral_replica_unavailable") throw new Gone(answer.status === 409);
    if (word === "limit") throw new DoorTrouble({ kind: "dailyLimit", until: dateAt(said, "until") ?? this.clock.now() + 86_400_000 });
    throw new DoorTrouble({ kind: "busy" });
  }
}

/** Everything that is asked, before it is locked. */
export function bodyOf(ask: ModelAsk, model: Model, salt: string): Json {
  // Some models want their rules in one piece, and in front.
  const count = ask.messages.findIndex((one) => one.role !== "system"), rules = ask.messages.slice(0, count < 0 ? undefined : count), rest = count < 0 ? [] : ask.messages.slice(count);
  const messages: ModelMessage[] = [...(rules.length === 0 ? [] : [{ role: "system" as const, text: rules.map((one) => one.text).join("\n\n") }]), ...rest];
  return {
    model: model.name, stream: true, messages: messages.map(messageJson), max_tokens: number(mostTokens), temperature: number(0.3), cache_salt: salt,
    ...(ask.tools.length === 0 ? {} : { tools: ask.tools.map(specJson), tool_choice: "auto" }), ...(ask.thinks ? model.calm : model.calmer),
  };
}
/** As the model's side wants it written. */
const messageJson = ({ role, text, calls = [], callId }: ModelMessage): Json => ({
  role, content: text, ...(calls.length === 0 ? {} : { tool_calls: calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })) }), ...(callId === undefined ? {} : { tool_call_id: callId }),
});

export function isGood(receipt: Json, text: string, key: Uint8Array): boolean {
  const signature = bytesOf((textAt(receipt, "signature") ?? "-").replace(/^0x/, ""));
  if (textAt(receipt, "signature_kind") !== "provider_tee" || textAt(receipt, "signing_algo") !== "ed25519" || textAt(receipt, "signing_address")?.toLowerCase() !== hexOf(key) || textAt(receipt, "text") !== text || signature?.length !== 64) return false;
  try {
    return ed25519.verify(signature, new TextEncoder().encode(text), key);
  } catch {
    return false;
  }
}

/** What went wrong, in the words the agent has for it. */
function troubleOf(error: unknown): AgentTrouble {
  if (error instanceof DoorTrouble) return error.trouble;
  if (error instanceof NoAnswer) return { kind: "offline" };
  // Cut off or stopped is no harm to anybody's secrets. Anything else about the lock is.
  if (error instanceof AnswerTrouble) return { kind: error.kind === "broken" ? "notPrivate" : "busy" };
  // NEAR's list is too old to judge by: no other model would fare better, and waiting a moment doesn't help.
  if (error instanceof ProofTrouble && error.kind === "outOfDate") return { kind: "outOfDate" };
  return { kind: error instanceof LockTrouble || error instanceof ProofTrouble ? "notPrivate" : "busy" };
}

