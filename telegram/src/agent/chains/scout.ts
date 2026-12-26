import { add, type Amount, amount, toNumber } from "../../amount";
import { readTon } from "../../engine/addresses";
import { coin as coinBy, coinHolding, coins as appCoins } from "../../engine/coins";
import { coinsEn as written, shortAddress } from "../../ui/format";
import type { CoinId } from "../../wallet";
import type { AddressStory, ChainChange, ChainStory } from "../contract";
import { listed } from "../say";
import { isRefused, type Web } from "../web";
import { CardanoReader, CashReader } from "./cash";
import { type Chain, chainCoins, hashOn, isEvm, plainOn, pricePrefix, prettyOn, shownChain } from "./chain";
import { evmId, EvmReader, wrappedOn } from "./evm";
import { folded } from "./foreign";
import { dateAt, dig, rows, textAt, unitsAt } from "./json";
import { knownTokens } from "./known";
import { friendly, RippleReader, StellarReader, TonReader, TronReader } from "./ledgers";
import { AptosReader, HyperliquidReader, SuiReader } from "./moves";
import { NearReader } from "./near";
import { pastPrices, priceKey } from "./prices";
import { type ChainPlace, ChainRead, type ChainReader, ChainTrouble, type Holding, orNull, type Token, type Tokens, unique } from "./read";
import { contract as intents, findRefs } from "./ref";
import { SolanaReader } from "./solana";

export type Found = { kind: "transaction"; story: ChainStory } | { kind: "address"; story: AddressStory };

/**
 * `nothingThere`: nothing in the text looks like a hash or an address. `notFound`: no chain that was asked knows it. The silent ones gave no answer, so it can still be on one of those.
 */
export class ScoutTrouble extends Error {
  readonly kind: "nothingThere" | "notFound";
  readonly asked: readonly Chain[];
  readonly silent: readonly Chain[];
  constructor(kind: ScoutTrouble["kind"], asked: readonly Chain[] = [], silent: readonly Chain[] = []) {
    super(kind);
    this.name = "ScoutTrouble";
    [this.kind, this.asked, this.silent] = [kind, asked, silent];
  }
}

interface Fact {
  readonly symbol: string;
  readonly decimals: number;
  readonly coin: CoinId | null;
  price: number | null;
  readonly isCollectible: boolean;
  /** Calls itself like one of the app's coins and is not. */
  isPretender: boolean;
}
const fact = (symbol: string, decimals: number, known: Partial<Fact> = {}): Fact => ({ symbol, decimals, coin: null, price: null, isCollectible: false, isPretender: false, ...known });

/** No coin has more. A stranger can write any number there, and one without end would stop the app. */
const sane = (...said: readonly (number | null | undefined)[]): number | null => said.find((one) => one != null && one >= 0 && one <= 64) ?? null;
const cents = (value: number): number => Math.round(value * 100) / 100;
const size = (value: Amount): Amount => (value.units < 0n ? amount(-value.units, value.scale) : value);
/** How long to look for the chain before saying who has not answered. */
const patience = 9000;

/**
 * Explains what somebody pasted: a link, a hash or an address. It finds the chain, works out who gained and lost what, names and prices it, and says what could not be found out.
 */
export class ChainScout {
  private readonly web: Web;
  /** The wallet's own addresses, so a story about them is told to its owner. Also as TON's explorers spell them. */
  private readonly mine: ReadonlySet<string>;

  constructor(web: Web, mine: Iterable<string> = []) {
    this.web = web;
    this.mine = new Set([...mine].flatMap((one) => { const ton = one.length === 48 ? readTon(one) : null; return ton ? [one, friendly(ton.raw)] : [one]; }));
  }

  async look(text: string, on: Chain | null = null): Promise<Found> {
    const refs = findRefs(text, on), homes = refs.find((ref) => ref.kind === "address"), deposit = refs.find((ref) => ref.kind === "deposit");
    if (refs.length === 0) throw new ScoutTrouble("nothingThere");
    if (homes && this.mine.has(homes.id)) return { kind: "address", story: await this.address(homes.id, homes.chains) };
    if (deposit) return { kind: "transaction", story: await this.deposit(deposit.id) };
    const asks = refs.flatMap((ref) => (ref.kind === "transaction" ? ref.chains.map((chain) => ({ hash: ref.id, chain })) : []));
    const found = asks.length === 0 ? { silent: [] } : await this.find(asks);
    if ("read" in found) return { kind: "transaction", story: await this.story(found.read, found.hash, found.chain) };
    if (homes) return { kind: "address", story: await this.address(homes.id, homes.chains) };
    throw new ScoutTrouble("notFound", asks.map((ask) => ask.chain), found.silent);
  }

  reader(chain: Chain): ChainReader {
    const { web } = this;
    if (isEvm(chain)) return new EvmReader(web);
    switch (chain) {
      case "sol": return new SolanaReader(web);
      case "near": return new NearReader(web);
      case "cardano": return new CardanoReader(web);
      case "tron": return new TronReader(web);
      case "xrp": return new RippleReader(web);
      case "ton": return new TonReader(web);
      case "stellar": return new StellarReader(web);
      case "sui": return new SuiReader(web);
      case "aptos": return new AptosReader(web);
      case "hyperliquid": return new HyperliquidReader(web);
      default: return new CashReader(web);
    }
  }

  /** Asks every chain it could be on at once. The first one that knows it wins. */
  private find(asks: readonly { hash: string; chain: Chain }[]): Promise<{ read: ChainRead; hash: string; chain: Chain } | { silent: Chain[] }> {
    return new Promise((resolve) => {
      const waiting = new Set(asks), silent: Chain[] = [];
      const end = () => resolve({ silent: [...silent, ...[...waiting].map((ask) => ask.chain)] });
      for (const ask of asks) {
        this.reader(ask.chain).transaction(ask.hash, ask.chain).then((read) => resolve({ read, ...ask }), (error: unknown) => {
          waiting.delete(ask);
          if (!(error instanceof ChainTrouble && error.kind === "notFound")) silent.push(ask.chain);
          if (waiting.size === 0) end();
        });
      }
      void this.web.clock.pause(patience).then(end);
    });
  }

  // What a coin is

  /** Each thing by what it is on its chain. A name only counts once the contract has said who it is. */
  async facts(assets: readonly string[], said: Tokens, chain: Chain, date: number | null): Promise<ReadonlyMap<string, Fact>> {
    const facts = new Map<string, Fact>(), keys = new Map<string, string>(), own = chainCoins[chain], all = unique(assets), wrapped = wrappedOn(chain);
    const put = (asset: string, found: Fact, key: string | undefined) => { facts.set(asset, found); if (key !== undefined) keys.set(asset, key); };
    for (const asset of all) {
      const known = knownTokens[chain]?.get(asset), held = asset.includes(":") ? coinHolding(asset) : undefined, decimals = held?.assets.find((one) => one.id === asset)?.decimals, prefix = pricePrefix[chain];
      if (asset === "") put(asset, fact(own.symbol, own.decimals, { coin: coinBy(own.symbol)?.symbol ?? null }), own.price);
      else if (known) put(asset, fact(known.symbol, known.decimals, { coin: known.symbol }), priceKey(known.symbol));
      else if (asset === wrapped) put(asset, fact(`W${own.symbol}`, own.decimals), own.price);
      else if (held && decimals !== undefined) put(asset, fact(held.symbol, decimals, { coin: held.symbol }), priceKey(held.symbol));
      else if (chain === "hyperliquid" && (asset === "usd" || asset === "USDC")) put(asset, fact("USDC", asset === "usd" ? 6 : 8, { coin: "USDC" }), priceKey("USDC"));
      else if (prefix !== undefined && said.get(asset)?.isCollectible !== true && !asset.startsWith("nep")) keys.set(asset, `${prefix}:${asset}`);
    }
    const prices = await pastPrices(this.web, [...keys.values()].sort(), date), priceOf = (asset: string) => prices.get(keys.get(asset) ?? ""), open: string[] = [];
    for (const asset of all) {
      const price = priceOf(asset), token = said.get(asset), known = facts.get(asset), decimals = sane(token?.decimals, price?.decimals), symbol = token?.symbol ?? price?.symbol ?? null;
      if (known) known.price = price?.price ?? null;
      else if (token?.isCollectible) facts.set(asset, fact(token.symbol ?? "NFT", 0, { isCollectible: true }));
      else if (decimals !== null && symbol !== null) facts.set(asset, fact(symbol, decimals, { price: price?.price ?? null }));
      else open.push(asset);
    }
    if (open.length > 0) {
      const told: Tokens = (await this.reader(chain).tokens?.(open.sort(), chain).catch(() => null)) ?? new Map<string, Token>();
      for (const asset of open) {
        const price = priceOf(asset), decimals = sane(said.get(asset)?.decimals, told.get(asset)?.decimals, price?.decimals);
        if (decimals !== null) facts.set(asset, fact(told.get(asset)?.symbol ?? said.get(asset)?.symbol ?? "unnamed token", decimals, { price: price?.price ?? null }));
      }
    }
    for (const [asset, one] of facts) {
      one.isPretender = one.coin === null && one.price === null && !one.isCollectible && !asset.startsWith("nep") && asset !== wrapped && real.has(folded(one.symbol));
    }
    return facts;
  }

  // A transaction

  async story(read: ChainRead, hash: string, chain: Chain, about: string | null = null): Promise<ChainStory> {
    const { mine } = this, { net } = read, reader = this.reader(chain), own = chainCoins[chain];
    const [tags, facts] = await Promise.all([
      reader.tags?.(unique([...(read.contract === null ? [] : [read.contract]), ...net.map((one) => one.owner)], 12), chain) ?? new Map(), this.facts([...net.map((one) => one.asset), ""], read.tokens, chain, read.date),
    ]);
    const named = new Map([...[...tags].flatMap(([address, tag]) => (tag.name === null ? [] : [[address, tag.name] as const])), ...read.names]);
    const rowsOf = new Map<string, Row>();
    for (const [index, change] of net.entries()) {
      const one = facts.get(change.asset);
      if (!one) continue;
      // A coin held as several assets is one coin to a person.
      const key = one.coin === null ? String(index) : JSON.stringify([change.owner, one.coin]), old = rowsOf.get(key), units = amount(change.units, one.decimals);
      rowsOf.set(key, { owner: change.owner, fact: old?.fact ?? one, amount: old ? add(old.amount, units) : units });
    }
    const all = [...rowsOf.values()].filter((row) => row.amount.units !== 0n), unknowns = [...read.unknowns];
    if (net.some((one) => !facts.has(one.asset))) unknowns.push("Something moved that has no name or size anybody could look up.");
    for (const one of facts.values()) if (one.isPretender) unknowns.push(`The ${one.symbol} here is not the ${one.symbol} in your wallet. It only uses the name.`);

    const weight = (owner: string) => all.reduce((sum, row) => sum + (row.owner === owner ? Math.abs(worthOf(row) ?? 0) : 0), 0), owners = unique(all.map((row) => row.owner));
    const biggest = (some: readonly string[]) => some.reduce<string | null>((best, one) => (best !== null && weight(best) >= weight(one) ? best : one), null);
    const traders = owners.filter((owner) => all.some((row) => row.owner === owner && row.amount.units < 0n) && all.some((row) => row.owner === owner && row.amount.units > 0n));
    const subject = about === null ? null : (owners.find((owner) => owner === plainOn(chain, about) || isSameTon(owner, about)) ?? null);
    const hero = subject ?? owners.find((owner) => mine.has(owner)) ?? (read.sender !== null && owners.includes(read.sender) ? read.sender : null) ?? biggest(traders) ?? biggest(owners);
    // Whose story it is comes first, what was given before what was got, then the bigger ones.
    all.sort((a, b) => {
      if ((a.owner === hero) !== (b.owner === hero)) return a.owner === hero ? -1 : 1;
      if (a.owner === hero && a.amount.units < 0n !== b.amount.units < 0n) return a.amount.units < 0n ? -1 : 1;
      return Math.abs(worthOf(b) ?? 0) - Math.abs(worthOf(a) ?? 0);
    });
    const nameOf = (owner: string) => (mine.has(owner) ? "You" : (named.get(owner) ?? null)), fee = read.fee === null ? null : amount(read.fee, own.decimals), place = read.contract === null ? null : (named.get(read.contract) ?? null);
    const sentence = tell({
      read, hero, place, coin: own.symbol, isMine: hero !== null && mine.has(hero), isService: read.contract !== null && !net.some((one) => one.asset === read.contract), name: (owner) => nameOf(owner) ?? shortAddress(prettyOn(chain, owner)),
      rows: all.map((row) => ({ owner: row.owner, symbol: row.fact.symbol, amount: row.amount, worth: worthOf(row), isCoin: row.fact.symbol === own.symbol, isCollectible: row.fact.isCollectible })),
    });
    const price = facts.get("")?.price ?? null;
    return {
      network: shownChain(chain), hash, status: read.status, date: read.date, sentence,
      changes: all.slice(0, 8).map((row): ChainChange => { const worth = worthOf(row); return { owner: prettyOn(chain, row.owner), ownerName: nameOf(row.owner), symbol: row.fact.symbol, coin: row.fact.coin, amount: row.amount, worth: worth === null ? null : cents(Math.abs(worth)) }; }),
      more: Math.max(0, all.length - 8), fee, feeSymbol: fee && own.symbol, feeWorth: fee && price !== null ? price * toNumber(fee) : null, method: read.method, contract: read.contract === null ? null : prettyOn(chain, read.contract),
      contractName: place, unknowns: unique(unknowns, 4),
    };
  }

  // An address

  async address(address: string, chains: readonly Chain[]): Promise<AddressStory> {
    interface Home { chain: Chain; place: ChainPlace; held: { row: Holding; fact: Fact }[]; worth: number }
    const asked = await Promise.all(chains.map(async (chain): Promise<Home | null> => {
      const place = await orNull(this.reader(chain).place(address, chain));
      if (!place) return null;
      const facts = await this.facts(place.holdings.map((one) => one.asset), new Map(place.holdings.map((one) => [one.asset, one.token ?? {}])), chain, null);
      const held = place.holdings.flatMap((row) => { const one = facts.get(row.asset); return one ? [{ row, fact: one }] : []; });
      return { chain, place, held, worth: held.reduce((sum, one) => sum + (one.row.worth ?? (one.fact.price ?? 0) * toNumber(amount(one.row.units, one.fact.decimals))), 0) };
    }));
    // Seven chains share one form of address. The story is about the one that is used most, and names the others.
    const homes = asked.filter((one) => one !== null).sort((a, b) => b.worth - a.worth), [main] = homes;
    if (!main) throw new ScoutTrouble("notFound", chains, chains);
    const { chain, place } = main, plain = plainOn(chain, address);
    const [tags, dangers, recent] = await Promise.all([this.reader(chain).tags?.([plain], chain) ?? new Map(), this.dangers(address, chain), this.recent(address, chain)]), tag = tags.get(plain);
    const shown = (chains.length > 1 ? homes : [main]).flatMap((home) => home.held).map(({ row, fact: one }) => {
      const held = amount(row.units, one.decimals), worth = row.worth ?? (one.price === null ? null : one.price * toNumber(held));
      return { symbol: one.symbol, coin: one.coin, amount: held, worth: worth === null ? null : cents(worth) };
    });
    // Anybody can send anybody a worthless coin with a loud name. Those are counted and not shown.
    const merged = together(shown), known = merged.filter((one) => one.worth !== null || one.coin !== null).sort((a, b) => (b.worth ?? 0) - (a.worth ?? 0));
    const warnings = [...(place.warnings ?? []), ...dangers, ...(tag?.isBad ? ["This address is publicly marked as a scam."] : [])];
    return {
      network: shownChain(chain), address: prettyOn(chain, address), name: this.mine.has(address) ? "Your wallet" : (place.name ?? tag?.name ?? null), holdings: known.slice(0, 8), recent, warnings: unique(warnings, 4),
      more: Math.max(0, known.length - 8) + shown.length - merged.length, unpriced: merged.length - known.length, alsoOn: homes.slice(1).filter((home) => home.worth > 1).map((home) => shownChain(home.chain)),
      isContract: place.isContract, isUnused: homes.every((home) => home.place.isNew),
    };
  }

  private async recent(address: string, chain: Chain): Promise<ChainStory[]> {
    const reader = this.reader(chain), hashes = (await orNull(reader.latest(address, chain, 3))) ?? [];
    const found = await Promise.all(hashes.slice(0, 3).map(async (text) => {
      const hash = hashOn(chain, text), read = hash === null ? null : await orNull(reader.transaction(hash, chain));
      return hash === null || !read ? [] : [await this.story(read, hash, chain, address)];
    }));
    return found.flat();
  }

  /** Public lists of stolen money, scams and sanctions. Silence means nobody has reported it, and not that it is safe. */
  async dangers(address: string, chain: Chain): Promise<string[]> {
    const id = evmId(chain);
    if (id === undefined || !/^0x[0-9a-fA-F]{40}$/.test(address)) return [];
    const marks = dig((await orNull(this.web.get(`https://api.gopluslabs.io/api/v1/address_security/${address}?chain_id=${id}`, { keep: 600_000, timeout: 3000 }))) ?? undefined, "result");
    const has = (...names: string[]) => names.some((name) => textAt(marks, name) === "1");
    return [
      ...(has("sanctioned") ? ["This address is under sanctions."] : []),
      ...(has("phishing_activities", "stealing_attack", "honeypot_related_address", "fake_token", "fake_kyc", "blackmail_activities") ? ["People have reported this address for scams."] : []),
      ...(has("cybercrime", "money_laundering", "financial_crime", "darkweb_transactions", "mixer") ? ["This address is linked to stolen or laundered money."] : []),
    ];
  }

  /** A swap or a send as NEAR Intents knows it: by the one-time address it went through. */
  async deposit(address: string): Promise<ChainStory> {
    const answer = await this.web.get(`https://1click.chaindefuser.com/v0/status?depositAddress=${encodeURIComponent(address)}`).catch((error: unknown) => {
      throw isRefused(error, 404) ? new ScoutTrouble("notFound", ["near"]) : new ScoutTrouble("notFound", [], ["near"]);
    });
    const request = dig(answer, "quoteResponse.quoteRequest"), stage = textAt(answer, "status"), from = textAt(request, "originAsset"), into = textAt(request, "destinationAsset"), details = dig(answer, "swapDetails");
    if (stage === null || from === null || into === null) throw new ScoutTrouble("notFound", ["near"]);
    const back = textAt(request, "refundTo"), read = new ChainRead({ date: dateAt(answer, "updatedAt"), sender: back, contract: intents }), payer = back ?? address;
    const paid = unitsAt(details, "amountIn"), got = unitsAt(details, "amountOut");
    read.status = stage === "SUCCESS" ? { kind: "done" } : stage === "REFUNDED" ? { kind: "failed", reason: "The swap could not be done, and the money went back" } : stage === "FAILED" ? { kind: "failed", reason: null } : { kind: "pending" };
    if (stage === "SUCCESS" || stage === "PROCESSING") {
      if (paid !== null) read.move(from, paid, payer, null);
      if (got !== null) read.move(into, got, null, textAt(request, "recipient") ?? payer);
    }
    read.names = new Map([[intents, "NEAR Intents"]]);
    if (stage === "PENDING_DEPOSIT") read.sentence = "Nothing has been sent to this one-time address yet.";
    if (stage === "REFUNDED") read.sentence = "The swap could not be done, so the money went back.";
    const marks = rows(details, "nearTxHashes"), last = marks.at(-1);
    return this.story(read, typeof last === "string" ? last : (textAt(marks[0], "hash") ?? address), "near");
  }
}

const real = new Set(appCoins.map((one) => folded(one.symbol)));
const isSameTon = (owner: string, about: string): boolean => {
  const ton = about.length === 48 ? orNone(() => readTon(about)) : null;
  return ton !== null && friendly(ton.raw) === owner;
};
function orNone<T>(work: () => T | null): T | null {
  try {
    return work();
  } catch {
    return null;
  }
}

interface Row {
  readonly owner: string;
  readonly fact: Fact;
  readonly amount: Amount;
}
const worthOf = ({ fact: { price }, amount }: Row): number | null => (price === null ? null : price * toNumber(amount));

type Shown = AddressStory["holdings"][number];
/** The same coin on several chains, or in several accounts, is one line. */
function together(all: readonly Shown[]): Shown[] {
  const sums = new Map<string, Shown>();
  for (const [index, row] of all.entries()) {
    const key = row.coin ?? `${row.symbol} ${index}`, old = sums.get(key);
    sums.set(key, old ? { ...old, amount: add(old.amount, row.amount), worth: old.worth !== null && row.worth !== null ? old.worth + row.worth : (old.worth ?? row.worth) } : row);
  }
  return [...sums.values()];
}

// Words

interface Line {
  readonly owner: string;
  readonly symbol: string;
  readonly amount: Amount;
  readonly worth: number | null;
  readonly isCoin: boolean;
  readonly isCollectible: boolean;
}
interface Telling {
  readonly read: ChainRead;
  readonly hero: string | null;
  readonly isMine: boolean;
  /** The service that was used, where somebody knows its name. */
  readonly place: string | null;
  /** It is not simply the contract of the coin that moved. */
  readonly isService: boolean;
  readonly coin: string;
  readonly name: (owner: string) => string;
  readonly rows: readonly Line[];
}

/** Puts the moves into words. Only amounts that were worked out from the chain get in. */
function tell({ read, hero, isMine, place, isService, coin, name, rows }: Telling): string {
  if (read.sentence !== null) return read.sentence;
  if (read.status.kind === "failed") return read.status.reason === null ? "Didn't go through. Only the fee was paid." : `Didn't go through: ${read.status.reason.replace(/\.$/, "")}. Only the fee was paid.`;
  const isOut = (row: Line) => row.amount.units < 0n, isIn = (row: Line) => row.amount.units > 0n;
  // Rent for an account and the like, next to the thing it was really about.
  const main = (side: readonly Line[]) => (side.length > 1 ? side.filter((row) => !(row.isCoin && Math.abs(row.worth ?? 0) < 1)) : side);
  const own = rows.filter((row) => row.owner === hero), others = rows.filter((row) => row.owner !== hero), gave = main(own.filter(isOut)), got = main(own.filter(isIn)), by = place === null ? "" : ` on ${place}`;
  // Coins that work like cash come from many addresses at once, and those are one payer.
  const payers = rows.filter((row) => isOut(row) && row.isCoin), takers = rows.filter((row) => isIn(row) && row.isCoin);
  if (read.isCash && payers.length > 1 && takers.length > 0 && rows.every((row) => row.isCoin) && !isMine) {
    const total = takers.map((row) => row.amount).reduce(add);
    return `Sent ${written(total)} ${coin} from ${payers.length} addresses to ${takers.length === 1 ? name(takers[0]!.owner) : `${takers.length} addresses`}.`;
  }
  // "Sent 5 SOL" is told to its owner as "You sent 5 SOL".
  const you = (words: string) => (isMine ? `You ${words.slice(0, 1).toLowerCase()}${words.slice(1)}` : words);
  const what = (some: readonly Line[]) => listed(some.slice(0, 3).map((row) => `${written(size(row.amount))} ${row.symbol}${row.isCollectible ? " collectible" : ""}`)) + (some.length > 3 ? ` and ${some.length - 3} more` : "");
  const sides = (test: (row: Line) => boolean, with_: readonly Line[]) => unique(others.filter((row) => test(row) && with_.some((one) => one.symbol === row.symbol)).map((row) => row.owner));
  if (gave.length === 0 && got.length === 0) return read.contract === null ? "No coins moved." : `${read.method === null ? "Used a contract" : `Called ${read.method}`}${by}. No coins moved.`;
  if (gave.length === 1 && got.length === 1) {
    const pair = [gave[0]!.symbol, got[0]!.symbol].sort().join(" ");
    if (pair === [coin, `W${coin}`].sort().join(" ")) return you(`${got[0]!.isCoin ? "Unwrapped" : "Wrapped"} ${what(gave)}.`);
    return you(`Swapped ${what(gave)} for ${what(got)}${by}.`);
  }
  if (got.length === 0) {
    const to = sides(isIn, gave), verb = read.status.kind === "pending" ? "Sending" : "Sent", arrived = others.filter(isIn);
    if (to.length === 1) return you(`${verb} ${what(gave)} to ${name(to[0]!)}.`);
    // A service that splits a payment up is still where it went.
    if (to.length > 1) return you(`${verb} ${what(gave)} ${isService && place !== null ? `through ${place}` : `to ${to.length} addresses`}.`);
    if (arrived.length === 1) return you(`${verb} ${what(gave)}. ${name(arrived[0]!.owner)} got ${what(arrived)}.`);
    return you(`${verb} ${what(gave)}${place === null ? "" : ` to ${place}`}.`);
  }
  if (gave.length === 0) {
    const from = sides(isOut, got);
    return you(`Received ${what(got)}${from.length === 1 ? ` from ${name(from[0]!)}` : by}.`);
  }
  return you(`Gave ${what(gave)} and got ${what(got)}${by}.`);
}
