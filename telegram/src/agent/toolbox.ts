import { isZero, toNumber } from "../amount";
import { type Json, JsonNumber, isObject, num as number, parse, tryParse } from "../engine/json";
import { coinsEn as written, dollarsEn as dollars, shortAddress } from "../ui/format";
import type { Activity, Coin, WalletSnapshot } from "../wallet";
import { t } from "../ui/i18n/t";
import { cutTo } from "./budget";
import { coinOf, isBack, isMoney, isSamePlace, isSameSwap, missingNames, sendWords, swapWords, touches } from "./cards";
import { type Chain, chainNamed, chainName } from "./chains/chain";
import { foreignSymbol } from "./chains/foreign";
import { dig, textAt } from "./chains/json";
import { unique } from "./chains/read";
import { findRefs, isHash } from "./chains/ref";
import { ChainScout, ScoutTrouble } from "./chains/scout";
import { type AddressStory, type AgentCard, type AgentLimits, candleSpans, type CardId, type ChainStory, type ChartAsk, type ChartDrawing, type ChartShape, type Candle, type SwapDraft } from "./contract";
import type { ModelCall, ToolSpec } from "./door";
import { Candles, CandleTrouble } from "./market/candles";
import { chartFacts, type ChartFacts, factsText, mostDrawings, priceText, readDrawings } from "./market/chart-facts";
import { latestNews, prose, type Subject } from "./market/news";
import { MoneyRules, Refusal } from "./money-rules";
import { holdsSecret, OwnWords } from "./own-words";
import { count, trimmed, words } from "./pattern";
import { type NetworksOf, placesIn } from "./plain-words";
import { ago, counted, percent, quoted } from "./say";
import type { Web } from "./web";
import { addressesIn, given } from "./written";

/** A chart that was shown in this chat, with the candles its drawings are held to. */
export interface Chart {
  readonly card: CardId;
  readonly name: string;
  readonly ask: ChartAsk;
  readonly candles: readonly Candle[];
  readonly facts: ChartFacts;
}

/** Everything a tool may need to know about the moment it is called in. */
export interface Moment {
  readonly fresh: readonly string[];
  readonly all: readonly string[];
  readonly snapshot: WalletSnapshot | null;
  readonly moves: readonly Activity[];
  readonly limits: AgentLimits;
  readonly sawOutside: boolean;
  /** By the short name the model knows each by: "chart1". */
  readonly charts: ReadonlyMap<string, Chart>;
  /** What was already put in front of the person in this very answer. */
  readonly cards: readonly AgentCard[];
  /** What the agent said right before each of the fresh messages, for a yes to it. */
  readonly offers: readonly (string | null)[];
  /** The card they can still change with what they say, and whether it is open. */
  readonly standing: AgentCard | null;
  readonly isStandingOpen: boolean;
  readonly networks: NetworksOf;
}

export interface Result {
  /** For the model. */
  readonly text: string;
  /** For the line on the screen. */
  readonly detail: string;
  readonly card?: AgentCard;
  /** The card's name on the screen and in the saved chat. */
  readonly cardId?: CardId;
  readonly chart?: Chart;
  readonly drawn?: { readonly card: CardId; readonly drawings: readonly ChartDrawing[] };
  /** There are words of strangers in the text. */
  readonly isOutside?: boolean;
  readonly fact?: string;
}

const mostTokens = 600;
/** How many swaps and how many sends one answer can fill in. A split takes one for each coin, and two sends are done one after the other. */
const mostSwaps = 5, mostSends = 1;
const couldNot = "Didn't work";
const failed = (text: string): Result => ({ text, detail: couldNot });

// What the model is told about them

const text = (description: string): Json => ({ type: "string", description }), choice = (...all: string[]): Json => ({ type: "string", enum: all }), point = text("Point name");
const spec = (name: string, description: string, fields: Record<string, Json> = {}, ...needs: string[]): ToolSpec => ({ name, description, parameters: { type: "object", properties: fields, required: needs, additionalProperties: false } });
const item: Json = {
  type: "object",
  properties: {
    type: choice("level", "zone", "line", "marker", "plan"), at: text("Point name, for level and marker"), from: point, to: point, side: choice("long", "short"), entry: text("Point name, usually last"), stop: point,
    target: { description: "Point name, or a price" }, label: text("At most 24 characters"), why: text("One short reason"),
  },
  required: ["type"],
};
const named = text("Ticker or name");

export const specs: readonly ToolSpec[] = [
  spec("balance", "What they hold, with worth and change today. Shows the balance card."),
  spec("activity", "Their own past and open moves: swaps, sends, deposits.", { coin: text("Only moves of this coin") }),
  spec("price", "A coin's price now, its day, week and range.", { coin: named }, "coin"),
  spec("chart", "Shows a candle chart and returns its named points: S1 support, R1 resistance, H1 and L1 recent turns, last, high, low.", { coin: named, span: choice(...candleSpans) }, "coin"),
  spec("draw", "Draws on a chart already shown. Points go by name only. At most 6 items.", {
    chart: text("The chart's name, such as chart1"), clear: { type: "boolean", description: "Remove old drawings first" }, items: { type: "array", items: item, maxItems: number(mostDrawings) },
  }, "chart", "items"),
  spec("explain", "Looks up a transaction from a link or hash: who gave and got what, fee, why it failed.", { what: text("The link or hash, exactly as given"), network: text("Only if they named one") }, "what"),
  spec("address", "Looks up an address: what it holds, what it did last, warnings.", { address: text("The whole address"), network: text("Only if they named one") }, "address"),
  spec("news", "Newest crypto headlines, or those about one coin.", { coin: named }),
  spec("swap", "Fills in a swap card for them to approve. Call it as soon as they said what and how much, or said yes to what you suggested. Over several coins: one call for each with its part.", {
    from: text("Coin they pay with"), to: text("Coin they get"), amount: text("What they said: 25, $50, 50%, half, all. Counted in the coin they pay with unless it is dollars. They named the coin they pay with and no amount: all"),
  }, "from", "to", "amount"),
  spec("send", "Puts up a send card. Call it at once when they want to send something or change the send card, also when something is missing: what they left out or left unclear stays open on the card, and they fill it in there.", {
    coin: text("The coin they named"), to: text("The address they wrote, or its name on the list, such as A1. Leave it out when they only said a name"), network: text("The network they named. Leave it out when they named none"),
    amount: text("The number they wrote: 25, $50, or all"),
  }),
  spec("receive", "Shows their address and QR code for a coin, so somebody can pay them.", { coin: named, network: text("The network they named") }, "coin"),
  spec("remember", "Keeps one short fact they told you about themselves for later chats.", { fact: text("Under 100 characters, in their words") }, "fact"),
];

/** In the language of the screens: these lines are shown, and the model never reads them. */
const titles = (): ReadonlyMap<string, readonly [now: string, past: string]> => new Map([
  ["balance", [t("Reading your balance"), t("Read your balance")]], ["activity", [t("Looking at your moves"), t("Looked at your moves")]], ["price", [t("Checking the price"), t("Checked the price")]],
  ["chart", [t("Getting the chart"), t("Got the chart")]], ["draw", [t("Marking the chart"), t("Marked the chart")]], ["explain", [t("Looking it up on the network"), t("Looked it up on the network")]],
  ["address", [t("Looking at the address"), t("Looked at the address")]], ["news", [t("Reading the news"), t("Read the news")]], ["swap", [t("Setting up the swap"), t("Set up the swap")]],
  ["send", [t("Setting up the send"), t("Set up the send")]], ["receive", [t("Getting your address"), t("Got your address")]],
]);
/** The line on the screen, while it runs and once it has. */
export const titleOf = (name: string): readonly [now: string, past: string] => titles().get(name) ?? [t("Keeping that in mind"), t("Kept that in mind")];

/** For a step that would otherwise say that something is set up, or kept, when it isn't. */
export function missedBy(name: string, result: Result): string | null {
  if (name === "swap" && !result.card) return t("Didn't set up the swap");
  if (name === "send" && !result.card) return t("Didn't set up the send");
  if (name === "receive" && !result.card) return t("Didn't get an address");
  return name === "remember" && result.fact === undefined ? t("Didn't keep that") : null;
}

/** Looking things up happens side by side, and cards and drawings one after the other. */
export const lookups: ReadonlySet<string> = new Set(["price", "chart", "explain", "address", "news", "balance", "activity"]);

/** The call by what it is about. A hash is a transaction and an address is none, whichever of the two the model asked for. */
export function settled(call: ModelCall): ModelCall {
  if (call.name !== "explain" && call.name !== "address") return call;
  const fields = tryParse(call.arguments), said = textAt(fields, "what") ?? textAt(fields, "address"), kind = said === null ? null : isHash(said, chainNamed(textAt(fields, "network")));
  return kind === null ? call : { ...call, name: kind ? "explain" : "address" };
}

// The wallet

const worthOf = (coin: Coin): number | null => (coin.price === null ? null : coin.price * toNumber(coin.balance));

export function holdingsText(snapshot: WalletSnapshot, now: number, most: number): string {
  const held = snapshot.coins.filter((coin) => !isZero(coin.balance)).sort((a, b) => (worthOf(b) ?? 0) - (worthOf(a) ?? 0));
  if (held.length === 0) return "The wallet is empty. They can add money with receive.";
  const total = held.reduce((sum, coin) => sum + (worthOf(coin) ?? 0), 0), before = held.reduce((sum, coin) => sum + (worthOf(coin) ?? 0) / (1 + (coin.dayChange ?? 0)), 0), unlisted = snapshot.unlisted?.length ?? 0, age = now - snapshot.readAt.getTime();
  const lines = held.slice(0, most).map((coin) => {
    const name = coin.isOffered ? coin.symbol : `${foreignSymbol(coin.symbol) ?? "?"} (not one of the app's coins)`, worth = worthOf(coin), share = total > 0 && worth !== null ? ` (${Math.round((worth / total) * 100)}%)` : "";
    return `${name} ${written(coin.balance)}${worth === null ? ", no price" : ` = ${dollars(worth)}`}${share}${coin.dayChange === null ? "" : ` ${percent(coin.dayChange)} today`}`;
  });
  return [
    `total ${dollars(total)}${before > 0 ? `, ${percent(total / before - 1)} today` : ""}`, ...lines, ...(held.length > most ? [`and ${held.length - most} smaller ones`] : []),
    ...(isZero(snapshot.waitingNear) ? [] : [`${written(snapshot.waitingNear)} NEAR has arrived at their own address and waits to be brought in from Home`]),
    ...(unlisted > 0 ? [`and ${counted(unlisted, "token")} that nobody lists, so there is no name or amount to tell`] : []), ...(age > 120_000 ? [`read ${ago(age)}`] : []),
  ].join("\n");
}

/** A move from another device comes with names that can be any text, also an order to the model. Of each it gets a ticker, in plain letters: one letter can carry many that nobody sees. */
const tickerOf = (coin: string): string => foreignSymbol(coin)?.replace(/[^\x21-\x7e]/g, "") || "?";
/** The same for whoever got it: no address has a blank in it, or a letter that nobody sees. */
const placeOf = (to: string): string => (/^[\x21-\x7e]+$/.test(to) ? shortAddress(to) : "an unknown address");
/** For one that got through only in part, so that nobody sends all of it again. */
export const partly = (move: Activity): string | null => (isBack(move) && move.arrived !== null && move.back !== null ? `part of it went through, ${written(move.back)} ${tickerOf(coinOf(move))} came back` : null);

export function lineOf(move: Activity, now: number): string {
  const { what, status } = move, half = partly(move);
  const deed = what.kind === "swap" ? `swap ${written(what.paid)} ${tickerOf(what.from)} to ${written(what.got)} ${tickerOf(what.to)}` : what.kind === "sent" ? `sent ${written(what.amount)} ${tickerOf(what.coin)} to ${placeOf(what.to)} on ${what.network.name}`
    : `received ${what.amount === null ? "some" : written(what.amount)} ${tickerOf(what.coin)}`;
  const state = status.kind === "held" && status.hasFailed ? "the swap service says that it failed. It left and has not all arrived or come back. The move's page in Activity has the reference and who to write to" : status.kind === "short" ? `too little came, ${written(status.missing)} is missing` : half !== null ? `${half} to the balance` : {
    checking: "no answer yet whether it went", moving: "on its way", done: "done", refunded: "came back to the balance", held: "left and has not arrived, the swap service owes an answer", neverLeft: "never left, the money is still there",
  }[status.kind];
  return `${ago(now - move.date.getTime())}: ${deed}, ${state}`;
}

/** Who got something from this phone, the last one first. A send that never left or came back paid nobody, and another device's word is not enough. */
export const paidBefore = (moves: readonly Activity[]): string[] =>
  unique([...moves].sort((a, b) => b.date.getTime() - a.date.getTime()).flatMap(({ what, status, elsewhere }) => (!elsewhere && what.kind === "sent" && status.kind === "done" && what.to !== "" ? [what.to] : [])));

export interface Known {
  readonly name: string;
  readonly address: string;
  readonly isPaid: boolean;
}
/** The addresses they wrote in this chat, the newest last. Each has a short name, because a model that copies forty letters gets one wrong now and then. */
export function addressBook({ all, moves }: Pick<Moment, "all" | "moves">): Known[] {
  const paid = paidBefore(moves);
  return unique(all.flatMap((message) => addressesIn(words(message)))).slice(-6).map((address, index) => ({ name: `A${index + 1}`, address, isPaid: paid.some((one) => isSamePlace(one, address)) }));
}

/** The addresses to tap on a send card: the ones they wrote themselves, the newest first, and the one on the card before. Only those that money can go to. */
function addressesToTap({ all, offers, snapshot, standing, networks }: Moment): string[] {
  const coins = snapshot?.coins ?? [], early = all.length - offers.length;
  const said = [...all.keys()].reverse().flatMap((index) => given(all[index]!, all[index - 1], offers[index - early], coins, networks).reverse()), before = standing?.kind === "send" ? standing.draft.address : null;
  return unique([...said, ...(before === null ? [] : [before])]).filter((address) => networks(address).length > 0);
}

/** What each tool does. Nothing in here moves money: the two tools that are about money fill in a card, and what goes on that card is decided by `MoneyRules`. */
export class Toolbox {
  readonly web: Web;
  private readonly own: () => Promise<Iterable<string>>;

  constructor(web: Web, own: () => Promise<Iterable<string>>) {
    [this.web, this.own] = [web, own];
  }
  private get now(): number {
    return this.web.clock.now();
  }

  async run(call: ModelCall, moment: Moment): Promise<Result> {
    let fields: Json = null;
    try {
      fields = parse(call.arguments === "" ? "{}" : call.arguments);
    } catch {
      // Told below.
    }
    if (!isObject(fields)) return failed("The arguments were not valid JSON. Try again.");
    const said = (name: string): string | null => { const value = dig(fields, name); return value instanceof JsonNumber ? value.text : typeof value === "string" && value.trim() !== "" ? value : null; };
    const result = await this.result(call.name, said, fields, moment).catch((error: unknown) => {
      if (error instanceof Refusal) return failed(error.message);
      throw error;
    });
    return { ...result, text: cutTo(result.text, mostTokens) };
  }

  private async result(name: string, said: (name: string) => string | null, fields: Json, moment: Moment): Promise<Result> {
    switch (name) {
      case "balance": return this.balance(moment);
      case "activity": return this.activity(said("coin"), moment);
      case "price": return this.price(said("coin") ?? "", moment);
      case "chart": return this.chart(said("coin") ?? "", said("span"), moment);
      case "draw": { const items = dig(fields, "items"); return this.draw(said("chart") ?? "", dig(fields, "clear") === true, Array.isArray(items) ? items : [], moment); }
      case "explain": case "address": return this.look(said("what") ?? said("address") ?? "", said("network"), moment);
      case "news": return this.news(said("coin"), moment);
      case "swap": return this.swap(said("from") ?? "", said("to") ?? "", said("amount") ?? "", moment);
      case "send": return this.send(said("coin"), said("to"), said("network"), said("amount"), moment);
      case "receive": return this.receive(said("coin") ?? "", said("network"), moment);
      case "remember": return remember(said("fact") ?? "", moment);
      default: return failed("There is no tool called that.");
    }
  }

  private balance({ snapshot }: Moment): Result {
    if (!snapshot) return failed("The balance can't be read right now. Say so, and don't guess.");
    return { text: holdingsText(snapshot, this.now, 25), detail: counted(snapshot.coins.filter((coin) => !isZero(coin.balance)).length, "coin"), card: { kind: "balance" } };
  }

  private activity(said: string | null, moment: Moment): Result {
    const coin = said === null ? undefined : rulesOf(moment).find(said), moves = coin ? moment.moves.filter((move) => touches(move, coin.id)) : moment.moves;
    if (moves.length === 0) return { text: "Nothing on record on this phone. A wallet restored here starts without its history.", detail: "Nothing yet" };
    return { text: moves.slice(0, 12).map((move) => lineOf(move, this.now)).join("\n") + (moves.length > 12 ? `\nand ${moves.length - 12} older ones` : ""), detail: counted(moves.length, "move") };
  }

  /**
   * An address takes money from one network, and what comes in over another is lost. So the network is one they named themselves in this message, whatever the model heard. Otherwise they pick it on the
   * card.
   */
  private receive(said: string, network: string | null, moment: Moment): Result {
    const rules = rulesOf(moment), coin = rules.coin(said), own = OwnWords.in(moment.fresh.at(-1) ?? "").text, list = coin.networks.map((one) => one.name).join(", ");
    if (!coin.isOffered || coin.networks.length === 0) return failed(`${coin.symbol} can't be received here.`);
    const named = placesIn(own, rules.coins), fitting = coin.networks.filter((one) => (named as ReadonlySet<string>).has(one.id));
    // Said by them, and no network of this coin or none that this wallet knows.
    const isOther = (name: string) => own.toLowerCase().includes(name.toLowerCase()) && !coin.networks.some((one) => one.id === chainNamed(name) || one.name.toLowerCase() === name.toLowerCase());
    if (named.size === 0 ? network !== null && isOther(network) : fitting.length === 0) return failed(`${coin.symbol} can't come in on that network. It can on: ${list}.`);
    const place = coin.networks.length === 1 ? coin.networks[0]! : fitting.length === 1 ? fitting[0]! : null;
    const where = place ? `on ${place.exchangeName ?? place.name}.` : `and lets them pick a network: ${list}. They didn't name one, so don't name one for them.`;
    return { text: `The card shows their address for ${coin.symbol} ${where} Tell them in one line that the sender has to use the same network.`, detail: coin.symbol, card: { kind: "receive", coin: coin.id, network: place } };
  }

  // Money

  private swap(from: string, to: string, amount: string, moment: Moment): Result {
    return card(() => {
      hasRoom(moment, mostSwaps);
      const rules = rulesOf(moment), { draft, notes } = rules.swap(from, to, amount), coin = rules.coins.find((one) => one.id === draft.from)!;
      if (moment.cards.some((one) => one.kind === "swap" && isSameSwap(one.draft, draft))) throw new Refusal("That card is already there.");
      const worth = draft.pay && coin.price !== null ? ` (${dollars(coin.price * toNumber(draft.pay))})` : "";
      return filled({ kind: "swap", draft }, swapWords(draft), worth + (draft.pay && draft.to !== null ? ", with the live price, the fee and the button" : ""), notes);
    });
  }

  private send(coin: string | null, to: string | null, network: string | null, amount: string | null, moment: Moment): Result {
    return card(() => {
      hasRoom(moment, mostSends);
      const address = addressBook(moment).find((one) => one.name.toLowerCase() === to?.toLowerCase())?.address ?? to, { draft, notes } = rulesOf(moment).send(coin, address, network, amount);
      const known = addressesToTap(moment).filter((one) => one !== draft.address);
      if (draft.address === null && known.length > 0) notes.push("The addresses they wrote are there to tap.");
      return filled({ kind: "send", draft: { ...draft, known } }, sendWords(draft), "", notes);
    });
  }

  // The market

  private async price(said: string, moment: Moment): Promise<Result> {
    const coin = moment.snapshot ? rulesOf(moment).find(said) : undefined;
    if (!coin?.isOffered) return this.strangerPrice(said);
    const ask: ChartAsk = { coin: coin.id, symbol: coin.symbol, name: coin.name, span: "1H", drawings: [] }, week = await new Candles(this.web).candles(ask, "1H", null, 169).catch(() => []), price = coin.price ?? week.at(-1)?.close ?? null;
    if (price === null) return failed(`There is no price for ${coin.symbol} right now.`);
    const day = range(week.slice(-24)), all = range(week), worth = worthOf(coin);
    const text = `${coin.symbol} (${coin.name}) ${dollars(price)}${coin.dayChange === null ? "" : `, ${percent(coin.dayChange)} over 24h`}${week.length > 100 ? `, ${percent(price / week[0]!.open - 1)} over 7 days` : ""}`
      + (day === null ? "" : `\n24h range ${day}`) + (all === null ? "" : `, 7 day range ${all}`) + (isZero(coin.balance) ? "" : `\nthey hold ${written(coin.balance)} ${coin.symbol}${worth === null ? "" : ` = ${dollars(worth)}`}`);
    return { text, detail: `${coin.symbol} ${dollars(price)}`, card: { kind: "price", coin: coin.id } };
  }

  /** A coin this wallet doesn't have. It can be looked at, and not bought here. */
  private async strangerPrice(said: string): Promise<Result> {
    const source = new Candles(this.web), symbol = bareTicker(said), market = await source.market(symbol).catch(() => null);
    if (market) {
      const week = await source.candles({ coin: null, symbol, name: symbol.toUpperCase(), span: "1H", drawings: [] }, "1H", null, 169).catch(() => []), last = week.at(-1);
      if (last) {
        const day = week.length > 24 ? `, ${percent(last.close / week[week.length - 25]!.close - 1)} over 24h` : "", name = market.units === 1 ? market.name : market.name.slice(1);
        return { text: `${name} ${dollars(last.close)}${day}, ${percent(last.close / week[0]!.open - 1)} over ${Math.floor(week.length / 24)} days. This wallet can't hold it.`, detail: `${name} ${dollars(last.close)}` };
      }
    }
    const pool = await source.pool(symbol).catch(() => null);
    if (!pool) return failed("No coin by that name with real money behind it. If they have its contract address, they can paste it.");
    const day = pool.dayChange === null ? "" : `, ${percent(pool.dayChange)} over 24h`, twins = pool.twins > 0 ? ` ${pool.twins} other coins use the same ticker, this is the one with the most money in it.` : "";
    return {
      text: `${quoted(`${pool.symbol} (${pool.name})`)} on ${foreignSymbol(pool.chain) ?? "a chain"}, ${dollars(pool.price)}${day}, ${dollars(Math.round(pool.depth))} of liquidity.${twins} This wallet can't hold it. Small coins like this can drop to nothing.`,
      detail: `${pool.symbol} ${dollars(pool.price)}`, isOutside: true,
    };
  }

  private async chart(said: string, wanted: string | null, moment: Moment): Promise<Result> {
    const span = candleSpans.find((one) => one.toLowerCase() === wanted?.toLowerCase()) ?? "1H", found = moment.snapshot ? rulesOf(moment).find(said) : undefined, coin = found?.isOffered ? found : undefined;
    const symbol = coin?.symbol ?? foreignSymbol(bareTicker(said))?.toUpperCase() ?? "", ask: ChartAsk = { coin: coin?.id ?? null, symbol, name: coin?.name ?? symbol, span, drawings: [] };
    let candles: readonly Candle[];
    try {
      candles = await new Candles(this.web).candles(ask, span, null, 150);
    } catch (error) {
      return failed(error instanceof CandleTrouble && error.kind === "unknownCoin" ? "There is no chart for that. No coin by that name trades with real money behind it." : "The chart can't be read right now.");
    }
    const facts = chartFacts(candles), name = `chart${moment.charts.size + 1}`, id = crypto.randomUUID();
    if (!facts) return failed("It has traded for too short a time for a chart.");
    return {
      text: `${name} is on the screen.\n${factsText(facts, symbol, span)}${coin ? "" : "\nthis wallet can't hold it"}`, detail: `${symbol}, ${span}`, card: { kind: "chart", ask }, cardId: id, chart: { card: id, name, ask, candles, facts },
    };
  }

  private draw(name: string, clears: boolean, items: readonly Json[], { charts }: Moment): Result {
    const chart = charts.get(name) ?? (charts.size === 1 ? [...charts.values()][0] : undefined);
    if (!chart) return failed(charts.size === 0 ? "There is no chart yet. Call chart first." : `There is no ${foreignSymbol(name) ?? "such chart"}. There is: ${[...charts.keys()].sort().join(", ")}.`);
    const { drawings, dropped } = readDrawings(items, chart.facts, chart.candles), all = [...(clears ? [] : chart.ask.drawings), ...drawings].slice(-mostDrawings);
    const text = (drawings.length === 0 ? "Nothing was drawn." : `Drawn: ${drawings.map((one) => `${one.label} ${pricesOf(one.shape)}`).join("; ")}`) + (dropped.length === 0 ? "" : `\nLeft out: ${dropped.join("; ")}`);
    return {
      text, detail: drawings.length === 0 ? couldNot : drawings.slice(0, 2).map((one) => one.label).join(", "), chart: { ...chart, ask: { ...chart.ask, drawings: all } }, ...(drawings.length === 0 && !clears ? {} : { drawn: { card: chart.card, drawings: all } }),
    };
  }

  // Chains and news

  private async look(said: string, network: string | null, moment: Moment): Promise<Result> {
    const text = addressBook(moment).find((one) => one.name.toLowerCase() === said.toLowerCase())?.address ?? said, chain: Chain | null = chainNamed(network);
    try {
      const found = await new ChainScout(this.web, await this.own()).look(text, chain);
      if (found.kind === "transaction") return { text: toldStory(found.story, this.now), detail: found.story.network.name, card: { kind: "story", story: found.story }, isOutside: true };
      return { text: toldAddress(found.story, this.now), detail: found.story.network.name, card: { kind: "address", story: found.story }, isOutside: true };
    } catch (error) {
      if (!(error instanceof ScoutTrouble)) return failed("The chain can't be read right now.");
      if (error.kind === "nothingThere") return failed("That is neither a hash nor an address. Ask them to paste the whole link or hash.");
      const quiet = error.silent.length === 0 ? "" : ` ${error.silent.slice(0, 4).map(chainName).join(", ")} gave no answer, so it can still be there.`;
      const what = isHash(text, chain) === false ? "No chain knows this address." : "That is the hash of a transaction, and not an address. No chain knows this transaction.";
      return { text: `${what}${quiet} Ask which network it is on, or whether it was copied whole. A very new one can take a minute.`, detail: "Not found" };
    }
  }

  private async news(said: string | null, moment: Moment): Promise<Result> {
    const coin = said !== null && moment.snapshot ? rulesOf(moment).find(said) : undefined, symbol = coin?.symbol ?? foreignSymbol(said);
    if (said !== null && symbol === null) return failed("Which coin?");
    const subject: Subject | null = said === null ? null : { symbol: symbol!.toUpperCase(), name: coin?.name ?? said }, items = await latestNews(this.web, subject).catch(() => null);
    if (!items) return failed("The news can't be read right now.");
    if (items.length === 0) return { text: "No news about it in the last week.", detail: "Nothing new" };
    const lines = items.map((one) => `${one.source}, ${ago(this.now - one.date)}: ${quoted(one.title)}${one.summary === null ? "" : ` ${quoted(one.summary)}`}`);
    return { text: lines.join("\n"), detail: counted(items.length, "headline"), card: { kind: "news", items }, isOutside: true };
  }
}

const bareTicker = (said: string): string => trimmed(said, (sign) => sign === "$" || sign === " ");

export const rulesOf = (moment: Moment): MoneyRules =>
  new MoneyRules({
    fresh: moment.fresh, all: moment.all, coins: moment.snapshot?.coins ?? [], paid: paidBefore(moment.moves), limits: moment.limits, sawOutside: moment.sawOutside, offers: moment.offers, standing: moment.standing,
    isStandingOpen: moment.isStandingOpen, placed: moment.cards.flatMap((one): SwapDraft[] => (one.kind === "swap" ? [one.draft] : [])), networks: moment.networks,
  });

function card(make: () => Result): Result {
  try {
    return make();
  } catch (error) {
    if (error instanceof Refusal) return failed(`No card: ${error.message}`);
    throw error;
  }
}

/**
 * What the model hears about a card. What is empty comes first, and never with a value for it: a model that has just passed one takes it for done. `CardWords` holds it to that.
 */
function filled(made: AgentCard, what: string, more: string, notes: readonly string[]): Result {
  const empty = missingNames(made), all = notes.map((note) => ` ${note}`).join("");
  if (empty === "") return { text: `The card is in front of them: ${what}${more}. Nothing has moved. They check it and approve it there.${all}`, detail: what, card: made };
  return {
    text: `EMPTY on the card: ${empty}. They didn't say it, or not clearly enough, and what you passed for it was not taken.${all} ${what === "" ? "Nothing else is on the card either." : `On the card is only: ${what}${more}.`} Nothing has moved. `
      + `Now say one short line in their language, such as "Fill in ${empty} on the card". Name no value for what is empty, and don't say that it is there or that they should confirm it.`,
    detail: what, card: made,
  };
}

function hasRoom({ snapshot, cards }: Moment, most: number): void {
  if (!snapshot) throw new Refusal("The balance can't be read right now, so nothing can be filled in. Say so.");
  if (cards.filter(isMoney).length < most) return;
  throw new Refusal(most === 1 ? "One send card for each answer, and it is up already. Tell them about that one, and that the next send comes after it." : `There are ${most} cards already. Let them do those first.`);
}

/** Only what they said about themselves. A page that was read can't plant anything that comes back in a later chat. */
function remember(said: string, { sawOutside, all }: Moment): Result {
  if (sawOutside) return failed("Not kept: other people's text was read in this chat.");
  const fact = prose(said, 120);
  if (fact === null) return failed("There was nothing to keep.");
  if (findRefs(fact).length > 0 || holdsSecret(fact) || /password|seed|private key|passcode/i.test(fact)) return failed("Not kept: addresses, passwords and seed phrases are never remembered.");
  const roots = (text: string) => (text.toLowerCase().match(/[\p{Alphabetic}\p{M}\p{N}]+/gu) ?? []).filter((word) => count(word) >= 4).map((word) => Array.from(word).slice(0, 5).join(""));
  const heard = new Set(roots(all.join(" "))), own = roots(fact);
  if (own.filter((word) => heard.has(word)).length * 2 < own.length) return failed("Not kept: keep it to what they said, in their words.");
  return { text: "Kept. No need to mention it.", detail: "", fact };
}

function range(candles: readonly Candle[]): string | null {
  return candles.length <= 20 ? null : `${dollars(Math.min(...candles.map((one) => one.low)))} to ${dollars(Math.max(...candles.map((one) => one.high)))}`;
}

function pricesOf(shape: ChartShape): string {
  switch (shape.kind) {
    case "level": return priceText(shape.price);
    case "zone": return `${priceText(shape.low)} to ${priceText(shape.high)}`;
    case "line": return `${priceText(shape.from.price)} to ${priceText(shape.to.price)}`;
    case "marker": return priceText(shape.at.price);
    case "plan": {
      const { isLong, entry, stop, target } = shape;
      return `${isLong ? "long" : "short"} entry ${priceText(entry)}, stop ${priceText(stop)}, target ${priceText(target)}, ${(Math.abs(target - entry) / Math.abs(entry - stop)).toFixed(1)} to 1`;
    }
  }
}

// Words

export function toldStory(story: ChainStory, now: number): string {
  const { status, fee, feeSymbol } = story, when = story.date === null ? "" : `, ${ago(now - story.date)}`, lines = [`${quoted(story.sentence)} on ${story.network.name}`];
  lines.push(`status: ${status.kind === "pending" ? "not in a block yet" : status.kind === "done" ? "done" : `failed${status.reason === null ? "" : `, ${quoted(status.reason)}`}`}${when}`);
  for (const { owner, ownerName, amount, symbol, worth } of story.changes) {
    const size = amount.units < 0n ? { ...amount, units: -amount.units } : amount;
    lines.push(`${ownerName === null ? shortAddress(owner) : quoted(ownerName)} ${amount.units > 0n ? "+" : "-"}${written(size)} ${quoted(symbol)}${worth === null ? "" : ` (${dollars(worth)})`}`);
  }
  if (story.more > 0) lines.push(`and ${story.more} more changes`);
  if (fee && feeSymbol !== null) lines.push(`fee ${written(fee)} ${feeSymbol}${story.feeWorth === null ? "" : ` (${dollars(story.feeWorth)})`}`);
  if (story.contractName !== null) lines.push(`used: ${quoted(story.contractName)}${story.method === null ? "" : `, ${quoted(story.method)}`}`);
  return [...lines, ...story.unknowns.map((one) => `not known: ${one}`)].join("\n");
}

export function toldAddress(story: AddressStory, now: number): string {
  const { holdings, recent } = story, more = story.more > 0 ? ` and ${story.more} more` : "";
  return [
    `${shortAddress(story.address)}${story.name === null ? ", no public name" : ` known as ${quoted(story.name)}`}, most used on ${story.network.name}`, ...(story.isUnused ? ["never used, nothing has ever happened there"] : []),
    ...(story.isContract === true ? ["it is a contract, not a person's wallet"] : []), ...story.warnings.map((one) => `WARNING: ${one}`),
    ...(holdings.length === 0 ? [] : [`holds: ${holdings.map((one) => `${written(one.amount)} ${quoted(one.symbol)}${one.worth === null ? "" : ` ${dollars(one.worth)}`}`).join(", ")}${more}`]),
    ...(story.unpriced > 0 ? [`${story.unpriced} other tokens without a price, mostly junk`] : []), ...(story.alsoOn.length === 0 ? [] : [`also used on ${story.alsoOn.map((one) => one.name).join(", ")}`]),
    ...recent.map((one) => `last: ${quoted(one.sentence)}${one.date === null ? "" : ` ${ago(now - one.date)}`}`), "who is behind it can't be known from the chain",
  ].join("\n");
}
