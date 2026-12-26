import type { Coin } from "../wallet";
import { isMoney, isSamePlace } from "./cards";
import type { AgentCard, CardId, SavedCard, SavedTurn } from "./contract";
import { compare, ofAmount } from "./num";
import { OwnWords } from "./own-words";
import { has, re } from "./pattern";
import { type NetworksOf, PlainWords } from "./plain-words";
import { emptySend } from "./send-talk";
import { freshOf } from "./turns";

/**
 * Which older cards a new one takes the place of. "Make it 30" is the same move with another number, and "also 30 to SOL" is a second one. With two cards open for one wish, both could be
 * approved. Only their words and the cards themselves decide this, and never the model. Where they leave it open, two different swaps are two swaps, and only one send stays open.
 */
export class NewerCard {
  private readonly turns: readonly SavedTurn[];
  private readonly coins: readonly Coin[];
  /** What they said since the last card about money, the newest first. The agent's own words are among them where they said yes to them. */
  private readonly said: readonly OwnWords[];
  /** What their last message plainly says about a send. */
  private readonly send: PlainWords;

  /** `turns` is the chat up to their last message. */
  constructor(turns: readonly SavedTurn[], coins: readonly Coin[], networks: NetworksOf) {
    [this.turns, this.coins] = [turns, coins];
    this.send = new PlainWords(turns.findLast((turn) => turn.isMine)?.text ?? "", coins, networks, emptySend);
    this.said = freshOf(turns).reverse().flatMap(({ text, offer }) => {
      const words = OwnWords.in(text);
      return [words, ...(words.isClearYes && offer !== null ? [OwnWords.suggested(offer)] : [])];
    });
  }

  /** The cards it replaces, with those that these had replaced themselves: all of them stand for one wish, and that is paid once. */
  replacedBy(card: AgentCard): CardId[] {
    // "No, show me my coins instead" is no other move.
    if (!isMoney(card)) return [];
    const { turns } = this, cards = turns.flatMap((turn) => turn.cards), gone = new Set(cards.flatMap((one) => one.replaces));
    const open = cards.filter((one) => isUndecided(one) && !gone.has(one.id)), last = turns.findLastIndex((turn) => turn.cards.some((one) => isMoney(one.card)));
    const closed = this.taken(card, open, last < 0 ? [] : turns[last]!.cards.filter((one) => open.includes(one)), last >= 0 && this.isSplit(last));
    return closed.flatMap((old) => [old.id, ...old.replaces.filter((id) => cards.some((one) => one.id === id && isUndecided(one)))]);
  }

  private taken(card: AgentCard, open: readonly SavedCard[], last: readonly SavedCard[], isSplit: boolean): readonly SavedCard[] {
    const sends = open.filter((one) => one.card.kind === "send");
    if (card.kind === "send" && sends.length > 0) return this.closed(sends, last);
    const { said } = this, meaning = said.map(meaningOf).find((one) => one !== null) ?? null;
    if (meaning === "another") return [];
    const same = open.filter((one) => isSameMove(one.card, card));
    // What else it can be about: the cards of the last answer, those that pay with the same coin first.
    const alike = last.filter((one) => one.card.kind === card.kind), sharing = alike.filter((one) => paidBy(one.card) === paidBy(card)), pool = [sharing, alike].find((some) => some.length > 0) ?? last;
    // "No, all of it to SOL" takes back the whole split, and "make the ETH one 20" a part of it.
    if (same.length > 0) return isSplit && said.some(takesAllBack) ? [...pool, ...same.filter((one) => !pool.includes(one))] : same;
    if (meaning !== "change") return said.some(goesOn) ? [] : last.filter((one) => this.isRedirected(one.card, card));
    const named = pool.filter((one) => { const goal = this.goal(one.card); return goal !== undefined && said.some((words) => words.names(goal)); });
    return named.length === 0 ? pool : named;
  }

  /** One send is open at a time, or the one with the mistake on it could be approved as well. Only a whole send to somebody else is a second one, and a change is about the last. */
  private closed(sends: readonly SavedCard[], last: readonly SavedCard[]): readonly SavedCard[] {
    const { send } = this;
    if (send.form === "change") return sends.filter((one) => last.includes(one));
    if (send.form !== "send" || send.takesBack) return sends;
    return sends.filter(({ card }) => card.kind === "send" && (card.draft.address === null || isSamePlace(card.draft.address, send.address ?? "")));
  }

  /** One wish over several cards: they named fewer amounts than there are cards. */
  private isSplit(answer: number): boolean {
    const cards = this.turns[answer]!.cards.filter((one) => isMoney(one.card)).length, wish = this.turns.slice(0, answer).findLast((turn) => turn.isMine);
    return cards > 1 && wish !== undefined && OwnWords.in(wish.text).amounts.length < cards;
  }

  /** The same money somewhere else, or other money to the same place, and they never said that part again: it comes from the card that is there. */
  private isRedirected(old: AgentCard, card: AgentCard): boolean {
    if (old.kind !== "swap" || card.kind !== "swap") return false;
    const [was, is] = [old.draft, card.draft];
    if (was.from === is.from) return isSamePay(was.pay, is.pay) && !this.said.some((words) => words.amounts.length > 0);
    const goal = this.goal(card);
    return was.to === is.to && goal !== undefined && !this.said.some((words) => words.names(goal));
  }

  private goal(card: AgentCard): Coin | undefined {
    return card.kind === "swap" ? this.coins.find((coin) => coin.id === card.draft.to) : undefined;
  }
}

/** One that was approved goes its way, and one they said no to is closed already. */
const isUndecided = ({ card, outcome }: SavedCard): boolean => isMoney(card) && (outcome === null || outcome.kind === "failed");
const paidBy = (card: AgentCard): string | null => (card.kind === "swap" ? card.draft.from : card.kind === "send" ? card.draft.coin : null);
type Pay = Extract<AgentCard, { kind: "swap" }>["draft"]["pay"];
const isSamePay = (a: Pay, b: Pay): boolean => (a === null || b === null ? a === b : compare(ofAmount(a), ofAmount(b)) === 0);
/** From the same coin into the same one. Only the amount is another, or the older one was not filled in yet. */
const isSameMove = (old: AgentCard, card: AgentCard): boolean => old.kind === "swap" && card.kind === "swap" && old.draft.from === card.draft.from && (old.draft.to === card.draft.to || old.draft.to === null);

// Words

function meaningOf(words: OwnWords): "change" | "another" | null {
  const text = words.text.toLowerCase();
  if (has(text, instead)) return "change";
  if (has(text, onTop)) return "another";
  return words.isNo || has(text, re`^\W*(?:actually|sorry|oops|whoops|on\s+second\s+thought)\b`) ? "change" : null;
}
const instead = re`\b(?:instead|rather|replace|i\s+meant?|(?:change|switch)\s+(?:it|that|the)|make\s+(?:it|that|them|this|the)|other\s+way\s+a?round|en\s+vez|en\s+lugar|mejor|au\s+lieu|plut[o\u{F4}]t|statt|stattdessen|lieber|invece|meglio|em\s+vez|melhor|вместо|лучше)\b|改成|换成|換成|而不是`;
const onTop = re`\b(?:also|as\s+well|another|additional(?:ly)?|extra|one\s+more|on\s+top|in\s+addition|separate(?:ly)?|same\s+(?:for|with|in|into|to)|too(?=\W*(?:$|please\b|pls\b))|(?:\d[\d.,]*k?|some|bit|few)\s+(?:[a-z]+\s+)?more|tambi[e\u{E9}]n|adem[a\u{E1}]s|otr[oa]s?|aussi|encore|en\s+plus|auch|noch|weitere[nrs]?|anche|ancora|altr[oiae]|tamb[e\u{E9}]m|outr[oa]s?|ещё|еще|также|тоже)\b|^\W*plus\b|再|还|還|另外`;

/** "And SOL", "now SOL": it goes on from what is there, and takes nothing back. */
const goesOn = (words: OwnWords): boolean => has(words.text.toLowerCase(), re`^\W*(?:and|now|next|then|y|ahora|luego|et|puis|und|jetzt|dann|e|и|теперь|потом)\b`);

/** "No, SOL", "only BTC and ETH", "BTC and ETH instead". Not "the ETH one", and not "NEAR instead of ETH". */
function takesAllBack(words: OwnWords): boolean {
  const text = words.text.toLowerCase();
  return !has(text, re`\bone\b|\binstead\s+of\b`) && (words.isNo || has(text, re`\b(?:instead|only|just|all|everything)\b`));
}
