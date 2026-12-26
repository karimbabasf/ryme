import { closest, intlOf, type Locale } from "../../src/ui/i18n/locale";
import type { Table, Values } from "../../src/ui/i18n/t";

/**
 * The bot's words in the language of the person it talks to, by the app's rules (`src/ui/i18n/t.ts`): the key is the English sentence,
 * {names} go into it, and a sentence the language lacks is said in English. Each language is a file here, keyed by the English. No React.
 */
export interface Talk {
  (key: string, values?: Values): string;
  /** For the amounts, which follow the language too. */
  readonly locale: Locale;
}

const files = import.meta.glob<Table>(["./*.json", "!./en.json"], { eager: true, import: "default" });
const fromFiles = (): Partial<Record<string, Table>> => Object.fromEntries(Object.entries(files).map(([path, table]) => [path.slice(2, -".json".length), table]));

let tables = fromFiles();
/** For tests: tables by locale instead of the files. Nothing given puts the files back. */
export const setTables = (next?: Partial<Record<Locale, Table>>): void => void (tables = next ?? fromFiles());

/** For a language tag such as Telegram's "pt-br": the closest language there is, else English. */
export function say(tag: string | undefined): Talk {
  const locale = closest(tag) ?? "en", table = tables[locale] ?? {};
  const plain = (value: string | number): string => (typeof value === "number" ? new Intl.NumberFormat(intlOf(locale), { maximumFractionDigits: 20 }).format(value) : value);
  const talk = (key: string, values?: Values): string => {
    const found = table[key], text = typeof found === "string" ? found : key.replace(/^[a-z]+\|/, "");
    return values ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? plain(values[name]!) : all)) : text;
  };
  return Object.assign(talk, { locale });
}
