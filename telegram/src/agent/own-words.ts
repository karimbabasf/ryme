import { wordlist } from "@scure/bip39/wordlists/english.js";
import type { Coin } from "../wallet";
import { digits, spelled } from "./digits";
import { num, type Num, over, same, times } from "./num";
import { after, all, bare, before, count, first, has, hasNumber, isBlank, isLetter, isNumber, places, re, swap, words } from "./pattern";

/** An amount as it was said. A `share` of 0.5 is half of what they hold. */
export interface Said {
  readonly kind: "coins" | "dollars" | "share";
  readonly value: Num;
}
export const isSameAmount = (a: Said, b: Said): boolean => a.kind === b.kind && same(a.value, b.value);
export const isAll = (one: Said): boolean => one.kind === "share" && same(one.value, num(1));
const coinsOf = (value: Num): Said => ({ kind: "coins", value }), dollarsOf = (value: Num): Said => ({ kind: "dollars", value }), shareOf = (value: Num): Said => ({ kind: "share", value });

/**
 * What a person said themselves, told apart from what they pasted, quoted or only asked about. The money rules go by this and by nothing else, so every doubt here ends in a
 * question to the person and never in a card.
 */
export class OwnWords {
  /** Their own part of the message. */
  readonly text: string;
  /** They want to know something. Amounts and addresses in here are what the question is about, and not a wish. */
  readonly isAsking: boolean;
  /** There was more in it: a quote, a pasted text, a link or code. */
  readonly hasOthers: boolean;

  private constructor(text: string, isAsking: boolean, hasOthers: boolean) {
    [this.text, this.isAsking, this.hasOthers] = [text, isAsking, hasOthers];
  }

  static in(message: string): OwnWords {
    // Curly quotes and straight ones mean the same.
    const whole = message.normalize("NFC").trim().replace(/[\u201C\u201D\u201E\u00AB\u00BB]/g, '"').replace(/[\u2018\u2019]/g, "'");
    // Code blocks, quotes and forwarded lines are somebody else's.
    const plain = swap(swap(swap(whole, codeBlock, " "), quote, " "), loneQuote, " ");
    const lines = plain.split("\n").map((line) => line.trim()).filter((line) => line !== "" && !line.startsWith(">"));
    const top = lines[0] ?? "", asks = isQuestion(top);
    let own = lines.join("\n");
    const isLong = count(own) > 400;
    // "What does this mean:" and then a text: the text is what it is about. A wall of text is nobody's own words.
    if (lines.length > 1 && (asks || isLong)) own = top;
    else if (isLong) own = own.split(/[.?!\n]/, 1)[0]!;
    else if (asks) own = own.slice(0, first(own, endOfAsking)?.index ?? own.length);
    const text = swap(own, link, " ").trim();
    return new OwnWords(text, asks || text === "", count(text) + 2 < count(words(whole).join(" ")));
  }

  /** Words that are somebody's own already. */
  static of(text: string): OwnWords {
    return new OwnWords(text, false, false);
  }

  /** What the agent suggested itself, without anything it repeated from others. */
  static suggested(text: string): OwnWords {
    // Every second part stands between two marks.
    const own = text.normalize("NFC").split(/["\u201C\u201D\u201E\u00AB\u00BB\u2039\u203A]/).filter((_, index) => index % 2 === 0);
    return OwnWords.of(own.join(" ").replaceAll("*", ""));
  }

  private get low(): string {
    return this.text.toLowerCase();
  }
  private get plain(): string {
    return bare(this.low);
  }

  // Answers to a suggestion

  /** Whether this says yes to what was just suggested, picks from it, or wishes for something of its own. Whatever asks, declines or only thanks doesn't. */
  get isYes(): boolean {
    return !this.isAsking && !this.isNo && !this.isSmallTalk;
  }

  get isNo(): boolean {
    return has(this.plain, no);
  }

  private get isSmallTalk(): boolean {
    const { plain } = this;
    // A thumb says yes.
    return plain === "" ? !this.text.includes("\u{1F44D}") : has(plain, smallTalk);
  }

  /** A yes that can't mean anything else, for what can't be taken back. */
  get isClearYes(): boolean {
    if (!this.isYes) return false;
    const { plain } = this, said = plain.split(/[^\p{Alphabetic}\p{M}']+/u).filter(Boolean);
    // "Yes, that one." "Yep, that's hers."
    if (said[0] !== undefined && yeses.has(said[0]) && said.every((word) => yeses.has(word) || afterYes.has(word))) return true;
    return has(plain, clearYes);
  }

  /** For a question: whether it is about moving money from one coin to another. */
  get isAboutMoving(): boolean {
    return has(this.plain, moving);
  }

  // Coins

  /** Whether this coin is what they want to have: "to ETH", "into some ETH", "buy $50 of ETH". */
  aims(coin: Coin): boolean {
    const text = this.low;
    return spoken(coin).some((name) =>
      places(text, name).some(([start, end]) => {
        if (isLetter(after(text, end))) return false;
        const said = words(text.slice(0, start)), last = said.at(-1);
        while (said.length > 0 && (filler.has(said.at(-1)!) || hasNumber(said.at(-1)!))) said.pop();
        // "For 90 dollars" is the price, and "for ether" the goal.
        const isPrice = last !== undefined && hasNumber(last), word = said.at(-1);
        return word !== undefined && (towards.has(word) || (!isPrice && (word === "for" || word === "in")));
      }),
    );
  }

  /** The coins they name, as something to have or to give, in their order. In "100 dollars of eth" nobody speaks of a dollar coin, and "not doge" and "instead of ETH" are about none. */
  named(coins: readonly Coin[]): Coin[] {
    const said = OwnWords.of(swap(swap(this.low, dollarWords, " "), notThis, (found) => (hasNumber(found) ? found : " ")));
    return coins
      .filter((coin) => said.names(coin))
      .map((coin) => ({ coin, at: Math.min(...spoken(coin).map((name) => said.text.indexOf(name)).filter((at) => at >= 0), said.text.length) }))
      .sort((a, b) => a.at - b.at)
      .map(({ coin }) => coin);
  }

  namesAny(coins: readonly Coin[]): boolean {
    return this.named(coins).length > 0;
  }

  /** The coin they pay with, where they say so: "with my usdc", or the first one after "swap" or "sell". */
  payer(named: readonly Coin[]): Coin | undefined {
    const text = this.low, ends = all(text, paysWith).map((found) => found.index + found[0].length);
    const coin = named.find((one) => spoken(one).some((name) => ends.some((end) => text.startsWith(name, end))));
    if (coin) return coin;
    const verb = first(text, giving);
    if (!verb) return undefined;
    const rest = text.slice(verb.index + verb[0].length);
    return named.find((one) => spoken(one).some((name) => rest.includes(name)));
  }

  get isSelling(): boolean {
    return has(this.low, selling);
  }
  /** "Half of that". */
  get isOfThat(): boolean {
    return has(this.low, ofThat);
  }

  counts(amount: Said, coin: Coin): boolean {
    return amount.kind === "coins" && countsIn(amount.value, coin, this.text);
  }

  /**
   * The amounts that can't be anything else. "Three coins", "3 ways" and "the top 2" count things, and a number in letters only counts as money with a coin behind it.
   */
  clearAmounts(coins: readonly Coin[]): Said[] {
    const text = this.low, counted = all(text, things).flatMap((found) => readPlain(found[1] ?? found[2]));
    const written = all(text, number).flatMap((found) => digits(bare(found[0])) ?? []);
    return this.amounts.filter((amount) => {
      if (amount.kind !== "coins" || coins.some((coin) => this.counts(amount, coin))) return true;
      return !counted.some((one) => same(one, amount.value)) && written.some((one) => [1, 1000, 1_000_000, 100].some((by) => same(times(one, num(by)), amount.value)));
    });
  }

  /** "100 each". */
  get isForEach(): boolean {
    return has(this.low, forEach);
  }
  /** "Split it three ways". */
  get isSplit(): boolean {
    return has(this.low, splitting);
  }

  /** Whether they named this coin, by its ticker, its name or what people call it. */
  names(coin: Coin): boolean {
    const text = this.low;
    return spoken(coin).some((name) => {
      // Chinese goes on without a space: "25 USDC到".
      const isWord = (sign: string) => /^\p{M}/u.test(sign) || (isLetter(sign) && !/^[\u4E00-\u9FFF]/.test(sign)) || (isNumber(sign) && !isLetter(name));
      return places(text, name).some(([start, end]) => !isWord(before(text, start)) && !isWord(after(text, end)));
    });
  }

  // Amounts

  private seen: { amounts: Said[]; isUnclear: boolean } | undefined;
  private get read(): { amounts: Said[]; isUnclear: boolean } {
    return (this.seen ??= readAmounts(this.text));
  }
  /** Every amount that is in the words. "1,000", "1k", "$50", "50 bucks", "ten", "half my sol", "25%", "all of it". */
  get amounts(): readonly Said[] {
    return this.read.amounts;
  }
  /** There is an amount in here that isn't for sure, or something that makes it another one: "1.500", "half a sol", "all but 5", "50 cents", "10 more". Then nobody guesses. */
  get isUnclear(): boolean {
    return this.read.isUnclear;
  }
}

const codeBlock = re`${"```"}[\s\S]*?(?:${"```"}|$)`, quote = re`"[^"]{3,}"`, loneQuote = re`(?:^|\s)'[^'\n]{12,}'(?=\s|$|[.,!?])`, link = re`(?i)https?:\/\/\S+`, endOfAsking = re`[:?](?:\s|$)`;

const no = re`^(?:(?:hmm+|um+|uh|well|oh|sorry|actually|ok|okay|and),?\s+)*(?:no|nope|nah|not|don't|dont|do not|never|stop|cancel|wait|hold on|later|maybe later|forget|skip|leave it|neither|none|nein|non|nej|nee|нет|不)\b`;
const smallTalk = re`^(?:(?:ok|okay|oh|cool|great|nice|perfect|got it|alright),?\s+)*(?:thanks|thank you|thx|ty|cheers|bye|hi|hey|hello|yo|lol|haha|hmm+|wow|interesting|i see|got it|gracias|merci|danke)(?:\s+(?:you|man|bro|a lot|so much|anyway))*$`;
const clearYes = re`^(?:(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|exactly|confirmed?|perfect|sounds good|please|please do|go ahead|go for it|do it|do that|send it|let's do it|that's right|si|sí|claro|dale|hazlo|oui|vas-y|ja|genau|mach das|sim|da|да|давай|好|好的|可以|是的?|👍)[\s,.!]*)+$`;
const yeses = new Set("yes yeah yep yup sure ok okay correct right exactly si sí oui ja sim da да".split(" "));
const afterYes = new Set("that that's thats it it's its this is the one same address wallet hers his her him theirs mine my please send there to go do mom's mom dad's dad".split(" "));
const moving = re`\b(?:swap|buy|sell|trade|convert|exchange|put|move|turn|split|divide|spread|invest|spend|get|change|switch|rebalance|into|comprar?|vender?|cambiar?|acheter|vendre|kaufen|verkaufen|tauschen)\b`;
const filler = new Set(["some", "more", "a", "bit", "of", "the", "my", "little"]), towards = new Set(["to", "into", "buy", "buying", "get", "getting", "->", "=>", "\u2192"]);
const dollarWords = re`\$\s?[\d.,]+k?|(?:\d|\b(?:ten|twenty|thirty|forty|fifty|hundred|thousand))k?\s*(?:dollars?|bucks|usd)\b|\b(?:dollars?|bucks|usd)\s+(?=(?:worth\s+)?(?:of|in)\b)`;
const notThis = re`\b(?:not|no|except|but|without|than|instead\s+of)\s+(?:the\s+|my\s+|any\s+)?[\w\-]+`;
const paysWith = re`\b(?:with|from|using)\s+(?:my\s+|some\s+|the\s+|all\s+|\$?\d[\d.,]*k?\s+)*`, giving = re`\b(?:swap|sell|convert|exchange|trade|turn|change|put|move|split|dump|spend|invest|pay)\b`;
const selling = re`\b(?:sell|selling|dump|cash\s+out)\b`, ofThat = re`\bof\s+(?:that|it|this)\b`, number = re`\d[\d.,]*`;
const things = re`\b(?:top|first|last|next|best|biggest|these|those|other)\s+(\d+)\b|\b(\d+)\s*(?:coins?|tokens?|assets?|ways?|parts?|pieces?|things?|options?|choices?|times?|h|hours?|days?|weeks?|months?|years?|others?|different|equal|steps?|of\s+(?:them|those|these))\b`;
const forEach = re`\b(?:each|apiece|a piece|per|every one|same|also|as well|another|jeweils|cada uno|chacun)\b`;
const splitting = re`\b(?:split|divide|spread|part|some\s+of|evenly|equally|equal parts|between|among|half and half|fifty fifty|50\/50|teile|reparte|divise)\b`;

const readPlain = (text: string | undefined): Num[] => (text !== undefined && /^\d{1,60}$/.test(text) ? [{ n: BigInt(text), d: 1n }] : []);

/** "Should I sell?" is one. "Can you sell half my ETH?" is a wish with good manners. */
function isQuestion(line: string): boolean {
  const plain = line.toLowerCase();
  return !has(plain, polite) && (plain.includes("?") || has(plain, asking));
}
const polite = re`^(?:(?:hey|hi|ok|okay|yo|so|and|now|then|well|please|pls|yes|yeah|sure),?\s+)*(?:(?:can|could|would|will) (?:you|u|we)(?: please| pls| just)?\s+|(?:please|pls|just|go ahead and|let's|lets|i want to|i wanna|i'd like to|i would like to|i need to|help me(?: to)?)\s+)?(?:swap|send|buy|sell|convert|exchange|trade|transfer|pay|withdraw|move|turn|change|put|set up|make|get me|switch)\b`;
const asking = re`^(?:(?:hey|hi|ok|okay|yo|so|and|but|well|please|pls|um|uh),?\s+)*(?:what|whats|what's|why|how|who|whos|who's|when|where|which|is|are|was|were|does|do(?!\s+(?:it|that|this|the|both|all|half|one|so|\$?\d))|did|should|explain|tell me|look at|check|read|translate|summari[sz]e|analy[sz]e|describe|thoughts|any news|show me|can i|could i|got this|i got|i received|someone|somebody|this says|it says|they say|he says|she says)\b`;

// Amounts

const listMark = re`(^|\n)[\s*\-]*\d{1,2}[.)](?=\s)`, cap = re`\b(?:no|not)\s+more\s+than\b|\bat\s+(?:most|least)\b|\bup\s+to\b`;
const unclear = re`\b(?:half|quarter|third)\s+(?:an?|of\s+an?|\d)\b|\band\s+a\s+half\b|\d\s*\/\s*\d|\b(?:but|except|minus|without|leave|keep)\s+(?:for\s+)?\$?\d|\b\d[\d.,]*\s*(?:%\s*|usdc\s*)?(?:more|less|fewer)\b|\b(?:more|less)\s+than\b|\b(?:except|besides|double|twice|triple)\b|\b(?:but|keep|leave)\s+(?:for\s+)?(?:one|two|three|four|five|ten|half|some)\b|\b(?:below|under|above|hits|reaches|(?:falls|drops|goes)\s+(?:to|below|above))\s+\$?\d|\d(?:kk|o)\b|\d\s*(?:cents?|grand|pesos?|euros?|yen|reais|pounds?)\b|\d\s?[€£¥]|[€£¥]\s?\d`;
/** A keycap, or a digit with something on it that nobody sees. Swift takes both for one sign, which is no digit to it. */
const joinedOn = re`\d[\p{M}\p{Cf}]`;
const third = re`\b(?:a|one|two)[ \-]thirds?\b`;
const picks = re`\b(?:first|second|third|fourth|last|other|next|that|this|which|the|another|top|bottom|middle|cheaper|safer|\d+(?:st|nd|rd|th))\s+ones?\b|\b\d+(?:st|nd|rd|th)\b|(?:\b(?:option|number|choice|plan)\s*|#)\d+\b|\ball\s+(?:of\s+(?:them|those|these)|two|three|four|five|\d)\b|\bboth(?:\s+of\s+them)?\b|\bthat's\s+(?:all|everything)\b|\b(?:all|everything)\s+(?:your|you|good|right|set)\b|\bfor\s+everything\b`;
const written = re`(?:^|[\s(~=+\u{4E00}-\u{9FFF}])(\$|usd ?)?\s?(\d[\d.,]*\d|\d|\.\d+)\s?(?:(k|m|mil|million|thousand|hundred)\b)?(?![a-z]*\d)(\s?%| percent)?(\s?\$| ?(?:dollars?|bucks|usd)\b)?`;
const inLetters = re`\b((?:(?:a|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)\b[ \-]?)+)(dollars?|bucks|percent)?\b`;
const powers: ReadonlyMap<string, number> = new Map([["k", 1000], ["thousand", 1000], ["m", 1_000_000], ["mil", 1_000_000], ["million", 1_000_000], ["hundred", 100]]);

/** In the languages most people here write in. A word that is missing only means one more question. */
const shares: ReadonlyMap<string, Num> = new Map([
  ..."all everything max maximum whole entire rest remaining todo toda todos tout toute tous alles tudo tutto всё все 全部".split(" ").map((word) => [word, num(1)] as const),
  ..."half mitad moitié moitie hälfte halbe metade metà половину 一半".split(" ").map((word) => [word, num(0.5)] as const),
  ..."quarter cuarto quart viertel quarto".split(" ").map((word) => [word, num(0.25)] as const),
]);

function readAmounts(text: string): { amounts: Said[]; isUnclear: boolean } {
  // Digits inside an address or a hash are no amount. And a list starts its lines with numbers, which "I'd only do 50. Want me to?" doesn't.
  let plain = words(swap(text, listMark, (_, start) => start ?? "")).filter((word) => count(word) < 26).join(" ").toLowerCase();
  // A cap is an amount like any other.
  plain = swap(plain, cap, " ");
  let isUnclear = has(plain, unclear) || has(plain, joinedOn);
  // A third is an amount, and the third is not.
  const amounts = all(plain, third).map((found) => shareOf(over(num(found[0].startsWith("two") ? 2 : 1), num(3))));
  // "The second one", "option 2" and "all three" pick something. They are no amounts, and neither are "that's all" and "all your help".
  plain = swap(swap(plain, third, " "), picks, " ");
  for (const [, sign, figures = "", power, percent, after] of all(plain, written)) {
    const value = digits(figures);
    if (value === null) {
      isUnclear = true;
      continue;
    }
    const whole = times(value, num(powers.get(power ?? "") ?? 1));
    amounts.push(percent !== undefined ? shareOf(over(whole, num(100))) : sign !== undefined || after !== undefined ? dollarsOf(whole) : coinsOf(whole));
  }
  for (const [, spelledOut = "", unit] of all(plain, inLetters)) {
    const said = spelledOut.split(/[ -]/).filter((word) => word !== "" && word !== "a");
    if (said.length === 0) continue;
    const value = spelled(said);
    if (value === null) isUnclear = true;
    else amounts.push(unit === "percent" ? shareOf(over(value, num(100))) : unit !== undefined ? dollarsOf(value) : coinsOf(value));
  }
  for (const word of plain.match(/[\p{Alphabetic}\p{M}]+/gu) ?? []) {
    const share = shares.get(word);
    if (share) amounts.push(shareOf(share));
  }
  return { amounts, isUnclear };
}

/** "0.1 ETH" or "0.1 of my ether", for telling which side an amount is counted in. */
export function countsIn(value: Num, coin: Coin, text: string): boolean {
  const plain = text.toLowerCase();
  return [coin.symbol, coin.name].some((name) =>
    places(plain, name.toLowerCase()).some(([start, end]) => {
      if (isLetter(after(plain, end))) return false;
      const last = withoutOf(withoutOf(plain.slice(0, start))).split(" ").filter(Boolean).at(-1);
      return last !== undefined && OwnWords.in(`use ${last}`).amounts.some((one) => one.kind === "coins" && same(one.value, value));
    }),
  );
}
function withoutOf(text: string): string {
  let end = text.length;
  while (end > 0 && isBlank(text[end - 1]!)) end -= 1;
  const kept = text.slice(0, end), word = ["of", "in", "my", "worth"].find((one) => kept.endsWith(one));
  return word === undefined ? kept : kept.slice(0, -word.length);
}

// Names

const nicknames: ReadonlyMap<string, readonly string[]> = new Map([
  ["BTC", ["bitcoins", "xbt"]], ["ETH", ["ether", "eths"]], ["USDC", ["dollars", "dollar", "usd", "bucks", "stables", "stablecoins", "stablecoin", "cash"]], ["USDT", ["tether", "stables", "stablecoins", "stablecoin"]],
  ["GRAM", ["ton", "toncoin"]], ["DOGE", ["dogecoins"]], ["BNB", ["binance coin"]], ["XRP", ["ripple"]], ["TRX", ["tron"]], ["AVAX", ["avalanche"]], ["LTC", ["litecoins"]], ["SOL", ["sols"]],
]);
export const nicknamesOf = (coin: Coin): readonly string[] => nicknames.get(coin.symbol) ?? [];
const spoken = (coin: Coin): string[] => [coin.symbol, coin.name, ...nicknamesOf(coin)].map((name) => name.toLowerCase()).filter(Boolean);

/** What people call a network, beside its name. */
export const placeNames: ReadonlyMap<string, readonly string[]> = new Map([
  ["eth", ["mainnet", "erc20", "erc-20"]], ["arb", ["arbitrum", "arbitrum one", "arb one"]], ["pol", ["matic"]], ["bsc", ["bnb", "bnb chain", "binance smart chain", "bep20", "bep-20"]], ["tron", ["trc20", "trc-20"]],
]);

// Secrets

const walletWords: ReadonlySet<string> = new Set(wordlist);
/** A key as NEAR, Bitcoin, Stellar and Sui write it. */
const writtenKey = [re`(?i)ed25519:[1-9A-HJ-NP-Za-km-z]{80,}`, re`\b[xyz]prv[1-9A-HJ-NP-Za-km-z]{100,}`, re`\b[KL5][1-9A-HJ-NP-Za-km-z]{50,51}\b|\bS[A-Z2-7]{55}\b|\bsuiprivkey1[a-z0-9]{50,}`];

/** Twelve wallet words in a row, or a private key. Such a message never leaves the phone. */
export function holdsSecret(message: string): boolean {
  if (writtenKey.some((form) => has(message, form))) return true;
  let run = 0;
  // Numbers between them change nothing: "1. shoot 2. island".
  for (const word of message.normalize("NFKC").toLowerCase().match(/[\p{Alphabetic}\p{M}]+/gu) ?? []) {
    run = walletWords.has(word) ? run + 1 : 0;
    if (run >= 12) return true;
  }
  return false;
}

