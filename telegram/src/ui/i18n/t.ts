import { intl } from "./locale";

/**
 * Every word on the screens goes through here. The key is the English sentence itself, with {names} for what goes into it: English
 * costs the first load nothing that way, and the code reads as what it says. Another language is a file of its own in locales/, fetched
 * once, and a sentence it lacks shows in English. `npm run i18n` writes en.json, the list that translators work from, out of the code.
 *
 * A word that means two things in English carries what it is for before a bar, never shown: "tab|Send", "button|Send".
 * No React and no files here: the bot's server formats amounts with this too.
 */
export type Forms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Table = Record<string, string | Forms>;
export type Values = Record<string, string | number>;

let table: Table = {};
export const setTable = (next: Table): void => void (table = next);
/** The sentence in the language of now, its {names} still in it. */
export const template = (key: string): string => {
  const found = table[key];
  return typeof found === "string" ? found : shown(key);
};

const shown = (key: string): string => key.replace(/^[a-z]+\|/, "");
const plain = (value: string | number): string => (typeof value === "number" ? new Intl.NumberFormat(intl(), { maximumFractionDigits: 20 }).format(value) : value);
const fill = (text: string, values?: Values): string =>
  values ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? plain(values[name]!) : all)) : text;

/** A sentence. */
export const t = (key: string, values?: Values): string => fill(template(key), values);

/** A sentence that changes with a number, written with English's two forms. {count} is the number, written the local way. */
export function tp(count: number, forms: Forms, values?: Values): string {
  const found = table[forms.other];
  const [local, rules] = typeof found === "object" ? [found, new Intl.PluralRules(intl())] : [forms, new Intl.PluralRules("en-US")];
  return fill(shown(local[rules.select(count)] ?? local.other), { count, ...values });
}
