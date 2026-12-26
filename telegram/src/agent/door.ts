import type { Json } from "../engine/json";
import type { AgentTrouble } from "./contract";

export interface ModelCall {
  readonly id: string;
  readonly name: string;
  /** JSON, as the model wrote it. */
  readonly arguments: string;
}
export interface ModelMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly text: string;
  readonly calls?: readonly ModelCall[];
  /** The call this answers, for a tool. */
  readonly callId?: string;
}
/** A tool as the model sees it. */
export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  /** JSON Schema. */
  readonly parameters: Json;
}
export const specJson = ({ name, description, parameters }: ToolSpec): Json => ({ type: "function", function: { name, description, parameters } });

export interface ModelAsk {
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolSpec[];
  /** Off for a second try, when the first one was all thinking and no answer. */
  readonly thinks: boolean;
}
export type ModelPiece = { kind: "text"; text: string } | { kind: "call"; call: ModelCall };

/**
 * The way to the model and back. Whoever implements it has made sure that nobody on the way can read what is asked or answered, and that it is the model it says it is. There is no way to ask in the
 * open: without that proof it throws a `DoorTrouble`.
 */
export interface ModelDoor {
  /** Gets the proof ready, so the first question doesn't wait for it. */
  warmUp(): Promise<void>;
  /** Words come as they are written. A call comes only once the whole answer has been checked to its end. */
  ask(ask: ModelAsk, signal: AbortSignal): AsyncIterable<ModelPiece>;
}

export class DoorTrouble extends Error {
  readonly trouble: AgentTrouble;
  constructor(trouble: AgentTrouble) {
    super(trouble.kind);
    this.name = "DoorTrouble";
    this.trouble = trouble;
  }
}
