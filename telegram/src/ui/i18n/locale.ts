/** The languages the app speaks. English is the source: its words are written in the code, and every other language is a file of its own. */
export const locales = ["en", "ru", "uk", "zh-Hans", "zh-Hant", "es", "pt-BR", "fr", "de", "it", "tr", "id", "vi", "ja", "ko", "hi", "pl"] as const;
export type Locale = (typeof locales)[number];

/** Each language in its own name, the way its speakers look for it in a list. */
export const names: Record<Locale, string> = {
  en: "English",
  ru: "Русский",
  uk: "Українська",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  fr: "Français",
  de: "Deutsch",
  it: "Italiano",
  tr: "Türkçe",
  id: "Bahasa Indonesia",
  vi: "Tiếng Việt",
  ja: "日本語",
  ko: "한국어",
  hi: "हिन्दी",
  pl: "Polski",
};

let tag: Locale = "en";

/** The language the screens are in now. */
export const lang = (): Locale => tag;
export const setLang = (next: Locale): void => void (tag = next);

/** What Intl is asked for. Plain "en" would be the same today, and US English is what the words were written in. */
export const intlOf = (locale: Locale): string => (locale === "en" ? "en-US" : locale === "zh-Hans" ? "zh-CN" : locale === "zh-Hant" ? "zh-TW" : locale);
export const intl = (): string => intlOf(tag);

/**
 * The closest language we have for a tag such as Telegram's "pt-br" or "zh-hant", or a phone's "de-AT". Chinese without a script is told
 * apart by its region. Null for a language we don't have.
 */
export function closest(asked: string | undefined | null): Locale | null {
  if (!asked) return null;
  const parts = asked.toLowerCase().replace(/_/g, "-").split("-");
  const [first = ""] = parts;
  if (first === "zh") return parts.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-Hant" : "zh-Hans";
  if (first === "pt") return "pt-BR";
  // Telegram says "in" for Indonesian on some phones, its tag from before 1989.
  if (first === "in") return "id";
  return locales.find((one) => one === first) ?? null;
}

/** Telegram's language first, then the phone's, then English. */
export const chosen = (telegram: string | undefined, phone: readonly string[]): Locale =>
  closest(telegram) ?? phone.map(closest).find((one) => one !== null) ?? "en";
