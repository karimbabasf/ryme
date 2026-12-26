import { type Amount, isZero } from "../amount";
import type { Coin, Network } from "../wallet";
import { type CardPart, isSamePlace, missingNames, networkOf, onCoin } from "./cards";
import { chainNamed } from "./chains/chain";
import type { SendDraft } from "./contract";
import { type Filled, inCoins, type MoneyRules } from "./money-rules";
import { compare, cut, minus, none, num, type Num, ofAmount, over as divided, shortest, size as sizeOf } from "./num";
import { isAll, isSameAmount, OwnWords, type Said } from "./own-words";
import { canBeATextOfOthers, PlainWords } from "./plain-words";
import { given } from "./written";

export const emptySend: SendDraft = { coin: null, network: null, address: null, amount: null, known: [] };

/** What goes on the card of a send: what their last message says in so many words, on top of the card it changes. The model has to have heard the same, and nothing it says by itself gets there. */
export class SendTalk {
  private readonly rules: MoneyRules;
  private readonly words: PlainWords;
  /** The card their message changes, and one that is open, whether it does or not. */
  private readonly old: SendDraft | null;
  readonly standing: SendDraft | null;
  /** The message may be the text they were just speaking of. Or it comes late, after other talk, so nobody can tell what it says yes to. */
  private readonly isATextOfOthers: boolean;
  private readonly isLate: boolean;
  /** A sentence that can't be read, with another address in it than the one on the card. Then nobody is on the card, and that one is there to tap. */
  readonly bringsAddress: boolean;

  constructor(rules: MoneyRules) {
    const { fresh, networks, standing, offers = [], isStandingOpen } = rules.facts, { coins } = rules;
    const before = fresh.slice(0, -1), last = fresh.at(-1) ?? "", own = OwnWords.in(last), offer = offers.at(-1) ?? null;
    const read = (message: string) => new PlainWords(message, coins, networks);
    // "30" right after the card is about it. After "How many days back?" it isn't.
    const card = standing?.kind === "send" ? standing.draft : null, changed = before.every((message) => read(message).isSmallTalk) ? card : null;
    let words = new PlainWords(last, coins, networks, changed);
    this.isATextOfOthers = words.hasAddress && canBeATextOfOthers(before.at(-1), offer);
    if (this.isATextOfOthers) words = new PlainWords("", [], networks);
    // A yes to whatever the agent asked about the wish right before it. Who gets it and over which network they have to say again.
    const wish = before.at(-1);
    if (words.form === null && own.isClearYes && wish !== undefined && !canBeATextOfOthers(before.at(-2), offers.at(-2) ?? null)) words = read(wish).sum;
    this.isLate = words.form === null && own.isClearYes && before.some((message) => read(message).form !== null);
    const others = words.form === null && changed ? given(last, before.at(-1), offer, coins, networks).filter((address) => !isSamePlace(address, changed.address ?? "")) : [];
    this.bringsAddress = others.length > 0;
    let old = words.form === "change" || (this.bringsAddress && !words.hasValues) ? changed : null;
    if (old && this.bringsAddress) {
      const place = old.network;
      old = { ...old, address: null, network: place && others.some((address) => networks(address).some((one) => one.id === place.id)) ? place : null };
    }
    [this.rules, this.words, this.old, this.standing] = [rules, words, old, isStandingOpen ? card : null];
  }

  /** Why there is no card for it, where there is none. */
  get refusal(): string | null {
    if (this.isATextOfOthers) return "They just spoke of something that somebody wrote, and this can be that text. Tell them what you think of it. If they want to send that themselves, they have to write it once more.";
    if (this.words.form !== null || this.bringsAddress) return null;
    if (this.standing) return this.asItWas;
    if (this.isLate) return "They didn't ask for a send just now: there was other talk since, so a yes can be to anything, and no card was made. Nothing went wrong, so don't say that. Ask them to write the whole send once more in one message, with amount, coin, address and network.";
    return this.words.isSmallTalk || OwnWords.in(this.rules.facts.fresh.at(-1) ?? "").isNo ? "They didn't ask for a send just now. Answer them." : null;
  }

  get asItWas(): string {
    const empty = missingNames({ kind: "send", draft: this.standing ?? emptySend });
    return `Their card is in front of them as it was${empty === "" ? "" : `, EMPTY on it: ${empty}`}, and they can change any part of it there. A send to somebody else comes after this one. Say that in one short line.`;
  }

  /** The card, and what the agent has to tell them about it. */
  card(symbol: string | null, wanted: string | null, named: string | null, text: string | null): Filled<SendDraft> {
    const { rules, words, old } = this, { facts, coins } = rules, notes: string[] = [];
    /** What is said now counts if the model heard the same. What was on the card stays, also where the model leaves it out. */
    const isHeard = (part: CardPart, heard: string | null, isSame: (heard: string) => boolean) => (heard === null ? !words.says.has(part) : isSame(heard));

    const coin = words.says.has("coin") ? words.coin : ((old?.coin && coins.find((one) => one.id === old.coin)) || null);
    let sends: Coin | null = null;
    if (coin && isHeard("coin", symbol, (heard) => rules.find(heard) === coin)) {
      if (isZero(coin.balance)) notes.push(`They hold no ${coin.symbol}.`);
      else sends = coin;
    }
    if (words.hasBadAddress) notes.push("What they wrote as the address is none. A letter may be wrong, or it is a transaction.");
    const address = words.address ?? old?.address ?? null;
    let to: string | null = null;
    if (address && isHeard("address", wanted, (heard) => isSamePlace(heard, address))) {
      if (facts.limits.onlyKnownPeople && !facts.paid?.some((one) => isSamePlace(one, address))) notes.push("Their settings allow sends only to people they have paid before, and this one is new.");
      else to = address;
    }

    const homes = address === null ? null : facts.networks(address), canGo = (id: string) => (coin ? onCoin(coin, id)?.canSend === true : true);
    const said = words.says.has("network") ? words.network && networkOf(words.network) : (old?.network ?? null);
    let over: Network | null = null;
    if (said) {
      const isHome = homes?.some((one) => one.id === said.id) !== false;
      if (canGo(said.id) && isHome && said.canSend) {
        if (isHeard("network", named, (heard) => chainNamed(heard) === said.id)) over = onCoin(coin, said.id) ?? said;
      } else if (words.says.has("network")) {
        // The one it could go over instead is theirs to pick. On an exchange's address for Base, money that comes in over Ethereum can be lost.
        const why = isHome ? `${coin?.symbol ?? "that coin"} can't go over it from here.` : "that address is none on it.";
        notes.push(`They said ${said.name}, and ${why} Tell them, and that they pick another one on the card or ask for an address on another network.`);
      }
    }
    // There is only one, and they named none, not on the card before either, unless somebody else gets it now.
    if (!over && !words.says.has("network") && (!old?.network || words.says.has("address")) && sends && to) {
      const fitting = (homes ?? []).flatMap((one) => { const own = onCoin(coin, one.id); return own?.canSend ? [own] : []; });
      if (fitting.length === 1) over = fitting[0]!;
    }

    // Twenty-five of one coin are not twenty-five of another.
    const amount: Said | null = words.says.has("amount") ? words.amount : old?.amount ? { kind: "coins", value: ofAmount(old.amount) } : null;
    const sized = (coin === null || sends) && amount ? this.size(amount, coin, text, notes) : null;
    return { draft: { coin: sends?.id ?? null, network: over, address: to, amount: sized, known: [] }, notes };
  }

  private size(amount: Said, coin: Coin | null, text: string | null, notes: string[]): Amount | null {
    const units = (one: Said): Num | null => {
      if (one.kind === "coins") return one.value;
      if (one.kind === "dollars") return coin && inCoins(one.value, coin);
      return isAll(one) && coin ? ofAmount(coin.spendable) : null;
    };
    const size = units(amount);
    if (!size) return null;
    if (text !== null) {
      // The model may have turned the dollars into coins by itself.
      const heard = OwnWords.of(text).amounts[0], same = heard && units(heard), room = amount.kind === "coins" ? none : divided(size, num(100));
      if (!heard || !(isSameAmount(heard, amount) || (same && compare(sizeOf(minus(same, size)), room) <= 0))) return null;
    } else if (this.words.says.has("amount")) return null;
    if (!coin) return shortest(cut(size, mostDecimals));
    const exact = cut(size, coin.decimals);
    return this.rules.isFine(exact, coin, ofAmount(coin.spendable), notes) ? exact : null;
  }
}

/** For an amount that has no coin yet. More than any coin here has. */
const mostDecimals = 24;
