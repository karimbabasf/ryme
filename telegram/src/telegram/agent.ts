import { makeBrain, makeCandles, makeLook, type WalletWindow } from "../agent";
import { realClock } from "../engine/clock";
import { config } from "../engine/config";
import { realHttp } from "../engine/http";
import type { AgentParts } from "../ui/agent/seat";
import type { WalletService, WalletSnapshot } from "../wallet";
import type { Store } from "./phone";
import { initData } from "./webapp";

/**
 * The real brain and candles for this wallet, as the agent's tab asks for them. Loaded with the tab, so none of it is in the first load. Without Ryme's server
 * nobody answers, as in a build that has none. `server` is ".../functions/v1"; only the sample wallet names another one.
 */
export function agentParts(service: WalletService, notes: Store, server = config.server): AgentParts {
  if (!server) return { brain: null, candles: null };
  // Telegram's word on who is asking. Without it the server says no, and the agent says why.
  const headers = async (): Promise<Record<string, string>> => {
    const said = initData();
    return said ? { "X-Ryme-Telegram": said } : {};
  };
  const look = makeLook(server, headers), clock = realClock, http = realHttp;
  const window: WalletWindow = {
    snapshot: () => recent(service),
    // What is on record, newest first. Nobody is asked about what is still open.
    moves: () => service.history().catch(() => []),
    own: async () => service.ownAddresses(),
    networks: (address) => service.networksFor(address),
  };
  const brain = makeBrain({ window, door: { relay: `${server}/relay`, headers }, http, look, notes, chatKey: () => service.chatKey(), clock });
  return { brain, candles: makeCandles({ http, look, clock }) };
}

/** A balance of the last half minute is good enough to talk about, and an older one is better than a long wait. As `recent()` in LiveWallet.swift. */
async function recent(service: WalletService): Promise<WalletSnapshot | null> {
  const last = service.lastSnapshot();
  if (last && Math.abs(Date.now() - last.readAt.getTime()) < 30_000) return last;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), 3_000)));
  const fresh = await Promise.race([service.snapshot().catch(() => null), late]).finally(() => clearTimeout(timer));
  return fresh ?? service.lastSnapshot();
}
