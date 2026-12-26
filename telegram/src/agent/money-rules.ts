import { type Amount, isZero, part } from "../amount";
import { coinsEn as written, dollarsEn as dollars } from "../ui/format";
import type { Coin, SwapRequest } from "../wallet";
import { isSameSend } from "./cards";
import { foreignSymbol } from "./chains/foreign";
import type { AgentCard, AgentLimits, SendDraft, SwapDraft } from "./contract";
import { digits } from "./digits";
import { cut, isAbout, isMore, minus, most as largest, num, type Num, ofAmount, ofNumber, over, same, sum, times, toNumber } from "./num";
import { countsIn, isAll, OwnWords, type Said } from "./own-words";
import { bare, isNumber, re, swap, trimmed } from "./pattern";
import { isAboutSending, type NetworksOf } from "./plain-words";
import { SendTalk } from "./send-talk";
import { usualLimits } from "./settings";

/** Why there is no card. Written for the model, so it can ask for the right thing. */
export class Refusal extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "Refusal";
  }
}

/** A card, and what the agent has to tell them about a part of it that stays empty. */
export interface Filled<Draft> {
  readonly draft: Draft;
  readonly notes: string[];
}

export interface Facts {
  /** The person's messages since the last card about money, oldest first. One wish makes one card. */
  readonly fresh: readonly string[];
  /** All of their messages in this chat. */
  readonly all: readonly string[];
  readonly coins: readonly Coin[];
  /** Whoever has really got something from them. */
  readonly paid?: readonly string[];
  readonly limits: AgentLimits;
  /** Whether words of strangers are in this chat, as far back as the model sees it or read since the person last spoke. */
  readonly sawOutside?: boolean;
  /** What the agent said right before each of the fresh messages, unless it came with a card about money. */
  readonly offers?: readonly (string | null)[];
  /** The card about money before their fresh messages, with what they changed on it by hand, unless they approved it. Those messages can change it. */
  readonly standing?: AgentCard | null;
  /** It is there to be approved, or several are. Not when they said yes or no to it. */
  readonly isStandingOpen?: boolean;
  /** The swaps it has already filled in for this very message. */
  readonly placed?: readonly SwapDraft[];
  readonly networks: NetworksOf;
}

export const usualSlippage: SwapRequest["slippage"] = 0.005;
const room = num(1.01);

/**
 * Decides whether the agent may put a swap or a send in front of somebody. The model only names things. Every number and every address on a card comes out of the person's own words or
 * their wallet, and this is where that is made sure of. A swap stays inside the wallet, so there the agent may choose and suggest. A send can't be taken back, so its address never comes
 * from anybody else. It can't move anything: what it gives back is a filled-in question that still takes a tap and a face or a password.
 */
export class MoneyRules {
  readonly facts: Facts;
  readonly coins: readonly Coin[];
  private readonly last: string;
  private readonly offer: string | null;

  constructor(facts: Facts) {
    this.facts = facts;
    this.coins = facts.coins;
    this.last = facts.fresh.at(-1) ?? "";
    this.offer = facts.offers?.at(-1) ?? null;
  }

  // Swap

  /** The money stays in the wallet, so what the person leaves open the agent may choose. What they said is not its to change, and where strangers have a say it chooses nothing. */
  swap(from: string, to: string, amount: string): Filled<SwapDraft> {
    const { facts, coins } = this;
    if (!facts.limits.maySwap) throw new Refusal("The person turned swaps off for you in Settings. Tell them, and that they can swap from the wallet itself.");
    const heard = this.coin(from), getting = this.coin(to), last = OwnWords.in(this.last);
    if (heard === getting) throw new Refusal("Both sides are the same coin.");
    if (!getting.isOffered) throw new Refusal(`${getting.symbol} can be sold here, and not bought.`);
    // Nobody wants a card after "any news?" or "no thanks".
    const isWish = last.isAsking ? last.isAboutMoving || last.amounts.length > 0 : last.isYes || (last.isNo && (last.amounts.length > 0 || coins.some((coin) => last.names(coin))));
    if (!isWish) throw new Refusal("They didn't ask for a swap. Answer them, and if one fits, suggest it and ask.");
    const offer = this.agreedOffer(), talk = [last, ...(offer ? [offer] : []), ...this.agreed(facts.fresh.slice(0, -1)).reverse()], isOpen = !facts.sawOutside && !last.hasOthers;
    const old = facts.standing?.kind === "swap" ? facts.standing.draft : null;
    // "25 more usdc to Ada" is for somebody called Ada.
    if (!old && !offer && !talk.some((words) => words.isAboutMoving) && this.isForSomebody(getting)) {
      throw new Refusal(`They said nothing of swapping, and ${getting.symbol} is also what somebody can be called. If they want to send, call send. If you can't tell, ask them which of the two they mean.`);
    }

    const goals = talk.map((words) => this.sides(words).to).find((side) => side.length > 0);
    let goal: Coin | null = null;
    if (goals) goal = goals.includes(getting) ? getting : null;
    else if (old) goal = old.to === getting.id ? getting : null;
    else if (isOpen && (last.isAboutMoving || !last.namesAny(coins))) goal = getting;
    // Who pays is never put right here: one of the two heard wrong, and only they know which.
    const before = old && coins.find((coin) => coin.id === old.from), payers = talk.map((words) => this.sides(words).from).find((side) => side.includes(heard) || side.length === 1) ?? (before ? [before] : null);
    if (payers && !payers.includes(heard)) {
      const turn = old ? " To turn the card around, they can tap the arrows on it." : "";
      throw new Refusal(`It isn't clear which coin they pay with: ${heard.symbol} or ${payers.map((coin) => coin.symbol).join(", ")}. Ask them, in one short line.${turn}`);
    }
    if (!payers && (!isOpen || (!facts.isStandingOpen && !last.isAboutMoving && last.namesAny(coins)))) throw new Refusal("They have not said what they pay with. Ask them.");
    if (goal === heard || (!goal && offer && !last.namesAny(coins))) throw new Refusal("They said yes to nothing that can be swapped. Ask them which coin.");
    if (isZero(heard.balance)) throw new Refusal(`They hold no ${heard.symbol}. Say what they do hold.`);
    const notes: string[] = [], isSplit = goals ? goals.filter((coin) => coin !== heard).length > 1 : isOpen && !old;
    // Their own words named what pays, not a suggestion of the agent's.
    const named = talk.filter((words) => words !== offer).map((words) => this.sides(words).from).find((side) => side.length > 0), isNamed = named?.length === 1 && named[0] === heard;
    const pay = this.pay(amount, heard, getting, talk, offer, old?.from === heard.id ? old.pay : null, isOpen, isNamed, isSplit, notes);
    return { draft: { from: heard.id, to: goal?.id ?? null, pay, slippage: usualSlippage }, notes };
  }

  /** The coins a message can mean for each side, and none for a side it says nothing about. */
  private sides(words: OwnWords): { from: Coin[]; to: Coin[] } {
    const named = words.named(this.coins), goals = named.filter((coin) => coin.isOffered && words.aims(coin));
    if (named.length === 0) return { from: [], to: [] };
    const first = words.payer(named) ?? (goals.length === 0 || goals.includes(named[0]!) ? undefined : named[0]), amounts = words.clearAmounts(this.coins);
    // "50 USDC to ETH and 1 SOL to BTC": each coin with a number on it pays.
    const payers = named.filter((coin) => !goals.includes(coin) && (coin === first || (first !== undefined && amounts.some((amount) => words.counts(amount, coin)))));
    if (payers.length === 0) return { from: goals.length === 0 && named.length > 1 ? named : [], to: named };
    const rest = named.filter((coin) => !payers.includes(coin));
    // Who sells and names no other coin wants dollars.
    const dollar = rest.length === 0 && words.isSelling ? this.find("usd") : undefined;
    return { from: payers, to: dollar ? [dollar] : rest };
  }

  /** How much a swap pays, in whole coins. The newest word about it counts, and null is for what can't be read or isn't theirs. */
  private pay(
    text: string, coin: Coin, other: Coin, said: readonly OwnWords[], offer: OwnWords | null, before: Amount | null, isOpen: boolean, isNamed: boolean, isSplitAlready: boolean, notes: string[],
  ): Amount | null {
    const { coins } = this, used = sum((this.facts.placed ?? []).filter((one) => one.from === coin.id && one.pay).map((one) => ofAmount(one.pay!)));
    const everything = ofAmount(coin.spendable), left = minus(everything, used), old = before && ofAmount(before);
    /** Whatever coin it was said in. */
    const units = (amount: Said, words: string): Num | null => {
      // A part is the swap page's own sum. All of it is what can go, and more than all of it stays more, so it is no card.
      if (amount.kind === "share") return isAll(amount) ? everything : isMore(amount.value, num(1)) ? times(ofAmount(coin.balance), amount.value) : ofAmount(part(amount.value, coin.balance, coin.decimals));
      if (amount.kind === "dollars") return inCoins(amount.value, coin);
      const counted = countsIn(amount.value, coin, words) ? undefined : coins.find((one) => countsIn(amount.value, one, words));
      if (!counted) return amount.value;
      return counted.price === null || !coin.price || coin.price <= 0 ? null : over(times(amount.value, ofNumber(counted.price)), ofNumber(coin.price));
    };
    const clear = (words: OwnWords): Num[] => {
      const all = words.clearAmounts(coins), isOurs = all.some((amount) => words.counts(amount, coin));
      return all.filter((amount) => !isOurs || words.counts(amount, coin) || !coins.some((one) => words.counts(amount, one))).flatMap((amount) => units(amount, words.text) ?? []);
    };
    const speaks = (words: OwnWords) => words.isUnclear || clear(words).length > 0;
    const heard = (symbol: string): Num | null => {
      const amount = OwnWords.in(`use ${text}`).amounts[0];
      return amount === undefined ? null : isAll(amount) ? left : units(amount, `use ${text} ${symbol}`);
    };

    const talk = this.picksByNumber ? said.slice(1) : [...said];
    let source = talk.findIndex(speaks), isSplit = isSplitAlready;
    if (source < 0) {
      const wanted = heard(coin.symbol);
      if (!wanted) return null;
      if (old) return same(wanted, old) ? before : null;
      // A part is the agent's suggestion, and all of it is never its own idea. Who named what pays and no amount means all of it ("swap my ETH to SOL").
      return isOpen && (isMore(everything, wanted) || (isNamed && same(wanted, left))) ? this.fitted(wanted, left, coin, notes) : null;
    }
    // "Should I swap 100 USDC?", then "ETH is at $2,000, up 1%. Want me to?", then "yes": where none of the agent's numbers is an amount, what they wrote themselves is what they said yes to.
    if (offer && talk[source] === offer) {
      const wanted = heard(coin.symbol);
      if (wanted && !clear(offer).some((one) => isAbout(wanted, one))) {
        talk[source] = this.withoutFacts(offer, toNumber(minus(everything, wanted)));
        if (!speaks(talk[source]!)) {
          const own = talk.findIndex((words, index) => index > source && speaks(words));
          if (own < 0) return null;
          [source, isSplit] = [own, false];
        }
      }
    }
    const words = talk[source]!;
    if (words.isUnclear) return null;
    let amounts = clear(words);
    // "Half of that" is half of what was talked about. "Half" alone is that or half of what they have, and only clear when both are the same.
    const share = words.clearAmounts(coins)[0];
    if (amounts.length === 1 && share?.kind === "share" && isMore(num(1), share.value) && !words.names(coin)) {
      const whole = talk.slice(source + 1).map((one) => clear(one)[0]).find((one) => one !== undefined) ?? old;
      if (whole && words.isOfThat) amounts = [times(whole, share.value)];
      else if (whole && !same(times(whole, share.value), amounts[0]!)) return null;
    }
    const top = largest(amounts), asked = OwnWords.in(`use ${text}`).amounts[0], wanted = asked && heard(words.counts(asked, other) ? other.symbol : coin.symbol);
    if (!top || !wanted) return null;
    // The model rounds. What they said is what goes on the card, or a part of it when it goes over several coins.
    const pay = amounts.find((one) => isAbout(wanted, one)) ?? (isSplit || words.isSplit ? wanted : null), isForEach = talk.slice(0, source + 1).some((one) => one.isForEach);
    if (!pay || isMore(pay, times(top, room)) || (!isForEach && isMore(sum([used, pay]), times(sum(amounts), room)))) return null;
    return this.fitted(pay, left, coin, notes);
  }

  /**
   * The agent's suggestion without the numbers that only say how things stand: a price, what they hold and what would be left of it, its share of the wallet, how far it went.
   * "2,500" can be read in two ways, and to know a price again either will do.
   */
  private withoutFacts(offer: OwnWords, left: number): OwnWords {
    const worth = this.coins.map((coin) => (coin.price ?? 0) * toNumber(ofAmount(coin.balance))), total = worth.reduce((all, one) => all + one, 0);
    const parts = total > 0 ? worth.filter((one) => one > 0).map((one) => one / total) : [];
    const facts = [...this.coins.flatMap((coin) => (coin.isDollar ? [] : (coin.price ?? []))), ...this.coins.map((coin) => toNumber(ofAmount(coin.balance))), ...worth, total, left];
    const text = swap(swap(offer.text, change, " "), figure, (all, digit, percent) => {
      const found = digits(digit!), value = found ? toNumber(found) : parseFloat(digit!.replaceAll(",", "")) || 0;
      const isFact = percent !== undefined ? parts.some((one) => Math.abs(one * 100 - value) <= 1) : facts.some((one) => one > 0 && Math.abs(one - value) <= one / 100);
      return isFact ? " " : all;
    });
    return OwnWords.of(text);
  }

  /** Within what they have. A hair more than that means all of it. */
  private fitted(pay: Num, left: Num, coin: Coin, notes: string[]): Amount | null {
    const amount = cut(isMore(pay, left) && !isMore(pay, times(left, room)) ? left : pay, coin.decimals);
    return this.isFine(amount, coin, left, notes) ? amount : null;
  }

  /** A word for sending, or the coin written like a name. */
  private isForSomebody(coin: Coin): boolean {
    const message = this.last;
    if (isAboutSending(message)) return true;
    return OwnWords.in(message).named(this.coins).includes(coin) && (message.match(/[\p{Alphabetic}\p{M}]+/gu) ?? []).some((word) => people.has(word.toLowerCase()) && word !== word.toUpperCase() && OwnWords.of(word).names(coin));
  }

  /** The agent's suggestion, if it asked for a yes and got one, or a choice, or "no, SOL instead". */
  private agreedOffer(): OwnWords | null {
    const { offer } = this, last = OwnWords.in(this.last);
    return offer?.includes("?") && this.facts.fresh.length > 0 && (last.isYes || (last.isNo && last.namesAny(this.coins))) ? OwnWords.suggested(offer) : null;
  }

  /** "2", after a list that has a line with that number. */
  get picksByNumber(): boolean {
    const last = bare(this.last);
    if (this.offer === null || [...last].length !== 1 || !isNumber(last)) return false;
    return this.offer.split("\n").map((line) => line.replace(/^[ *-]+/, "")).some((line) => line.startsWith(`${last}.`) || line.startsWith(`${last})`));
  }

  // Send

  /** Money that leaves is gone, so nothing on this card is a guess, and nothing is the agent's choice. See `SendTalk`. */
  send(symbol: string | null, to: string | null, network: string | null, amount: string | null): Filled<SendDraft> {
    if (!this.facts.limits.maySend) throw new Refusal("The person turned sends off for you in Settings. Tell them, and that they can send from the wallet itself.");
    const talk = new SendTalk(this), why = talk.refusal;
    if (why !== null) throw new Refusal(why);
    const filled = talk.card(symbol, to, network, amount);
    if (talk.standing && !talk.bringsAddress && isSameSend(filled.draft, talk.standing)) throw new Refusal(talk.asItWas);
    return filled;
  }

  // Amounts

  /** Their messages that count as a wish: what they said themselves, and what they asked about if they agreed to it later. */
  private agreed(messages: readonly string[]): OwnWords[] {
    const words = messages.map((message) => OwnWords.in(message));
    return words.filter((one, index) => !one.isAsking || words.slice(index + 1).some((later) => later.isYes) || (index === words.length - 1 && OwnWords.in(this.last).isYes));
  }

  /** Whether there is enough of it, and whether it is within the limit they set for the agent. */
  isFine(amount: Amount, coin: Coin, left: Num, notes: string[]): boolean {
    if (amount.units <= 0n) return false;
    const value = ofAmount(amount), everything = ofAmount(coin.spendable), limit = this.facts.limits.mostPerMove;
    if (isMore(value, left)) {
      const held = ofAmount(coin.balance), rest = (most: Num, part: Num) => written(cut(minus(most, part), coin.decimals));
      // They have that much, and it is only the fee that is in the way.
      const why = same(everything, left) && !isMore(value, held) ? `, and ${rest(held, everything)} of it stays for the network's fee, so at most ${written(coin.spendable)} can go.`
        : `${isMore(everything, left) ? `, and ${rest(everything, left)} of it is on the other cards` : ""}, which is less than that.`;
      notes.push(`They hold ${written(coin.balance)} ${coin.symbol}${why} Tell them.`);
      return false;
    }
    if (limit !== null && (coin.price === null || isMore(times(value, ofNumber(coin.price)), num(limit)))) {
      const why = coin.price === null ? "a coin without a price, so it can't be checked" : "over it";
      // They may never have been in Settings, and nobody is told that they chose what they did not.
      const whose = limit === usualLimits.mostPerMove ? `Every new wallet starts with a limit of ${dollars(limit)} per move for you, and it still stands` : `They set a limit of ${dollars(limit)} per move for you`;
      notes.push(`${whose}. This is ${why}. Tell them, and that they can change it in Settings.`);
      return false;
    }
    return true;
  }

  // Coins

  /** One of the wallet's coins, by its ticker or name. Something held under a ticker that an app coin has is never taken for it. */
  find(text: string): Coin | undefined {
    const wanted = trimmed(text, (sign) => sign === "$" || sign === " ").toLowerCase();
    const named = (word: string) => {
      const is = (one: string) => one.toLowerCase() === word;
      return this.coins.find((coin) => coin.isOffered && (is(coin.id) || is(coin.symbol) || is(coin.name))) ?? this.coins.find((coin) => is(coin.id)) ?? this.coins.find((coin) => is(coin.symbol) && !isZero(coin.balance));
    };
    return named(wanted) ?? (otherNames.has(wanted) ? named(otherNames.get(wanted)!) : undefined);
  }

  coin(text: string): Coin {
    const found = this.find(text);
    if (found) return found;
    throw new Refusal(`This wallet has no ${foreignSymbol(text) ?? "such coin"}. It has: ${this.coins.filter((coin) => coin.isOffered).map((coin) => coin.symbol).join(", ")}.`);
  }
}

/** Dollars in whole coins, by the price of now. Null where there is no price. */
export const inCoins = (value: Num, coin: Coin): Num | null => (coin.isDollar ? value : coin.price === null || coin.price <= 0 ? null : over(value, ofNumber(coin.price)));

/** Coins that are also what people are called. In capitals they are the coin. */
const people = new Set(["ada", "pepe", "ton", "uni", "link", "gram"]);
const otherNames: ReadonlyMap<string, string> = new Map(
  Object.entries({ ton: "gram", toncoin: "gram", wnear: "near", weth: "eth", dollars: "usdc", usd: "usdc", wbtc: "btc", ether: "eth", ripple: "xrp" }),
);
const change = re`(?i)\b(?:up|down|rose|fell|gained|lost|dropped)\s+(?:by\s+)?(?:about\s+|around\s+|nearly\s+)?\d[\d.,]*\s?%|[+\-\u{2212}]\d[\d.,]*\s?%|\d[\d.,]*\s?%\s+(?:up|down|higher|lower|today|this\s+week|over)\b`;
const figure = re`\$?(\d[\d.,]*\d|\d)(\s?%)?`;
