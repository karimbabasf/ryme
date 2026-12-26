import { networkIds, networkName, type NetworkId } from "../engine/networks";
import type { Coin, Network } from "../wallet";
import type { CardPart } from "./cards";
import type { SendDraft } from "./contract";
import { isHash } from "./chains/ref";
import { digits, spellings } from "./digits";
import { num, type Num, times } from "./num";
import { count, has, hasNumber, re, words as split } from "./pattern";
import { nicknamesOf, placeNames, type Said } from "./own-words";

/** The networks an address can be valid on. */
export type NetworksOf = (address: string) => readonly Network[];
export type Form = "send" | "change" | "sum";

/**
 * One word, with the letter the sentences are written in:
 * `A` an address, `Y` something like one, `N` a number, `D` one with a dollar sign, `U` whatever else counts, `C` a coin, `B` a network, `E` both,
 * `.` and `?` the marks behind a word, `X` a word that is in none of the sentences, and the rest in `english`.
 */
interface Word {
  readonly code: string;
  readonly text: string;
  readonly number?: Num | null;
  readonly coin?: Coin | undefined;
  readonly network?: NetworkId | undefined;
}

const a = "[BE]G?", sendForm = new RegExp(`^(?:(?:S?(?:N[CE]?|D(?:J?[CE])?|L[CE])|S[CE])(?:O${a})?TA\\.?(?:O${a})?|SA(?:N[CE]?|D(?:J?[CE])?|L[CE])(?:O${a})?)$`);
const changeForm = new RegExp(`^(?:M(?:N[CE]?|D(?:J?[CE])?)(?:O${a})?I?|(?:N[CE]?|D(?:J?[CE])?)I|[MP]?O${a}I?|M?BG?I|MBG?|W${a}|(?:P?T|V)?A(?:O${a})?I?)$`);
const amountAlone = new RegExp(`^(?:N[CE]?|D(?:J?[CE])?)(?:O${a})?$`), placeAlone = new RegExp(`^${a}$`);
const sumForm = /^(?:S(?:m?X|mXX|A)?(?:N[CE]|DJ?[CE])(?![^.?TORF])|(?:N[CE]|DJ?[CE])(?=[TOR]))/;
/** Words behind a whole send that don't say what it is for. The groups that point back at themselves never give up what they took. */
const takenBack = /(?:TA|SA(?=(DJ?.|N.))\1)(?=((?:O[BE]G?)?))\2(?!R|[FK.?]*$)/;

/**
 * What one message says about a send, where it is written in one of the few ways this app reads. They are English sentences, word for word, with nothing in them that isn't in its place:
 *
 *     send 25 usdc on base to 0x...     the whole send, with the recipient
 *     make it 30, on arbitrum, 0x...    a change to the card that is there
 *     send 25 usdc to my mom            how much of what, and nothing else
 *
 * Any other sentence says nothing here, and its parts stay open on the card. So what isn't understood costs a tap, and never fills in a wrong one.
 */
export class PlainWords {
  form: Form | null = null;
  /** The parts it speaks of. One that is in here without a value can't be read in one way only: "1.500". */
  says: ReadonlySet<CardPart> = new Set();
  amount: Said | null = null;
  coin: Coin | null = null;
  network: NetworkId | null = null;
  address: string | null = null;
  /** "No, send 25 ..." */
  takesBack = false;
  /** Nothing but a greeting, a thanks, a yes or a no. */
  isSmallTalk = false;
  /** There is an address in it, or something as long as one that is none. */
  hasAddress = false;
  hasBadAddress = false;
  /** It has a word in it for an amount, a coin or a network, wherever that stands. */
  hasValues = false;

  /** `card` is what a change would be about. A part that is open on it can be filled in by its value alone. */
  constructor(message: string, coins: readonly Coin[], networks: NetworksOf, card: SendDraft | null = null) {
    const words = read(message, coins, networks), all = words.map((word) => word.code).join("");
    const front = /^[FKZ.?]*/.exec(all)![0], rest = all.slice(front.length), core = rest.slice(0, rest.length - tail(rest));
    this.takesBack = front.includes("Z");
    this.isSmallTalk = core === "" && all !== "";
    [this.hasAddress, this.hasBadAddress, this.hasValues] = [all.includes("A"), all.includes("Y"), /[NDULqCBEG]/.test(all)];
    // "Can you send ...?" is a wish. Anything else with a question mark asks.
    if (core === "" || (all.includes("?") && !all.includes("K"))) return;

    let end = front.length + core.length;
    if (sendForm.test(core)) this.form = "send";
    else if (card && (changeForm.test(core) || (card.amount === null && amountAlone.test(core)) || (card.network === null && card.coin !== null && placeAlone.test(core)))) this.form = "change";
    else {
      // How much stands right behind the verb, or behind a short name, and what comes next can't make another amount of it. It is the only number and the only coin. Somebody's whole sentence
      // with more behind it can be taken back in there, so it says nothing, unless it is what the money is for.
      const sum = sumForm.exec(rest);
      const isAlone = !/[UL]|[ND].*[ND]/.test(all) && all.replace(/O[BE]/g, "").replace(/[^CE]/g, "").length === 1;
      if (!sum || !isAlone || takenBack.test(all)) return;
      [this.form, end] = ["sum", front.length + sum[0].length];
    }

    const says = new Set<CardPart>(), places = new Set<NetworkId>();
    for (let index = front.length; index < end; index += 1) {
      const word = words[index]!, last = index > front.length ? words[index - 1]!.code : " ";
      if (word.code === "A" && this.form !== "sum") {
        this.address = word.text;
        says.add("address");
      } else if (word.code === "N" || word.code === "D") {
        this.amount = word.number ? { kind: word.code === "D" ? "dollars" : "coins", value: word.number } : null;
        says.add("amount");
      } else if (word.code === "L") {
        this.amount = { kind: "share", value: num(1) };
        says.add("amount");
      } else if (word.code === "B" || (word.code === "E" && (last === "O" || last === "W" || core[0] === "E"))) places.add(word.network!);
      else if (word.code === "C" || word.code === "E") {
        this.coin = word.coin ?? null;
        says.add("coin");
      }
    }
    if (places.size > 0) {
      this.network = places.size === 1 ? [...places][0]! : null;
      says.add("network");
    }
    this.says = says;
  }

  /** Only how much of what, of a send that was said before. */
  get sum(): PlainWords {
    const sum = Object.assign(Object.create(PlainWords.prototype) as PlainWords, this);
    sum.form = this.form === null ? null : "sum";
    sum.says = new Set([...this.says].filter((part) => part === "amount" || part === "coin"));
    [sum.network, sum.address] = [null, null];
    return sum;
  }
}

function tail(codes: string): number {
  let length = 0;
  while (length < codes.length && "FK.?".includes(codes[codes.length - 1 - length]!)) length += 1;
  return length;
}

// Word by word

/** All the English it knows. The first three lines may stand in front, and the first two behind. */
const english: ReadonlyMap<string, string> = new Map(
  Object.entries({
    F: "hey|hi|hello|ok|okay|yes|and|now|also|just|please|pls|thanks|thank you|thx|i want to|i need to|i'd like to",
    K: "can you|could you|can i",
    Z: "no|sorry|actually",
    S: "send|pay|transfer", T: "to|to this address|to the address", O: "on|on the|over|via|using", G: "network", J: "of|in", L: "all my|all of my", R: "for", m: "my|our|the",
    M: "make it|change it to|change the amount to", W: "change the network to", V: "change the address to", P: "send it", I: "instead", Q: "me|us",
    U: ["half|quarter|third|double|twice|all|everything|rest|percent|cents|k|m", ...spellings.keys()].join("|"), q: "some|more|less",
  }).flatMap(([code, list]) => list.split("|").map((words) => [words, code] as const)),
);

function read(message: string, coins: readonly Coin[], networks: NetworksOf): Word[] {
  const pieces: Word[] = [];
  for (const piece of split(message.normalize("NFC").replaceAll("\u2019", "'"))) {
    let end = piece.length;
    while (end > 0 && ".,!?:;\u2026".includes(piece[end - 1]!)) end -= 1;
    const marks = piece.slice(end);
    if (end > 0) pieces.push(...spell(piece.slice(0, end), networks));
    // A colon is only a way to write "to this address: ...".
    if (/[^:]/.test(marks)) pieces.push({ code: marks.includes("?") ? "?" : ".", text: "" });
  }
  // Names and phrases of up to four words, the longest first.
  const named = namesOf(coins), words: Word[] = [];
  for (let index = 0; index < pieces.length; ) {
    let open = 0;
    while (open < 4 && index + open < pieces.length && "XU".includes(pieces[index + open]!.code)) open += 1;
    let found: Word | null = null, length = Math.max(1, open);
    for (; length > 0 && !found; length -= 1) {
      const text = pieces.slice(index, index + length).map((piece) => piece.text).join(" "), name = open > 0 ? named.get(text) : undefined, code = open > 0 ? english.get(text) : undefined;
      if (name) found = { code: !name.coin ? "B" : !name.network ? "C" : "E", text, ...name };
      else if (code) found = { code, text };
      if (found) break;
    }
    words.push(found ?? pieces[index]!);
    index += found ? length : 1;
  }
  return words;
}

const wrapped = /^(?:["'`]([^"'`]+)["'`]|<([^<>]+)>|\(([^()]+)\)|\u201C([^\u201D]+)\u201D)$/;

function spell(core: string, networks: NetworksOf): Word[] {
  // Quotes and brackets right around an address are only a way to write it.
  const inside = wrapped.exec(core), bare = inside ? (inside[1] ?? inside[2] ?? inside[3] ?? inside[4])! : core;
  if (count(bare) >= 25 || bare.startsWith("0x") || bare.endsWith(".near") || bare.endsWith(".tg")) {
    // Sixty-four hex digits are a transaction first.
    if (isHash(bare) !== true && networks(bare).length > 0) return [{ code: "A", text: bare }];
    if (hasNumber(bare)) return [{ code: "Y", text: bare }];
  }
  const text = core.toLowerCase(), figure = /^(\$)?([0-9][0-9.,]*|\.[0-9]+)(k)?([a-z]{2,})?$/.exec(text);
  if (figure) {
    const value = digits(figure[2]!), number: Word = { code: figure[1] === undefined ? "N" : "D", text: "", number: value && (figure[3] === undefined ? value : times(value, num(1000))) };
    return figure[4] === undefined ? [number] : [number, { code: "X", text: figure[4] }];
  }
  return [{ code: hasNumber(text) || /[\p{Sc}%]/u.test(text) ? "U" : "X", text }];
}

type Name = { readonly coin?: Coin | undefined; readonly network?: NetworkId | undefined };
/** They are the same for as long as the balance is, and a chat asks for them again and again. */
const names = new WeakMap<readonly Coin[], ReadonlyMap<string, Name>>();

function namesOf(coins: readonly Coin[]): ReadonlyMap<string, Name> {
  const known = names.get(coins);
  if (known) return known;
  const named = new Map<string, Name>();
  for (const network of networkIds) for (const name of [network, networkName(network).toLowerCase(), ...(network === "eth" ? [] : (placeNames.get(network) ?? []))]) named.set(name, { network });
  // "Dollars" are no coin, and a token that somebody called USDC is not that one.
  for (const coin of [...coins.filter((one) => !one.isOffered), ...coins.filter((one) => one.isOffered)]) {
    for (const name of [coin.symbol, coin.name, ...(coin.isDollar ? [] : nicknamesOf(coin))]) named.set(name.toLowerCase(), { coin, network: named.get(name.toLowerCase())?.network });
  }
  names.set(coins, named);
  return named;
}

// Other things it can tell

/** Whether it is about sending at all. */
export const isAboutSending = (message: string): boolean => has(message, re`(?i)\b(?:send|pay|transfer)\b`);

/** Whether it speaks of something that somebody has written. */
export const isAboutAText = (message: string): boolean => has(message, re`(?i)\b(?:messages?|texts?|e?-?mails?|dm(?:s|ed)?|letter|wrote|says|translate)\b`);

/** Whether a message can be a text of somebody else, by what was said right before it: "is this message real?", or the agent's "Paste it here". Its words alone don't tell. */
export const canBeATextOfOthers = (last: string | null | undefined, offer: string | null | undefined): boolean =>
  (last != null && isAboutAText(last)) || (offer != null && has(offer, re`(?i)\bpaste\b`) && !has(offer, re`(?i)\baddress`));

const notThere = new Set(["not", "no", "never", "except", "without", "don't"]);

/** The networks that are named for money to come in over: "on Base", "my Base address", or the name and nothing else. The message may hold any other words. */
export function placesIn(message: string, coins: readonly Coin[]): ReadonlySet<NetworkId> {
  const own = read(message.split(/["\u201C]/, 1)[0]!, coins, () => []).filter((word) => word.code !== "." && word.code !== "?");
  if (own.length === 1 && own[0]!.network) return new Set([own[0]!.network]);
  const found = own.flatMap((word, index) => {
    if (!word.network) return [];
    const before = own.slice(Math.max(0, index - 3), index), last = before.at(-1), isTheirs = !word.coin && ["address", "network", "wallet"].includes(own[index + 1]?.text ?? "");
    return (last?.code === "O" || last?.text === "or" || isTheirs) && !before.some((one) => notThere.has(one.text)) ? [word.network] : [];
  });
  if (found.length === 0 && has(message, re`(?i)\berc-?20\b`) && !own.some((word) => word.code === "B")) return new Set(["eth"]);
  return new Set(found);
}
