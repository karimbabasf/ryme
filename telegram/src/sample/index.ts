import type { Phone } from "../telegram/phone";
import { patience } from "../ui/agent/cards/money";
import { agentOf } from "../ui/agent/model";
import type { AgentParts } from "../ui/agent/seat";
import type { WalletModel } from "../ui/model";
import type { WalletService } from "../wallet";
import { month, SampleBrain, sampleChats } from "./agent";
import { type Mood, sampleCandles } from "./agentCandles";
import { type PointsCase, pointsCases } from "./points";
import { pretendTelegram } from "./telegram";
import { type SampleState, sampleWallet, states } from "./wallet";

/**
 * Runs the app on pretend money. In the address:
 * `sample=<state>` picks the state (see `states`), `open` skips the lock, `fast` removes the waits,
 * `face=touch|finger` renames the lock, `platform=android` changes the phone, `points=<case>` picks how the points server is doing.
 *
 * For the agent: `say=<words>` opens its tab and says them at once, `ask-first` (no yes yet), `saved` (a chat from before), `messages=100`, `no-brain`,
 * `candles=slow|none|old`, `paid` (two more sends that arrived) and `short-prices` (a price is old after four seconds). The words are in SampleBrain.
 * `real=<server>/functions/v1`: the real brain in place of SampleBrain, asking that server.
 */
export async function startSample(): Promise<{ service: WalletService; face: Phone["face"]["name"]; opens: boolean; talks: (model: WalletModel) => void }> {
  const query = new URLSearchParams(location.search);
  const asked = query.get("sample") as SampleState | null;
  const state = asked && states.includes(asked) ? asked : "full";
  const telegram = pretendTelegram(query.get("platform") ?? "ios");
  const points = query.get("points") as PointsCase | null;
  // An open wallet has been through the first pages, where its owner is asked.
  const service = sampleWallet(state, query.has("fast"), { isPaid: query.has("paid"), lasts: query.has("short-prices") ? 4 : 30 }, points && pointsCases.includes(points) ? points : state === "full" ? "full" : "new", query.has("open"));
  Object.assign(window, { ryme: { ...telegram, calls: service.calls } });
  const face = { touch: "Touch ID", finger: "fingerprint", none: "biometrics" } as const;
  if (query.has("short-prices")) patience.ms = 4_000;
  const talks = (model: WalletModel) => {
    const isFast = query.has("fast"), count = Number(query.get("messages")), long = count > 0 ? month(count) : null;
    const brain = query.has("no-brain") ? null : new SampleBrain({ isFast, isAgreed: !query.has("ask-first") && state !== "new", hasSaved: query.has("saved") });
    const chats = [...(long ? [long] : []), ...sampleChats()], candles = sampleCandles((query.get("candles") ?? "good") as Mood, isFast);
    model.agent.source = async () => ({ brain, candles, chats: brain ? chats : [] });
    // For test/ui/ticks.mjs, which ticks prices on purpose.
    Object.assign(window, { brain: brain?.log, wallet: model });
    // The real brain on this pretend wallet, with Ryme's server at `real=<.../functions/v1>`, such as a pretend one.
    const real = query.get("real");
    if (real !== null) {
      const notes = new Map<string, string>(), kept = { get: async (key: string) => notes.get(key) ?? null, set: async (key: string, value: string) => void notes.set(key, value), remove: async (key: string) => void notes.delete(key) };
      let parts: Promise<AgentParts> | null = null;
      model.agent.source = () => (parts ??= import("../telegram/agent").then(({ agentParts }) => agentParts(service, kept, real)));
      Object.assign(window, { agentNotes: notes });
    }
    const words = query.get("say");
    if (words === null && !long) return;
    // Once the page is there, as if somebody had typed it.
    setTimeout(async () => {
      const agent = await agentOf(model.agent);
      if (long) agent.open(long);
      model.turn("agent");
      if (words) setTimeout(() => agent.send(words), isFast ? 100 : 600);
    }, 700);
  };
  return { service, face: face[query.get("face") as keyof typeof face] ?? "Face ID", opens: query.has("open"), talks };
}
