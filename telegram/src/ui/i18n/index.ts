import { createElement, Fragment, type ReactNode } from "react";
import { Store } from "../store";
import { chosen, closest, lang, type Locale, setLang } from "./locale";
import { setTable, type Table, template } from "./t";

export { t, tp, type Forms, type Values } from "./t";
export { intl, lang, locales, names, type Locale } from "./locale";

/** A sentence with parts that are more than words: a bold amount, a button inside it. */
export function tn(key: string, values: Record<string, ReactNode>): ReactNode {
  const parts = template(key).split(/\{(\w+)\}/);
  return createElement(Fragment, null, ...parts.map((part, i) => (i % 2 === 0 ? part : part in values ? values[part] : `{${part}}`)));
}

const files = import.meta.glob<Table>("./locales/*.json", { import: "default" });

/** Changes when the language does, so the screens can be drawn again. */
export const language = new Store<{ locale: Locale }>({ locale: lang() });

const key = "ryme-language";
const saved = (): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

async function use(locale: Locale): Promise<void> {
  const loaded = locale === "en" ? {} : await files[`./locales/${locale}.json`]?.();
  setTable(loaded ?? {});
  setLang(locale);
  if (typeof document !== "undefined") document.documentElement.lang = locale;
  language.set({ locale });
}

/** Before the first page: the language picked in Settings, else Telegram's, else the phone's. A file that does not come leaves English. */
export async function startLanguage(telegram: string | undefined): Promise<void> {
  const locale = closest(saved()) ?? chosen(telegram, typeof navigator === "undefined" ? [] : (navigator.languages ?? []));
  try {
    await use(locale);
  } catch {
    await use("en");
  }
}

/** From the picker in Settings. Kept on this phone. */
export async function chooseLanguage(locale: Locale): Promise<void> {
  await use(locale);
  try {
    localStorage.setItem(key, locale);
  } catch {
    // Private mode: it holds until Ryme is closed.
  }
}
