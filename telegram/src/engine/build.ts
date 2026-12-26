import type { Phone, Secrets } from "../telegram/phone";
import type { Clock } from "./clock";
import { config } from "./config";
import { type Fee, rymeFee } from "./fee";
import { type Http, NoAnswer } from "./http";
import { wantedFor } from "./activity";
import { Ledger } from "./ledger";
import type { Locks } from "./locks";
import { NearRpc } from "./near-rpc";
import { OneClick } from "./one-click";
import { Hyperliquid, Kraken } from "./prices";
import { LiveWallet } from "./service";
import { MoveStore } from "./store";
import { Toncenter } from "./toncenter";
import { Vault } from "./vault";
import { Wallet } from "./wallet";

/** Everything the engine touches outside itself. The tests put a pretend one in its place. */
export interface Outside {
  readonly phone: Phone;
  readonly http: Http;
  readonly clock: Clock;
  readonly locks: Locks;
  readonly signingKey?: string;
  readonly hardness?: { readonly N: number; readonly r: number; readonly p: number };
  readonly fee?: Fee | null;
  readonly patience?: () => Promise<void>;
  readonly server?: string | null;
  readonly who?: () => string | null;
}

const twoSeconds = () => new Promise<void>((resolve) => setTimeout(resolve, 2_000));

/** This Telegram keeps no secrets. `open` says so, and nothing else gets this far. */
const never = () => Promise.reject(new Error("UNSUPPORTED"));
const nowhere: Secrets = { get: never, set: never, remove: never, isLeftBehind: never, bringBack: never, clear: never };

/** A part of the app that could not be fetched is a network that did not answer. */
const loadTon = () => import("./ton-message").catch(() => Promise.reject(new NoAnswer()));

export function build({ phone, http, clock, locks, signingKey, hardness, fee = rymeFee, patience = twoSeconds, server = config.server, who = () => null }: Outside): { service: LiveWallet; wallet: Wallet; vault: Vault; store: MoveStore } {
  const store = new MoveStore(phone.notes, locks, clock, (move) => {
    const wanted = wantedFor(move);
    if (wanted) phone.messages.want(wanted);
  }), rpc = new NearRpc(http, clock);
  const vault = new Vault({
    phone,
    secrets: phone.secrets ?? nowhere,
    clock,
    locks,
    tonAddress: async (key) => (await loadTon()).addressOf(key),
    time: async () => (await rpc.finalBlock()).time,
    ...(hardness ? { hardness } : {}),
  });
  const wallet = new Wallet({
    vault,
    store,
    clock,
    notes: phone.notes,
    oneClick: new OneClick({ http, clock, ...(signingKey === undefined ? {} : { key: signingKey }) }),
    ledger: new Ledger(rpc),
    markets: new Hyperliquid(http, clock),
    dollars: new Kraken(http, clock),
    center: new Toncenter(http, clock),
    ton: loadTon,
    fee,
    patience,
  });
  const service = new LiveWallet({ phone, wallet, store, clock, warmUp: () => void loadTon().catch(() => undefined), http, server, who });
  return { service, wallet, vault, store };
}
