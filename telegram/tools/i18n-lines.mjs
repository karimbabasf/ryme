// The English lists as numbered lines, and numbered lines back into a language file, so a translator writes only translations and
// never copies a key. Lines are "<n>\t<text>", or "<n>.<form>\t<text>" for a plural form; text keeps JSON's escapes (\n, \").
//   node tools/i18n-lines.mjs out app|bot              the English, numbered
//   node tools/i18n-lines.mjs in <locale> app|bot FILE  writes src/ui/i18n/locales/<locale>.json or server/i18n/<locale>.json
// Lines starting with # name the file the words are in, for context. Lines may come in any order and in several files: FILE can be given more than once, later lines win.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, bot } from "./i18n.mjs";

const root = new URL("..", import.meta.url).pathname;
const where = { app: ["src/ui/i18n/en.json", "src/ui/i18n/locales"], bot: ["server/i18n/en.json", "server/i18n"] };
const escaped = (text) => JSON.stringify(text).slice(1, -1);
const unescaped = (text) => JSON.parse(`"${text.replace(/\\?"/g, '\\"').replace(/\t/g, "\\t")}"`);

const [command, ...rest] = process.argv.slice(2);
if (command === "out") {
  const english = JSON.parse(readFileSync(join(root, where[rest[0]][0]), "utf8")), from = (rest[0] === "app" ? app() : bot()).where;
  let last = "";
  Object.entries(english).forEach(([key, value], i) => {
    // Where it is said, as a line of its own: a translator reads it and writes nothing for it.
    if (from[key] && from[key] !== last) console.log(`# ${(last = from[key])}`);
    const context = /^([a-z]+)\|/.exec(key)?.[1];
    if (context) console.log(`# the next line is a ${context}`);
    if (typeof value === "string") console.log(`${i + 1}\t${escaped(value)}`);
    else for (const [form, text] of Object.entries(value)) console.log(`${i + 1}.${form}\t${escaped(text)}`);
  });
} else if (command === "in") {
  const [locale, list, ...files] = rest;
  const keys = Object.keys(JSON.parse(readFileSync(join(root, where[list][0]), "utf8")));
  const found = new Map();
  for (const file of files)
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = /^(\d+)(?:\.(zero|one|two|few|many|other))?\t(.*)$/.exec(line.replace(/\r$/, ""));
      if (!match) continue;
      const [, n, form, text] = match, key = keys[Number(n) - 1];
      if (key === undefined) throw new Error(`no line ${n} in English`);
      if (form) found.set(key, { ...(typeof found.get(key) === "object" ? found.get(key) : {}), [form]: unescaped(text) });
      else found.set(key, unescaped(text));
    }
  const out = Object.fromEntries(keys.filter((key) => found.has(key)).map((key) => [key, found.get(key)]));
  writeFileSync(join(root, where[list][1], `${locale}.json`), `${JSON.stringify(out, null, 2)}\n`);
  console.log(`${locale} ${list}: ${Object.keys(out).length} of ${keys.length} lines`);
} else {
  console.log("node tools/i18n-lines.mjs out app|bot, or in <locale> app|bot FILE...");
}
