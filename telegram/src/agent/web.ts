import type { Clock } from "../engine/clock";
import { type Http, NoAnswer } from "../engine/http";
import { type Json, parse, stableText } from "../engine/json";

/** A question for a service that the page itself may not reach. `to` is its name on the list in server/supabase/functions/look/hosts.ts, which is its host. */
export interface LookQuestion {
  readonly to: string;
  readonly path: string;
  /** Null for a GET. */
  readonly body: string | null;
  readonly timeout: number;
}
export interface LookAnswer {
  readonly status: number;
  readonly body: Uint8Array;
  /** By their names in small letters. Only those the list lets through. */
  readonly headers?: Readonly<Record<string, string>>;
}
/** Throws `NoAnswer` when nobody said anything. */
export type Look = (question: LookQuestion) => Promise<LookAnswer>;

export class WebTrouble extends Error {
  readonly kind: "notListed" | "busy" | "refused" | "unreadable";
  /** What the service answered, when it refused. */
  readonly status: number;
  constructor(kind: WebTrouble["kind"], status = 0) {
    super(`${kind} ${status || ""}`.trim());
    this.name = "WebTrouble";
    [this.kind, this.status] = [kind, status];
  }
}
export const isRefused = (error: unknown, ...statuses: number[]): boolean => error instanceof WebTrouble && error.kind === "refused" && statuses.includes(error.status);

/** Requests a second, and how many at once after a quiet while. Under the limits seen live. */
type Pace = readonly [perSecond: number, burst: number];
const quick: Pace = [5, 8], calm: Pace = [2, 4], slow: Pace = [1, 2];

/** The page may ask these itself: they are in the `connect-src` of vercel.json. */
const direct: ReadonlyMap<string, Pace> = new Map([
  ["1click.chaindefuser.com", calm], ["free.rpc.fastnear.com", quick], ["near.drpc.org", calm], ["api.hyperliquid.xyz", calm], ["api.kraken.com", slow], ["toncenter.com", [0.75, 1]],
]);
/** The others are asked through Ryme's server, which has the same list. */
const through: ReadonlyMap<string, Pace> = new Map([
  ["eth.drpc.org", quick], ["base.drpc.org", quick], ["arbitrum.drpc.org", quick], ["optimism.drpc.org", quick], ["polygon.drpc.org", quick], ["avalanche.drpc.org", quick], ["bsc.drpc.org", calm],
  ["ethereum-rpc.publicnode.com", quick], ["base-rpc.publicnode.com", quick], ["polygon-bor-rpc.publicnode.com", quick], ["bsc-rpc.publicnode.com", quick], ["mainnet.base.org", [4, 8]], ["arb1.arbitrum.io", quick],
  ["mainnet.optimism.io", [4, 8]], ["bsc-dataseed.bnbchain.org", quick], ["api.avax.network", quick], ["data-api.avax.network", calm], ["eth.blockscout.com", calm], ["base.blockscout.com", calm],
  ["arbitrum.blockscout.com", calm], ["explorer.optimism.io", calm], ["polygon.blockscout.com", calm], ["api.4byte.sourcify.dev", calm], ["api.gopluslabs.io", slow], ["metadata.services.blockscout.com", calm],
  ["api.mainnet-beta.solana.com", [4, 8]], ["solana-rpc.publicnode.com", quick], ["archival-rpc.mainnet.fastnear.com", calm], ["api.nearblocks.io", [0.5, 2]], ["mempool.space", quick], ["blockstream.info", calm],
  ["litecoinspace.org", calm], ["api.blockcypher.com", [100 / 3600, 4]], ["api.blockchair.com", [0.2, 2]], ["rest1.biggestfan.net", calm], ["api.blockchain.info", [0.1, 3]], ["mainnet.zcashexplorer.app", calm],
  ["api.zecblock.com", calm], ["api.trongrid.io", [2, 3]], ["tron-rpc.publicnode.com", quick], ["xrplcluster.com", quick], ["s1.ripple.com", calm], ["tonapi.io", slow], ["api.koios.rest", [3, 6]],
  ["graphql.mainnet.sui.io", calm], ["api.mainnet.aptoslabs.com", calm], ["horizon.stellar.org", calm], ["rpc.hyperliquid.xyz", calm], ["api.exchange.coinbase.com", quick], ["coins.llama.fi", calm],
  ["api.dexscreener.com", calm], ["api.geckoterminal.com", [0.2, 3]], ["www.theblock.co", slow], ["decrypt.co", slow], ["blockworks.com", slow], ["cointelegraph.com", slow], ["thedefiant.io", slow], ["crypto.news", slow],
  ["news.google.com", slow], ["api.trustedservices.intel.com", calm], ["certificates.trustedservices.intel.com", calm], ["github.com", calm],
]);
export const directHosts: readonly string[] = [...direct.keys()], throughHosts: readonly string[] = [...through.keys()];

const mostKept = 200, mostBytes = 4_000_000;
/** Longer than this nobody waits for a turn. */
const mostWait = 4000;

export interface Asking {
  /** How long the same question gets the same answer, in milliseconds. */
  readonly keep?: number;
  readonly timeout?: number;
}

/**
 * The door to every service that only answers questions: chains, prices, candles and news. It goes to the hosts on these lists, letter for letter, and nowhere else. No link from a chat, a
 * chain or a page can name another one, no answer can send it elsewhere, and nothing about this app or its owner goes along.
 */
export class Web {
  readonly clock: Clock;
  private readonly http: Http;
  private readonly look: Look;
  private readonly slots = new Map<string, { left: number; at: number }>();
  private readonly kept = new Map<string, { data: Uint8Array; until: number }>();

  constructor(http: Http, look: Look, clock: Clock) {
    [this.http, this.look, this.clock] = [http, look, clock];
  }

  async get(address: string, asking: Asking = {}): Promise<Json> {
    return read(await this.data(address, null, asking));
  }
  async post(address: string, body: Json, asking: Asking = {}): Promise<Json> {
    return read(await this.data(address, body, asking));
  }

  /** The bytes of an answer, for what isn't JSON. */
  async data(address: string, body: Json, { keep = 60_000, timeout = 8000 }: Asking = {}): Promise<Uint8Array> {
    const host = /^https:\/\/([a-z0-9.-]+)(?=\/|$)/.exec(address)?.[1] ?? "", pace = direct.get(host) ?? through.get(host);
    if (!pace) throw new WebTrouble("notListed");
    const said = body === null ? null : stableText(body), key = said === null ? address : `${address} ${said}`, old = this.kept.get(key);
    if (old && old.until > this.clock.steady()) return old.data;
    await this.turn(host, pace);
    const path = address.slice(8 + host.length) || "/";
    const answer = direct.has(host) ? await this.http({ url: address, method: said === null ? "GET" : "POST", body: said, timeout }) : await this.look({ to: host, path, body: said, timeout });
    if (answer.status === 429) {
      // It wants a rest, so the next question waits as well.
      this.slots.set(host, { left: 0, at: this.clock.steady() });
      throw new WebTrouble("busy");
    }
    // Some nodes put their answer about a wrong question under 4xx, and that is an answer too.
    if (answer.status < 200 || answer.status > 299) throw new WebTrouble("refused", answer.status);
    if (answer.body.length > mostBytes) throw new WebTrouble("unreadable");
    this.keepFor(keep, key, answer.body);
    return answer.body;
  }

  private async turn(host: string, [perSecond, burst]: Pace): Promise<void> {
    for (;;) {
      const now = this.clock.steady(), slot = this.slots.get(host) ?? { left: burst, at: now }, left = Math.min(burst, slot.left + (Math.max(0, now - slot.at) / 1000) * perSecond);
      this.slots.set(host, { left: left >= 1 ? left - 1 : left, at: now });
      if (left >= 1) return;
      const wait = ((1 - left) / perSecond) * 1000;
      if (wait > mostWait) throw new WebTrouble("busy");
      await this.clock.pause(Math.ceil(wait));
    }
  }

  private keepFor(life: number, key: string, data: Uint8Array): void {
    if (life <= 0 || data.length >= 1_000_000) return;
    this.kept.delete(key);
    this.kept.set(key, { data, until: this.clock.steady() + life });
    for (const old of this.kept.keys()) {
      if (this.kept.size <= mostKept) break;
      this.kept.delete(old);
    }
  }

  /** Nothing that was looked up stays behind after a log out. */
  forget(): void {
    this.kept.clear();
  }
}

function read(data: Uint8Array): Json {
  try {
    return parse(data);
  } catch {
    throw new WebTrouble("unreadable");
  }
}

/** Asks through Ryme's server. `admit` gives the headers that say who asks. */
export const makeLook = (server: string, admit: () => Promise<Readonly<Record<string, string>>>, ask: typeof fetch = (...call) => fetch(...call)): Look => async ({ to, path, body, timeout }) => {
  const headers = await admit();
  try {
    const answer = await ask(`${server}/look`, {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body === null ? { to, path } : { to, path, body }), credentials: "omit", cache: "no-store", redirect: "error",
      referrerPolicy: "no-referrer", signal: AbortSignal.timeout(timeout + 2000),
    });
    return { status: answer.status, body: new Uint8Array(await answer.arrayBuffer()), headers: Object.fromEntries(answer.headers) };
  } catch {
    throw new NoAnswer();
  }
};
