// Every language file against the English lists: the same keys, every placeholder and tag kept, every plural form the language
// has, no English left where a word should be, no long dashes. Run: node tools/i18n-check.mjs [locale ...] [--en app.json bot.json]
// Long translations of short labels are listed as warnings: those get looked at on a screen.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
export const locales = ["ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"];
const intlOf = (locale) => (locale === "zh-Hans" ? "zh-CN" : locale === "zh-Hant" ? "zh-TW" : locale);
const latin = new Set(["es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "pl"]);

/** Words that stay as they are in every language. */
const kept = /\b(Ryme|Telegram|Face ID|Touch ID|iPhone|Android|Mac|macOS|iOS|Premium|Ethereum|Arbitrum|Solana|Bitcoin|Base|Polygon|Optimism|NEAR|TON|GRAM|MetaMask|Trust Wallet|Ledger|ID|OK|AI|QR|USD|URL|PIN|Wi-Fi|App Store|Google Play|Hyperliquid|Kraken|1Click|Intents?)\b/g;

/** UTF-8 that was read as another encoding ("\u00C3\u00A7" for a c with a cedilla), what no reader could make out, and control characters. */
const broken = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\uFFFD]|[\u00C2\u00C3\u00D0\u00D1][\u0080-\u00BF]|\u00E2[\u0080\u20AC]/;

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((found) => found[1]).sort();
const tags = (text) => [...text.matchAll(/<\/?[a-z-]+[^>]*>/g)].map((found) => found[0]).sort();
const same = (a, b) => a.length === b.length && a.every((one, i) => one === b[i]);
const forms = (value) => (typeof value === "string" ? [["", value]] : Object.entries(value));

/** A plural form that stands for more than one number must say which. */
function manyNumbers(locale, category) {
  const rules = new Intl.PluralRules(intlOf(locale));
  let count = 0;
  for (let n = 0; n <= 200; n++) if (rules.select(n) === category) count++;
  return count > 1;
}

function leftover(locale, english, text) {
  const bare = text.replace(/\{\w+\}/g, "").replace(/<[^>]+>/g, "").replace(kept, "");
  if (latin.has(locale)) return english.split(/\s+/).length >= 3 && text === english;
  return /[a-z]{3,}/i.test(bare.replace(/\b[A-Z0-9]{2,}\b/g, ""));
}

/** Errors and warnings for one language against one English list. */
export function checkOne(locale, english, translated) {
  const errors = [], warnings = [], say = (list, key, what) => list.push(`${locale} ${JSON.stringify(key).slice(0, 70)}: ${what}`);
  const categories = new Intl.PluralRules(intlOf(locale)).resolvedOptions().pluralCategories;
  for (const key of Object.keys(english)) if (!(key in translated)) say(errors, key, "missing");
  for (const key of Object.keys(translated)) if (!(key in english)) say(errors, key, "not in English");
  for (const [key, source] of Object.entries(english)) {
    const value = translated[key];
    if (value === undefined) continue;
    if (typeof source === "string" ? typeof value !== "string" : typeof value !== "object" || value === null) {
      say(errors, key, typeof source === "string" ? "a sentence, not plural forms" : "plural forms, not a sentence");
      continue;
    }
    const wanted = placeholders(forms(source).map(([, text]) => text).join(" ")).filter((one, i, all) => all.indexOf(one) === i);
    if (typeof source === "object") {
      for (const category of categories) if (typeof value[category] !== "string") say(errors, key, `no "${category}" form`);
      for (const category of Object.keys(value)) if (!categories.includes(category)) say(errors, key, `"${category}" is not a form of this language`);
    }
    for (const [category, text] of forms(value)) {
      const has = placeholders(text).filter((one, i, all) => all.indexOf(one) === i);
      const needs = category && !manyNumbers(locale, category) ? wanted.filter((one) => one !== "count") : wanted;
      if (!needs.every((one) => has.includes(one)) || !has.every((one) => wanted.includes(one))) say(errors, key, `placeholders ${has.join(",") || "none"} instead of ${wanted.join(",")}`);
      const englishText = typeof source === "string" ? source : source[category] ?? source.other;
      if (!same(tags(text), tags(englishText))) say(errors, key, "tags differ");
      if (/[\u2013\u2014]/.test(text)) say(errors, key, "a long dash");
      if (broken.test(text)) say(errors, key, `broken letters: ${text.slice(0, 60)}`);
      if (!text.trim()) say(errors, key, "empty");
      if (leftover(locale, englishText, text)) say(errors, key, `English left: ${text.slice(0, 60)}`);
      if (englishText.length <= 24 && text.length > Math.max(englishText.length * 2, englishText.length + 12)) say(warnings, key, `long for a label: ${text}`);
    }
  }
  return { errors, warnings };
}

const read = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null);

/** Both lists, every language asked for. */
export function check(asked = locales, englishApp = read(join(root, "src/ui/i18n/en.json")), englishBot = read(join(root, "server/i18n/en.json"))) {
  const errors = [], warnings = [];
  for (const locale of asked)
    for (const [english, folder] of [[englishApp, "src/ui/i18n/locales"], [englishBot, "server/i18n"]]) {
      const translated = read(join(root, folder, `${locale}.json`));
      if (!translated) {
        errors.push(`${locale}: no ${folder}/${locale}.json`);
        continue;
      }
      const found = checkOne(locale, english, translated);
      errors.push(...found.errors.map((one) => `${folder.startsWith("server") ? "bot " : ""}${one}`));
      warnings.push(...found.warnings.map((one) => `${folder.startsWith("server") ? "bot " : ""}${one}`));
    }
  return { errors, warnings };
}

if (process.argv[1]?.endsWith("i18n-check.mjs")) {
  const args = process.argv.slice(2), at = args.indexOf("--en");
  const [app, bot] = at >= 0 ? [read(args[at + 1]), read(args[at + 2])] : [undefined, undefined];
  const asked = (at >= 0 ? args.slice(0, at) : args).filter((one) => locales.includes(one));
  const { errors, warnings } = check(asked.length ? asked : locales, app ?? undefined, bot ?? undefined);
  for (const one of warnings) console.log(`warn  ${one}`);
  for (const one of errors) console.log(`ERROR ${one}`);
  console.log(`${errors.length} errors, ${warnings.length} warnings`);
  process.exitCode = errors.length ? 1 : 0;
}
