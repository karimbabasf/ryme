import { sha256 } from "@noble/hashes/sha2.js";
import { hex } from "@scure/base";
import { NoAnswer } from "../../engine/http";
import { dateAt } from "../chains/json";
import { visible } from "../chains/foreign";
import { orNull } from "../chains/read";
import type { NewsItem } from "../contract";
import { after, before, count, has, isNumber, places, re } from "../pattern";
import type { Web } from "../web";
import { oneWord } from "./candles";

/** A coin to look for, the way papers write about it. */
export interface Subject {
  readonly symbol: string;
  readonly name: string;
}
interface Paper {
  readonly name: string;
  readonly feed: string;
  readonly home: string;
}
const papers: readonly Paper[] = [
  { name: "The Block", feed: "https://www.theblock.co/rss.xml", home: "theblock.co" }, { name: "Decrypt", feed: "https://decrypt.co/feed", home: "decrypt.co" }, { name: "Blockworks", feed: "https://blockworks.com/feed", home: "blockworks.com" },
  { name: "Cointelegraph", feed: "https://cointelegraph.com/rss", home: "cointelegraph.com" }, { name: "The Defiant", feed: "https://thedefiant.io/api/feed", home: "thedefiant.io" }, { name: "crypto.news", feed: "https://crypto.news/feed/", home: "crypto.news" },
];
const google = "news.google.com", day = 86_400_000;

/**
 * Headlines from a handful of crypto papers, and from Google News for one coin, the newest first. What they say is what somebody wrote: shown with its source, and never a reason to move money by
 * itself. Throws only when nobody answered at all.
 */
export async function latestNews(web: Web, subject: Subject | null = null, most = 5): Promise<NewsItem[]> {
  const asked = subject === null ? papers : [...papers, { name: "Google News", feed: `https://${google}/rss/search?q=${oneWord(search(subject))}&hl=en-US&gl=US&ceid=US:en`, home: google }];
  const feeds = (await Promise.all(asked.map(async ({ name, feed, home }) => {
    const data = await orNull(web.data(feed, null, { keep: 300_000, timeout: 5000 }));
    return data === null ? null : readFeed(new TextDecoder().decode(data), name, home);
  }))).filter((feed) => feed !== null);
  if (feeds.length === 0) throw new NoAnswer();
  const now = web.clock.now(), oldest = now - (subject === null ? 2 : 7) * day;
  const fresh = feeds.flat().filter((item) => {
    if (item.date <= oldest || item.date >= now + 600_000 || has(item.title, filler)) return false;
    return subject === null ? has(`${item.title} ${item.summary ?? ""}`, context) : isAbout(item, subject);
  }).sort((a, b) => b.date - a.date);
  const seen = new Set<string>(), told = new Map<string, number>();
  // The same story runs in several papers, often under the same words. And no paper gets the whole page.
  return fresh.filter((item) => {
    const gist = (item.title.toLowerCase().match(/[\p{Alphabetic}\p{M}\p{N}]+/gu) ?? []).slice(0, 7).join(" "), already = told.get(item.source) ?? 0;
    if (seen.has(gist)) return false;
    seen.add(gist);
    if (already >= 2) return false;
    told.set(item.source, already + 1);
    return true;
  }).slice(0, most);
}

// About one coin

/** Names that are also everyday words need more than themselves. */
const aliases: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  NEAR: ["NEAR Protocol", "Near Protocol", "NEAR Foundation", "NEAR Intents", "NEAR AI"], GRAM: ["Toncoin", "TON Foundation", "TON blockchain", "The Open Network", "Telegram's TON"],
  AVAX: ["Avalanche's", "Avalanche blockchain", "Avalanche network", "Avalanche Foundation"], XLM: ["Stellar Lumens", "Stellar network", "Stellar Development Foundation", "Stellar blockchain"], XRP: ["XRP", "XRP Ledger", "Ripple"],
  SUI: ["Sui"], PEPE: ["Pepe coin", "PEPE"], LINK: ["Chainlink"], UNI: ["Uniswap"], AAVE: ["Aave"], USDC: ["USDC", "USD Coin"], USDT: ["USDT", "Tether"], BNB: ["BNB", "Binance Coin"],
  OP: ["Optimism network", "OP Mainnet", "Optimism Foundation"], HYPE: ["Hyperliquid"],
}));
/** Tickers that mean something else in a sentence, even in capitals. */
const everyday = new Set("NEAR OP TON SUI GRAM LINK UNI ONE GAS APT SAND TRX ADA SOL ARB HYPE ICP DOT".split(" "));
const context = re`(?i)\b(?:crypto\w*|tokens?|coins?|blockchains?|defi|etfs?|stablecoins?|wallets?|on-?chain|altcoins?|staking|validators?|bitcoin|ethereum|memecoins?|mainnet|perps?)\b`;
/** Pages that are made to be found and have nothing to say. */
const filler = re`(?i)price predictions?|\bconvert \d|how to buy|sponsored|press release|casino|best crypto to buy|presale|\b1000x\b`;

const search = ({ symbol, name }: Subject): string => `"${aliases.get(symbol)?.[0] ?? name}" crypto when:7d`;

export function isAbout({ title, summary }: Pick<NewsItem, "title" | "summary">, subject: Subject): boolean {
  const text = `${title} ${summary ?? ""}`, symbol = subject.symbol.toUpperCase(), isEdge = (sign: string) => !/^[\p{Alphabetic}\p{M}]/u.test(sign) && !isNumber(sign);
  // Whole words, in the capitals they are written in: "near" is not NEAR and "Suing" is not Sui.
  const says = (words: string) => places(text, words).some(([start, end]) => isEdge(before(text, start)) && isEdge(after(text, end)));
  return says(`$${symbol}`) || (aliases.get(symbol) ?? [subject.name]).some(says) || (!everyday.has(symbol) && symbol.length > 2 && says(symbol) && has(text, context));
}

// Reading a feed

interface Row {
  title: string;
  link: string;
  date: string;
  summary: string;
  source: string;
}

export function readFeed(xml: string, paper: string, home: string): NewsItem[] {
  return rowsOf(xml).slice(0, 100).flatMap((row): NewsItem[] => {
    // A page belongs to the paper that names it, or it is not offered to anybody.
    const link = ownPage(row.link.trim(), home), date = dateOf(row.date.trim()), title = prose(row.title, 160);
    if (link === null || date === null || title === null) return [];
    const isGoogle = home === google, cut = isGoogle ? title.lastIndexOf(" - ") : -1, headline = cut < 0 ? title : title.slice(0, cut), summary = isGoogle ? null : prose(row.summary, 220);
    return [{ id: hex.encode(sha256(new TextEncoder().encode(link))).slice(0, 24), title: headline, source: isGoogle ? (prose(row.source, 28) ?? paper) : paper, date, summary: summary === headline ? null : summary }];
  });
}
function ownPage(link: string, home: string): string | null {
  try {
    const url = new URL(link);
    return url.protocol === "https:" && url.username === "" && (url.hostname === home || url.hostname.endsWith(`.${home}`)) ? url.href : null;
  } catch {
    return null;
  }
}

/** RSS and Atom, and nothing more of them than a headline needs. One walk from the front to the back, whatever somebody has put in there. */
function rowsOf(xml: string): Row[] {
  const rows: Row[] = [];
  let row: Row | null = null, text = "", at = 0;
  const add = (more: string) => { if (text.length < 20_000) text += more.slice(0, 20_000); };
  const skip = (end: string, from: number) => { const found = xml.indexOf(end, from); return found < 0 ? xml.length : found + end.length; };
  while (at < xml.length && rows.length < 200) {
    const open = xml.indexOf("<", at);
    if (open < 0) break;
    if (row) add(unescape(xml.slice(at, Math.min(open, at + 40_000))));
    if (xml.startsWith("<![CDATA[", open)) {
      at = skip("]]>", open);
      if (row) add(xml.slice(open + 9, Math.min(at - 3, open + 20_009)));
      continue;
    }
    if (xml.startsWith("<!--", open) || xml.startsWith("<?", open) || xml.startsWith("<!", open)) {
      at = skip(xml.startsWith("<!--", open) ? "-->" : ">", open);
      continue;
    }
    at = skip(">", open);
    const tag = xml.slice(open + 1, Math.min(at - 1, open + 4000)), name = /^\/?([^\s/>]+)/.exec(tag)?.[1] ?? "", isEnd = tag.startsWith("/");
    if (!isEnd) {
      if (name === "item" || name === "entry") row = { title: "", link: "", date: "", summary: "", source: "" };
      const href = name === "link" && row?.link === "" ? /\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag) : null;
      if (row && href) row.link = unescape(href[1] ?? href[2] ?? "");
      text = "";
    }
    if ((!isEnd && !tag.endsWith("/")) || !row) continue;
    if (name === "title") row.title = text;
    else if (name === "link" && text.trim() !== "") row.link = text;
    else if (name === "pubDate" || name === "published" || name === "dc:date") row.date = text;
    else if (name === "updated") row.date ||= text;
    else if (name === "description" || name === "summary") row.summary = text;
    else if (name === "content") row.summary ||= text;
    else if (name === "source") row.source = text;
    else if (name === "item" || name === "entry") {
      rows.push(row);
      row = null;
    }
  }
  return rows;
}
const marks: Readonly<Record<string, string>> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const unescape = (text: string): string =>
  text.replace(/&(?:(lt|gt|amp|quot|apos)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g, (all, name: string | undefined, decimal: string | undefined, code: string | undefined) => {
    if (name !== undefined) return marks[name]!;
    const value = decimal === undefined ? parseInt(code!, 16) : Number(decimal);
    return value > 0 && value < 0x110000 && (value < 0xd800 || value > 0xdfff) ? String.fromCodePoint(value) : all;
  });

/** Plain words without markup, links or hidden characters, cut at a word. */
export function prose(text: string, most: number): string | null {
  const bare = withoutTags(text.slice(0, 20_000)).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;|&#8220;|&#8221;/g, '"').replace(/&#8217;|&#8216;|&#39;/g, "'").replace(/&#8230;/g, "...").replace(/&#?\w{1,8};/g, " ").replace(/https?:\/\/\S+/gi, " ");
  // No em or en dashes in this app, not even somebody else's.
  const words = visible(bare.slice(0, 8000)).replace(/\p{Pd}/gu, "-").replace(/[<>`{}]/g, " ").split(" ").filter(Boolean);
  let line = "";
  for (const word of words) {
    if (count(line) + count(word) + 1 > most) return line === "" ? null : `${line}...`;
    line += line === "" ? word : ` ${word}`;
  }
  return line === "" ? null : line;
}

/** Scripts first, with what is in them, and then every other tag. Both in one walk: a pattern that looks for an end starts over at every `<` that has none. */
function withoutTags(text: string): string {
  const begin = /<(?:script|style)/gi, close = /<\/(?:script|style)>/gi;
  let bare = "", at = 0;
  for (let found = begin.exec(text); found; found = begin.exec(text)) {
    close.lastIndex = begin.lastIndex;
    if (!close.exec(text)) break;
    bare += `${text.slice(at, found.index)} `;
    begin.lastIndex = at = close.lastIndex;
  }
  bare += text.slice(at);
  let out = "", end = -1;
  at = 0;
  for (;;) {
    const open = bare.indexOf("<", at);
    if (open >= 0 && end < open) end = bare.indexOf(">", open);
    if (open < 0 || end < 0) return out + bare.slice(at);
    const isTag = end - open <= 2001;
    out += bare.slice(at, open) + (isTag ? " " : "<");
    at = isTag ? end + 1 : open + 1;
  }
}

const monthNames = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const zones: Readonly<Record<string, number>> = { GMT: 0, UT: 0, UTC: 0, Z: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 };
/** "Sat, 19 Dec 2026 18:04:00 +0000", and the same in ISO. */
function dateOf(text: string): number | null {
  const whole = dateAt(text);
  if (whole !== null) return whole;
  const found = /^(?:[A-Za-z]{3,9},? +)?(\d{1,2}) +([A-Za-z]{3})[a-z]* +(\d{4}) +(\d\d):(\d\d)(?::(\d\d))? *([+-]\d{4}|[A-Z]{1,3})$/.exec(text);
  if (!found) return null;
  const [, date = "", name = "", year = "", hour = "", minute = "", second = "0", zone = ""] = found, month = monthNames.indexOf(name.toLowerCase());
  const shift = /^[+-]/.test(zone) ? (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(3))) * (zone[0] === "-" ? -1 : 1) : zones[zone] === undefined ? null : zones[zone] * 60;
  return month < 0 || shift === null ? null : Date.UTC(Number(year), month, Number(date), Number(hour), Number(minute), Number(second)) - shift * 60_000;
}
