import type { Clock } from "../engine/clock";
import type { Http } from "../engine/http";
import { Brain, type WalletWindow } from "./brain";
import type { AgentBrain, CandleSource } from "./contract";
import { Candles } from "./market/candles";
import { type ChatKey, ChatStore } from "./memory";
import { NearDoor } from "./sealed/near-door";
import { Papers } from "./sealed/papers";
import { shippedAt, shippedList } from "./sealed/shipped";
import { realWire } from "./sealed/wire";
import { Settings } from "./settings";
import type { Notes } from "./store";
import { Toolbox } from "./toolbox";
import { type Look, Web } from "./web";

export type { WalletWindow } from "./brain";
export { type ChatKey, chatKeyFrom } from "./memory";
export type { Notes } from "./store";
export { type Look, type LookAnswer, type LookQuestion, makeLook } from "./web";
export { cutKeys, findKey, keyMark, phraseMark, secretOf } from "./key-talk";
export { holdsSecret } from "./own-words";

/** Everything the agent needs from outside. It reaches for nothing itself. */
export interface Parts {
  readonly window: WalletWindow;
  /** The way to Ryme's relay, such as "https://...supabase.co/functions/v1/relay", and the headers that say who asks. */
  readonly door: { readonly relay: string; readonly headers: () => Promise<Readonly<Record<string, string>>> };
  readonly http: Http;
  readonly look: Look;
  /** Text on this phone. The chats go in there sealed with `chatKey`. */
  readonly notes: Notes;
  /** AES-GCM from the points key, as the wallet's `chatKey()` gives it, or the 32 bytes of `chatKeyFrom`. Null while there is no wallet, and then nothing is kept. */
  readonly chatKey: ChatKey;
  readonly clock: Clock;
}

/** One for the whole app: the limits of the services count per phone and not per question. */
const webs = new WeakMap<Look, Web>();
function webOf({ http, look, clock }: Pick<Parts, "http" | "look" | "clock">): Web {
  const web = webs.get(look) ?? new Web(http, look, clock);
  webs.set(look, web);
  return web;
}

export function makeBrain(parts: Parts): AgentBrain {
  const { window, door, notes, chatKey, clock, look } = parts, papers = new Papers(look, notes, clock, shippedList, { floor: shippedAt });
  return new Brain({
    door: new NearDoor({ base: door.relay.replace(/\/$/, ""), admit: door.headers, wire: realWire }, (proofs, model, nonce) => papers.keys(proofs, model, nonce), clock), tools: new Toolbox(webOf(parts), () => window.own()), window,
    store: new ChatStore(notes, chatKey), settings: new Settings(notes, chatKey), clock,
  });
}

/** Give it the same `look` as the brain, so both wait for the same turns. */
export const makeCandles = (parts: Pick<Parts, "http" | "look" | "clock">): CandleSource => new Candles(webOf(parts));
