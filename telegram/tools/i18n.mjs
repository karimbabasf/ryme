// The English words of the app and of the bot, read out of the code into the lists translators work from:
// src/ui/i18n/en.json and server/i18n/en.json. Run: npm run i18n. A test fails while a list is behind the code.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const string = String.raw`"(?:[^"\\\n]|\\.)*"`;
const plural = String.raw`[^,()]*(?:\([^()]*\))?[^,()]*,\s*\{\s*one:\s*(${string}),\s*other:\s*(${string}),?\s*\}`;
const calls = new RegExp(String.raw`\b(t|tn)\(\s*(${string})|\btp\(${plural}`, "g");
/** A call that the list could not read: a key that is not one plain string, or plural forms written another way. Whatever is not read here is one of the two, so nothing stays English in silence. */
const unreadable = new RegExp(String.raw`\b(?:t|tn)\((?!\s*")|\btp\((?!${plural})`, "g");

const filesIn = (folder) =>
  readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile() && /\.tsx?$/.test(one.name) && !one.name.endsWith(".test.ts"))
    .map((one) => relative(root, join(one.parentPath, one.name)));

/** Only files that take the words from i18n. */
const speaking = (file, from) => new RegExp(String.raw`from "[./]*(?:${from})(?:/t)?"`).test(readFileSync(join(root, file), "utf8"));

const shown = (key) => key.replace(/^[a-z]+\|/, "");

/** Every key in the order the code says it, with its English. Also the calls that could not be read. */
export function read(files) {
  const words = {}, problems = [], where = {};
  for (const file of files) {
    const code = readFileSync(join(root, file), "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const found of code.matchAll(calls)) {
      if (found[2]) {
        const key = JSON.parse(found[2]);
        words[key] = shown(key);
        where[key] ??= file;
      } else {
        const one = JSON.parse(found[3]), other = JSON.parse(found[4]);
        words[other] = { one: shown(one), other: shown(other) };
        where[other] ??= file;
      }
    }
    for (const found of code.matchAll(unreadable)) problems.push(`${file}: ${code.slice(found.index, found.index + 60).split("\n")[0]}`);
  }
  return { words, problems, where };
}

export const app = () => read([...filesIn("src")].filter((file) => !file.startsWith("src/ui/i18n/") && speaking(file, "i18n|ui/i18n")));
export const bot = () => read(filesIn("server").filter((file) => speaking(file, "i18n/say")));

if (process.argv[1]?.endsWith("i18n.mjs")) {
  for (const [name, list, where] of [["app", app(), "src/ui/i18n/en.json"], ["bot", bot(), "server/i18n/en.json"]]) {
    for (const problem of list.problems) console.log(`UNREADABLE ${problem}`);
    writeFileSync(join(root, where), `${JSON.stringify(list.words, null, 2)}\n`);
    console.log(`${name}: ${Object.keys(list.words).length} keys in ${where}`);
  }
}
