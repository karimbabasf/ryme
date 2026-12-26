import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, base64, hex } from "@scure/base";
import { Cell, loadMessage, loadMessageRelaxed } from "@ton/core";
import { readTon, writeTon } from "../src/engine/addresses";
import { build, type Outside } from "../src/engine/build";
import { type Clock, fromIso, iso } from "../src/engine/clock";
import { gramAsset } from "../src/engine/coins";
import { type Http, NoAnswer } from "../src/engine/http";
import { at, type Json, type JsonObject, list, num, number, parse, stableText, text, units } from "../src/engine/json";
import { nearText } from "../src/engine/keys";
import { makeLocks } from "../src/engine/locks";
import { signedText } from "../src/engine/quote";
import { payloadHash } from "../src/engine/transfer";
import { type Gate, PretendPhone, tick } from "./pretend-phone";
import { goodAddresses } from "./support";

export const usdcNear = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
export const usdcBase = "nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near";
export const eth = "nep141:eth.omft.near";
export const near = "nep141:wrap.near";
export const memo = "1234567890";

interface Listed {
  symbol: string;
  chain: string;
  decimals: number;
  price: number | null;
  contract?: string;
}

type Handover = "accepted" | "acceptedButSilent" | "lost" | "refused";

/** Replaces or takes out the value at a path. */
export function setting(json: Json | undefined, path: string[], value: Json | undefined): Json {
  const [first, ...rest] = path, fields: Record<string, Json> = { ...(json as JsonObject) };
  const next = rest.length === 0 ? value : setting(fields[first!] ?? {}, rest, value);
  if (next === undefined) delete fields[first!];
  else fields[first!] = next;
  return fields;
}

/** A stand-in for 1Click's signing key. */
export class Venue {
  /** One of its own for each test. `tools/prove-book.sh` gives both apps the same, as they have the same 1Click. */
  private readonly secret = process.env.BOOK_VENUE ? hex.decode(process.env.BOOK_VENUE) : ed25519.utils.randomSecretKey();
  readonly publicKey = nearText(ed25519.getPublicKey(this.secret));
  sign(answer: Json): Json {
    return setting(answer, ["signature"], nearText(ed25519.sign(new TextEncoder().encode(signedText(answer)), this.secret)));
  }
}

interface TonAccount {
  balance: bigint;
  seqno: number;
  key: Uint8Array | null;
  /** Sends back what it is sent, as a contract that does not want it does. */
  refuses?: boolean;
}

/** The app asks its own address without a host. */
const whole = (url: string): URL => new URL(url, "https://ryme-telegram.vercel.app");

/**
 * 1Click, NEAR, Hyperliquid and TON in memory, answering in the shapes the real ones were recorded in. It signs its quotes
 * with a key of its own, checks our signatures before it moves anything, and lets each message run once.
 */
export class PretendNetwork {
  readonly venue = new Venue();
  now = 1_797_665_415_000;
  private steady = 0;

  // 1Click
  assets = new Map<string, Listed>([
    [usdcNear, { symbol: "USDC", chain: "near", decimals: 6, price: 1, contract: "17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1" }],
    [usdcBase, { symbol: "USDC", chain: "base", decimals: 6, price: 1, contract: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" }],
    [eth, { symbol: "ETH", chain: "eth", decimals: 18, price: 2000 }],
    [near, { symbol: "wNEAR", chain: "near", decimals: 24, price: 2.5, contract: "wrap.near" }],
    [gramAsset, { symbol: "GRAM", chain: "ton", decimals: 9, price: 2 }],
    ["nep245:v2_1.omni.hot.tg:1117_3tsdfyziyc7EJbP2aULWSKU4toBaAcN4FdTgfm5W1mC4ouR", { symbol: "USDT", chain: "ton", decimals: 6, price: 1, contract: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs" }],
    ["nep141:btc.omft.near", { symbol: "BTC", chain: "btc", decimals: 8, price: 100_000 }],
    ["1cs_v1:btc:native:coin", { symbol: "BTC", chain: "btc", decimals: 8, price: 100_000 }],
    ["nep141:nbtc.bridge.near", { symbol: "BTC", chain: "near", decimals: 8, price: 100_000, contract: "nbtc.bridge.near" }],
    ["nep245:v2_1.omni.hot.tg:1100_111bzQBB5v7AhLyPMDwS8uJgQV24KaAPXtwyVWu2KXbbfQU6NXRCz", { symbol: "XLM", chain: "stellar", decimals: 7, price: 0.12 }],
  ]);
  /** The share of its value every quote gives up. */
  loss = 0.002;
  leastDeposit = 150_000n;
  /** Nobody quotes fewer units than this. */
  leastSwap = 0n;
  /** Addresses the next deposits get, in order, instead of the one good one per network. */
  depositAddresses: string[] = [];
  memoIsMissing = false;
  memoIsForced = false;
  /** Changes an answer before it is signed, and after. */
  bend: (answer: Json) => Json = (answer) => answer;
  tamper: (answer: Json) => Json = (answer) => answer;
  refusal: string | null = null;
  submit: Handover = "accepted";
  readonly quotes = new Map<string, Json>();
  readonly submitted: Json[] = [];
  readonly statuses = new Map<string, Json>();

  // NEAR
  holdings = new Map<string, bigint>();
  readonly usedNonces = new Set<string>();
  salt = "252812b3";
  validSalts = new Set(["252812b3"]);
  height = 100_000_000;
  accounts = new Map<string, bigint>([["root.near", 1n]]);
  keyNonce = 41n;
  wrapped = 0n;
  isRegistered = true;
  /** What NEAR says about a transaction, or null while it says nothing. */
  transaction: Json = null;
  readonly broadcasts: string[] = [];

  // TON, by raw address
  readonly ton = new Map<string, TonAccount>();
  tonSubmit: Handover | "busy" = "accepted";
  /** Takes messages and puts none in a block until `mine()`. */
  isTonStuck = false;
  readonly tonFee = 500_000n;
  readonly tonMessages: string[] = [];
  readonly tonPayments: { to: string; units: bigint; bounce: boolean; comment: string }[] = [];
  private pending: string[] = [];
  private tonRows: { account: string; time: number; row: JsonObject }[] = [];

  /** What NEAR Intents has closed, as its status page writes it. */
  incidents: Json[] = [];

  /** Hosts and routes that do not answer. */
  silent = new Set<string>();
  readonly requests: { url: string; body: string | null }[] = [];
  /** Holds back the next answer of a route, already made, until the test lets it go. */
  slow = new Map<string, Gate>();

  get sent(): string[] {
    return this.requests.map(({ url }) => whole(url).pathname.split("/").at(-1)!);
  }
  count = (route: string): number => this.sent.filter((one) => one === route).length;

  readonly clock: Clock = {
    now: () => this.now,
    steady: () => this.steady,
    pause: async (milliseconds) => {
      this.steady += milliseconds;
      await tick();
    },
  };

  http: Http = async ({ url, body }) => {
    this.requests.push({ url, body });
    const { host, pathname } = whole(url), route = pathname.split("/").at(-1)!;
    const gate = this.slow.get(route);
    this.slow.delete(route);
    if (this.silent.has(host) || this.silent.has(route)) throw new NoAnswer();
    const [status, answer] = this.answer(whole(url), route, body === null ? null : parse(body));
    await tick();
    await gate?.wait();
    return { status, body: new TextEncoder().encode(stableText(answer)) };
  };

  /** The app on that phone. Two of these over one phone are two copies of it. */
  app(phone = new PretendPhone(), more: Partial<Outside> = {}) {
    const made = build({
      phone, http: this.http, clock: this.clock, locks: makeLocks(navigator.locks), signingKey: this.venue.publicKey, hardness: { N: 2, r: 8, p: 1 },
      // No fee, no points server, and all the patience there is, unless a test is about them.
      fee: null, server: null, patience: () => new Promise(() => undefined), ...more,
    });
    return { ...made, phone, net: this as PretendNetwork };
  }

  // What happens next

  /** 1Click finishes everything it was handed: the receiver is credited, or paid on another chain with a hash to show. */
  settle(payout: string | null = "0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041"): void {
    for (const [address, quote] of this.quotes) {
      if (at(this.statuses.get(address), "status") !== "PROCESSING") continue;
      const out = at(quote, "quote", "amountOut")!, asset = text(at(quote, "quoteRequest", "destinationAsset"))!;
      const isPaidOut = at(quote, "quoteRequest", "recipientType") === "DESTINATION_CHAIN";
      if (!isPaidOut) this.holdings.set(asset, (this.holdings.get(asset) ?? 0n) + units(out)!);
      else if (asset === gramAsset) this.payTon(text(at(quote, "quoteRequest", "recipient"))!, units(out)!);
      this.report(address, "SUCCESS", {
        amountIn: at(quote, "quote", "amountIn")!,
        amountOut: out,
        destinationChainTxHashes: isPaidOut && payout !== null ? [{ hash: payout, explorerUrl: "" }] : [],
      });
    }
  }

  report(address: string, status: string, details: JsonObject = {}): void {
    const empty = { amountOut: null, depositedAmount: null, refundedAmount: "0", destinationChainTxHashes: [] };
    this.statuses.set(address, { status, updatedAt: iso(this.now), swapDetails: { ...empty, ...details } });
  }

  payTon(address: string, value: bigint, key: Uint8Array | null = null): void {
    const raw = readTon(address)!.raw, account = this.ton.get(raw) ?? { balance: 0n, seqno: 0, key };
    this.ton.set(raw, { ...account, balance: account.balance + value });
  }

  // Answers

  private answer(url: URL, route: string, body: Json): [number, Json] {
    switch (url.host) {
      case "ryme-telegram.vercel.app":
        return [200, { activeIncidentCount: num(this.incidents.length), activeIncidents: this.incidents, recentlyResolved: [] }];
      case "1click.chaindefuser.com":
        return this.oneClick(url, route, body);
      case "free.rpc.fastnear.com":
      case "near.drpc.org":
        return [200, this.near(body)];
      case "api.hyperliquid.xyz":
        return [200, this.market(body)];
      case "api.kraken.com":
        return [200, this.dollar(url)];
      case "toncenter.com":
        return this.toncenter(url, route, body);
      default:
        throw new Error(`The app called a host it may not: ${url.host}`);
    }
  }

  private oneClick(url: URL, route: string, body: Json): [number, Json] {
    const no = (message: string): [number, Json] => [400, { message }];
    if (route === "tokens") {
      return [200, [...this.assets].map(([assetId, one]) => ({
        assetId, symbol: one.symbol, blockchain: one.chain, decimals: num(one.decimals), price: num(one.price ?? 0), contractAddress: one.contract ?? null,
      }))];
    }
    if (route === "quote") return this.refusal === null ? this.quote(body as JsonObject, no) : no(this.refusal);
    if (route === "submit-intent") return this.take(body, no);
    const address = url.searchParams.get("depositAddress")!, status = this.statuses.get(address);
    // The real one does not find an address with a memo unless it is asked for with it.
    const isFound = (text(at(this.quotes.get(address), "quote", "depositMemo")) ?? null) === url.searchParams.get("depositMemo");
    return status !== undefined && isFound ? [200, status] : [404, { message: `Deposit address ${address} not found` }];
  }

  private quote(request: JsonObject, no: (message: string) => [number, Json]): [number, Json] {
    const from = this.assets.get(text(request.originAsset)!), into = this.assets.get(text(request.destinationAsset)!);
    if (!from || !into) return no("tokenIn is not valid");
    const amount = units(request.amount)!, isDeposit = request.swapType === "FLEX_INPUT", isOnChain = request.depositType === "ORIGIN_CHAIN";
    if (!isDeposit && amount < this.leastSwap) return no("Failed to get quote");
    if (isDeposit && (amount * 99n) / 100n < this.leastDeposit) return no(`Amount is too low for bridge, try at least ${this.leastDeposit}`);
    // As the real one does: a fee costs all that was asked for, and half of it goes to whoever asked.
    const fees = list(request.appFees) ?? [], share = fees.reduce<number>((sum, one) => sum + number(at(one, "fee"))!, 0) / 10_000;
    const said = request.appFees === undefined ? request : { ...request, appFees: fees.map((one) => ({ recipient: at(one, "recipient")!, fee: num(number(at(one, "fee"))! / 2) })) };
    const worth = (Number(amount) / 10 ** from.decimals) * (from.price ?? 1), kept = worth * (1 - (isDeposit ? 0 : this.loss) - share);
    const [whole, part] = (kept / (into.price ?? 1)).toFixed(10).split(".");
    const out = isDeposit ? amount : BigInt(whole! + part!.padEnd(Math.max(into.decimals, 10), "0").slice(0, into.decimals));
    const isDry = request.dry === true, slippage = BigInt(number(request.slippageTolerance)!);
    const good = goodAddresses.find(([network]) => network === from.chain)?.[1];
    const address = isDeposit
      ? isDry || this.depositAddresses.length === 0 ? good! : this.depositAddresses.shift()!
      : isOnChain
        ? ((isDry ? undefined : this.depositAddresses.shift()) ?? writeTon(`0:${hex.encode(crypto.getRandomValues(new Uint8Array(32)))}`))
        : (isDry ? undefined : this.depositAddresses.shift()) ?? hex.encode(crypto.getRandomValues(new Uint8Array(32)));
    const dollars = (value: number, one: Listed) => (one.price === null ? "0" : value.toFixed(12));
    const quote: Record<string, Json> = {
      amountIn: request.amount!, amountInFormatted: "1", amountInUsd: dollars(worth, from), minAmountIn: request.amount!,
      amountOut: String(out), amountOutFormatted: "1", amountOutUsd: dollars(kept, into),
      minAmountOut: String((out * (10_000n - slippage)) / 10_000n), timeEstimate: num(10),
    };
    if (!isDry) {
      quote.depositAddress = address;
      if ((request.depositMode === "MEMO" && !this.memoIsMissing) || this.memoIsForced) quote.depositMemo = memo;
      quote.deadline = iso(fromIso(text(request.deadline))! + 3 * 86_400_000);
    }
    let answer = this.venue.sign(this.bend({ quoteRequest: said, quote, timestamp: iso(this.now), correlationId: "test" }));
    // As the real one does: a Bitcoin deposit asked for by its old name is signed under its new one.
    if (isDeposit && request.originAsset === "nep141:btc.omft.near") {
      answer = setting(this.venue.sign(setting(answer, ["quoteRequest", "originAsset"], "1cs_v1:btc:native:coin")), ["quoteRequest", "originAsset"], "nep141:btc.omft.near");
    }
    if (!isDry) {
      this.quotes.set(address, answer);
      this.report(address, "PENDING_DEPOSIT");
    }
    return [201, this.tamper(answer)];
  }

  /** What the real one checks, in its own words: the signature, one known receiver, its token, its amount, and funds. */
  private take(body: Json, no: (message: string) => [number, Json]): [number, Json] {
    if (this.submit === "lost") throw new NoAnswer();
    if (this.submit === "refused") return no("Signed intent simulation failed");
    const signed = at(body, "signedData"), payload = text(at(signed, "payload"))!, intent = parse(payload), account = text(at(intent, "signer_id"))!;
    const key = hex.decode(account), signature = base58.decode(text(at(signed, "signature"))!.slice(8));
    if (!ed25519.verify(signature, new TextEncoder().encode(payload), key) || at(signed, "public_key") !== nearText(key)) return no("Cannot parse signed intent");
    const one = list(at(intent, "intents"))?.[0], [asset, amount] = Object.entries(at(one, "tokens") as JsonObject)[0]!, address = text(at(one, "receiver_id"))!;
    const quote = this.quotes.get(address);
    if (at(quote, "quoteRequest", "originAsset") !== asset || at(quote, "quote", "amountIn") !== amount) return no("Invalid signed intent format");
    const nonce = text(at(intent, "nonce"))!, held = this.holdings.get(asset) ?? 0n, paid = units(amount)!;
    if (this.usedNonces.has(nonce) || fromIso(text(at(intent, "deadline")))! <= this.now || held < paid) return no("Signed intent simulation failed");
    this.usedNonces.add(nonce);
    this.holdings.set(asset, held - paid);
    this.submitted.push(intent);
    this.report(address, "PROCESSING");
    if (this.submit === "acceptedButSilent") throw new NoAnswer();
    return [201, { intentHash: payloadHash(payload), correlationId: "test" }];
  }

  private near(body: Json): Json {
    const good = (result: Json): Json => ({ jsonrpc: "2.0", id: "1", result });
    const bad = (name: string): Json => ({ jsonrpc: "2.0", id: "1", error: { name: "HANDLER_ERROR", cause: { name } } });
    const view = (value: Json): Json => good({ result: [...new TextEncoder().encode(stableText(value))].map((byte) => num(byte)), block_height: num(this.height) });
    const params = at(body, "params"), method = at(body, "method");
    if (method === "block") return good({ header: { hash: base58.encode(new Uint8Array(32).fill(9)), height: num(this.height), timestamp_nanosec: String(BigInt(this.now) * 1_000_000n) } });
    if (method === "send_tx") {
      this.broadcasts.push(text(at(params, "signed_tx_base64"))!);
      return this.transaction === null ? bad("TIMEOUT_ERROR") : good(this.transaction);
    }
    if (method === "tx") return this.transaction === null ? bad("UNKNOWN_TRANSACTION") : good(this.transaction);
    if (at(params, "request_type") === "view_account") {
      const balance = this.accounts.get(text(at(params, "account_id"))!);
      return balance === undefined ? bad("UNKNOWN_ACCOUNT") : good({ amount: String(balance) });
    }
    if (at(params, "request_type") === "view_access_key") return good({ nonce: num(this.keyNonce) });
    const args = parse(base64.decode(text(at(params, "args_base64"))!));
    switch (at(params, "method_name")) {
      // As the real one does: a coin that was spent to zero is not in the list any more (near/intents, contracts/defuse/core/src/amounts.rs).
      case "mt_tokens_for_owner": {
        const held = [...this.holdings].flatMap(([id, units]) => (units > 0n ? [id] : [])).toSorted();
        const from = Number(text(at(args, "from_index")));
        return view(held.slice(from, from + number(at(args, "limit"))!).map((token_id) => ({ token_id })));
      }
      case "mt_batch_balance_of":
        return view(list(at(args, "token_ids"))!.map((id) => String(this.holdings.get(text(id)!) ?? 0n)));
      case "current_salt":
        return view(this.salt);
      case "is_valid_salt":
        return view(this.validSalts.has(text(at(args, "salt"))!));
      case "is_nonce_used":
        return view(this.usedNonces.has(text(at(args, "nonce"))!));
      case "ft_balance_of":
        return view(String(this.wrapped));
      case "storage_balance_of":
        return view(this.isRegistered ? { total: "1250000000000000000000", available: "0" } : null);
      default:
        return bad("METHOD_NOT_FOUND");
    }
  }

  private market(body: Json): Json {
    if (at(body, "type") === "candleSnapshot") return [{ t: num(1_797_660_000_000), c: "1999.5" }, { t: num(1_797_663_600_000), c: "2000" }];
    return [
      { universe: [{ name: "ETH" }, { name: "NEAR" }, { name: "kPEPE" }, { name: "TON", isDelisted: true }, { name: "GRAM" }] },
      [
        { markPx: "2000", prevDayPx: "1600" }, { markPx: "2.5", prevDayPx: "2.5" }, { markPx: "0.01", prevDayPx: "0.02" }, { markPx: "3", prevDayPx: "3" },
        { markPx: "2", prevDayPx: "1.6" },
      ],
    ];
  }

  /** Kraken: a quiet day for a dollar coin, under the name Kraken has for the pair. */
  private dollar(url: URL): Json {
    const pair = url.searchParams.get("pair")!, row = (time: number, open: string, close: string): Json => [num(time), open, open, close, close, open, "1.0", num(2)];
    return { error: [], result: { [pair === "USDTUSD" ? "USDTZUSD" : pair]: [row(1_797_660_000, "0.9998", "0.9999"), row(1_797_663_600, "0.9999", "1.0001")], last: num(1_797_663_600) } };
  }

  // TON

  private toncenter(url: URL, route: string, body: Json): [number, Json] {
    const row = (raw: string): JsonObject => {
      const one = this.ton.get(raw);
      const isActive = one !== undefined && (one.seqno > 0 || one.refuses === true);
      return { address: raw.toUpperCase(), balance: String(one?.balance ?? 0n), status: isActive ? "active" : "uninit", ...(isActive ? { seqno: num(one.seqno) } : {}) };
    };
    const raws = url.searchParams.getAll("address").map((address) => readTon(address)!.raw);
    switch (route) {
      case "walletInformation":
        return [200, row(raws[0]!)];
      // As the real one does: an address nobody used is not in the answer.
      case "walletStates":
        return [200, { wallets: raws.filter((raw) => this.ton.has(raw)).map(row) }];
      case "masterchainInfo":
        return [200, { last: { gen_utime: String(Math.floor(this.now / 1000)) } }];
      case "estimateFee":
        return [200, { source_fees: { in_fwd_fee: num(100_000), storage_fee: num(0), gas_fee: num(300_000), fwd_fee: num(this.tonFee - 400_000n) } }];
      case "message":
        return this.takeTon(text(at(body, "boc"))!);
      case "transactions": {
        const raw = readTon(url.searchParams.get("account")!)!.raw, time = (name: string) => Number(url.searchParams.get(name));
        const found = this.tonRows.filter((one) => one.account === raw && one.time >= time("start_utime") && one.time <= time("end_utime"));
        return [200, { transactions: found.slice(time("offset"), time("offset") + time("limit")).map((one) => one.row) }];
      }
      case "transactionsByMessage":
        return [200, { transactions: this.tonRows.filter(({ row }) => at(row, "in_msg", "hash") === url.searchParams.get("msg_hash")).map(({ row }) => row) }];
      default:
        return [404, { error: "not found" }];
    }
  }

  private takeTon(boc: string): [number, Json] {
    if (this.tonSubmit === "lost") throw new NoAnswer();
    if (this.tonSubmit === "busy") return [429, { error: "Ratelimit exceed" }];
    if (this.tonSubmit === "refused") return [500, { error: "LITE_SERVER_UNKNOWN: cannot apply external message" }];
    this.tonMessages.push(boc);
    if (this.isTonStuck) this.pending.push(boc);
    else this.runTon(boc);
    if (this.tonSubmit === "acceptedButSilent") throw new NoAnswer();
    return [200, { message_hash: "x" }];
  }

  mine(): void {
    const ready = this.pending;
    this.pending = [];
    for (const boc of ready) this.runTon(boc);
  }

  /** What the v4R2 contract does with a message: each check it makes, in its order. */
  private runTon(boc: string): boolean {
    const whole = loadMessage(Cell.fromBase64(boc).beginParse());
    if (whole.info.type !== "external-in") throw new Error("Not a message to the wallet");
    const raw = whole.info.dest.toRawString(), account = this.ton.get(raw);
    if (!account) return false;
    if (whole.init?.data) {
      const data = whole.init.data.beginParse();
      data.loadUint(64);
      account.key = new Uint8Array(data.loadBuffer(32));
    }
    const read = whole.body.beginParse(), signature = read.loadBuffer(64), signed = read.asCell(), says = signed.beginParse();
    const [, until, seqno] = [says.loadUint(32), says.loadUint(32), says.loadUint(32)];
    if (!account.key || !ed25519.verify(signature, signed.hash(), account.key) || seqno !== account.seqno || until <= Math.floor(this.now / 1000)) return false;
    says.loadUint(8);
    const mode = says.loadUint(8), message = loadMessageRelaxed(says.loadRef().beginParse());
    if (message.info.type !== "internal" || mode !== 3) throw new Error("Not a payment with its fees apart");
    const value = message.info.value.coins, to = message.info.dest.toString().length > 0 ? `0:${(message.info.dest as { hash: Buffer }).hash.toString("hex")}` : "", words = message.body.beginParse();
    account.seqno += 1;
    const canPay = account.balance >= value + this.tonFee, hash = base64.encode(crypto.getRandomValues(new Uint8Array(32)));
    const bounce = message.info.bounce, time = Math.floor(this.now / 1000), other = this.ton.get(to);
    const returned = canPay && bounce && (other === undefined || other.refuses === true) ? value - 1_000_000n : null;
    if (canPay) {
      account.balance -= value + this.tonFee;
      this.tonPayments.push({ to, units: value, bounce, comment: words.remainingBits >= 32 && words.loadUint(32) === 0 ? words.loadStringTail() : "" });
      if (returned === null) this.payTon(writeTon(to), value);
      else account.balance += returned;
      const friendly = writeTon(to);
      if (this.quotes.has(friendly)) this.report(friendly, "PROCESSING");
    }
    const sent = canPay ? [{ hash, destination: to.toUpperCase(), value: String(value) }] : [];
    this.tonRows.push({ account: raw, time, row: { finality: "finalized", emulated: false, in_msg: { source: null, message_content: { hash: whole.body.hash().toString("base64"), decoded: { "@type": "wallet_signed_v4", msg_seqno: String(seqno) } } }, out_msgs: sent } });
    if (canPay) {
      const back = returned === null ? [] : [{ bounced: true, value: String(returned), destination: raw.toUpperCase(), hash: "back" }];
      this.tonRows.push({ account: to, time, row: { finality: "finalized", emulated: false, in_msg: { source: raw.toUpperCase(), hash }, out_msgs: back } });
    }
    return true;
  }
}
