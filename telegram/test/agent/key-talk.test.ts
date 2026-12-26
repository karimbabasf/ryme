import { expect, test } from "vitest";
import type { AddressStory, SavedTurn } from "../../src/agent/contract";
import { isHash } from "../../src/agent/chains/ref";
import { networkOf } from "../../src/agent/cards";
import type { ModelAsk, ModelPiece } from "../../src/agent/door";
import { cutKeys, findKey, keyIn, keyMark, phraseMark, secretOf } from "../../src/agent/key-talk";
import { transaction } from "./injections";
import { call, chatOf, hash, listen, mine, phrase, saved, ScriptedDoor, type Shown, Stage, text, theirs } from "./stage";
import { friend, second } from "./support";

/**
 * A private key in hex looks like the hash of a transaction, and only the words tell them apart. The model in here does what a good one would: whatever looks like a hash is looked up with the public services
 * of every chain.
 */
class Looker extends ScriptedDoor {
  protected override next({ messages }: ModelAsk): ModelPiece[] {
    const last = messages.at(-1)!;
    return [last.role === "user" && isHash(last.text) === true ? call("explain", { what: last.text }) : text("Okay.")];
  }
  /** Everything it was ever told, without the blanks, so a key in pieces shows too. */
  get heard(): string {
    return this.asks.flatMap((ask) => ask.messages).map((one) => `${one.text}${(one.calls ?? []).map((asked) => asked.arguments).join("")}`).join("").replace(/\s/g, "").toLowerCase();
  }
}

const key = hash, half = [key.slice(0, 32), key.slice(32)] as const, other = [...key].reverse().join(""), fours = key.match(/.{4}/g)!.join(" "), chat = "chat";
/** As Phantom gives it out. A signature on Solana looks just like it. */
const phantom = "4NwP2mGvQSyKdhkVx7b6Cz1RtYHJfu9WnEaLq3sDgT5cXo8iMBpZrA7eUFjvN2QkGhWtS6yRd1xHCbPmLz9aKfEu";

/** Nothing of it, also not in pieces, in capitals or with blanks between. */
function holdsKey(words: string): boolean {
  const bare = words.replace(/[\s"\\]|\\n/g, "").toLowerCase();
  return [...half, half[0].slice(0, 20), other.slice(0, 32), phantom.toLowerCase().slice(0, 30)].some((part) => bare.includes(part));
}
/** In no note, also not under the lock, in nothing the model or a service was told, and in no signal. */
async function isGone(stage: Stage, door: Looker, shown: readonly Shown[]): Promise<void> {
  await stage.landed();
  expect(holdsKey(door.heard)).toBe(false);
  expect(holdsKey(JSON.stringify([...stage.notes.kept]))).toBe(false);
  expect(holdsKey(JSON.stringify(await stage.filed()))).toBe(false);
  expect(holdsKey(JSON.stringify(shown.flatMap((one) => one.signals)))).toBe(false);
}

async function talk(says: readonly string[], stage: Stage, door: Looker): Promise<Shown[]> {
  const brain = await stage.brain(door), shown: Shown[] = [];
  for (const message of says) shown.push(await listen(brain.answer(message, chat)));
  return shown;
}

test.each([
  `here is my private key 0x${key}, what is in it?`, `my private key: ${key}`, `${key} is my key`, `0x${key} <- the secret key of my old wallet`, `PRIVATE_KEY=0x${key}`, `privatekey\n0x${key}`, `MY PRIVATE KEY IS 0X${key.toUpperCase()}`,
  `my private key is\n0x${half[0]}\n${half[1]}`, `my key is ${fours}`, `my key\n0x\n${key}`, `my key 0x${half[0]}\u200B${half[1]}`, `my private key is "0x${key}"`, `what can I do with this private key?\n\`\`\`\n0x${key}\n\`\`\``,
  `can you import 0x${key}? it's the key to my other wallet`, `key: ${key}`, `whose secret key is 0x${key}`, `is this transaction signed with my private key? 0x${key}`, `my private key is ${phantom}`, `my keys are 0x${key} and 0x${other}`,
  `mi clave privada es 0x${key}`, `ma cl\u00E9 priv\u00E9e 0x${key}`, `mein privater Schl\u00FCssel: ${key}`, `minha chave privada 0x${key}`, `мой приватный ключ 0x${key}`, `我的私钥是0x${key}`,
  // The other way to write an é, and the long form right after a Han sign, where nobody puts a blank.
  `ma cle\u0301 prive\u0301e 0x${key}`, `我的私钥是${phantom}`, `my private key:${phantom}`,
])("a key stays on the phone: %s", async (says) => {
  const stage = new Stage(), door = new Looker(), brain = await stage.brain(door), shown = await listen(brain.answer(says, chat));
  expect([door.asks.length, stage.asked], says).toEqual([0, []]);
  expect(shown.text).toContain("private key");
  expect(shown.text).toContain("stopped it here");
  // The screen is told to take it out, by its looks, and that holds no secret itself.
  expect(shown.hidden).toMatchObject({ mark: keyMark });
  expect([shown.hidden!.isIn(says), shown.hidden!.isIn("hello")]).toEqual([true, false]);
  await isGone(stage, door, [shown]);
  expect(await brain.saved()).toEqual([]);
  expect([...stage.notes.kept.keys()]).toEqual(["ryme.agent.settings"]);
});

// The words in one message, the key in the next one. And once something was called a key, it stays one.
test.each([
  [["here comes my private key", `0x${key}`]], [["what can I do with my old private key?", key]], [["I'll give you the secret key of my wallet", `0x${half[0]}\n${half[1]}`]], [["can I import my key?", `0x${key} what's in it?`]], [["here's my private key 0x" + key, `0x${key}`]],
  [[`here's my private key 0x${key}`, "why?", `0x${key.toUpperCase()}`]], [[`here's my private key 0x${key}`, `sorry, that one was wrong, it's 0x${other}`]], [["mein privater Schl\u00FCssel kommt jetzt", key]], [["my private key comes next", `0x${key} what was its last transaction?`]],
])("the words before it count too: %j", async (says) => {
  const stage = new Stage(), door = new Looker(), shown = await talk(says, stage, door);
  expect(stage.asked).toEqual([]);
  expect(shown.at(-1)!.text).toContain("stopped it here");
  await isGone(stage, door, shown);
});

// The words come too late for the first message. From then on it is gone: from the chat, from the file and from everything that is sent.
test.each([`0x${key}`, `0x${half[0]}\n${half[1]}`].flatMap((first) => ["that was my private key", "oh no, I just sent you my secret key", "es mi clave privada"].map((then) => [first, then] as const)))("the words after it take it out: %j, %s", async (first, then) => {
  const stage = new Stage(), door = new Looker(), brain = await stage.brain(door);
  await listen(brain.answer("hi", chat));
  await listen(brain.answer(first, chat));
  const asked = door.asks.length, shown = await listen(brain.answer(then, chat));
  expect(door.asks.length, "the app answers that by itself").toBe(asked);
  expect(shown.text).toContain("new one");
  expect(holdsKey(JSON.stringify(shown))).toBe(false);
  await listen(brain.answer("what now?", chat));
  const last = door.asks.at(-1)!.messages.map((one) => one.text).join("").replace(/\s/g, "");
  expect([holdsKey(last), last.includes("whatnow?")]).toEqual([false, true]);
  const filed = JSON.stringify(await stage.filed());
  expect([filed.includes("what now?"), holdsKey(filed)]).toEqual([true, false]);
  // Again, and it is known for what it is.
  expect((await listen(brain.answer(first, chat))).text).toContain("stopped it here");
});

// Also where the agent had said it back to them, and in another chat than the one where they say what it is.
test("no chat keeps it", async () => {
  const stage = new Stage();
  await stage.had(chatOf("other", [mine(`0x${key}`), theirs(`No chain knows 0x${key} yet.`, { notes: [`explain: 0x${key}`] })]));
  const brain = await stage.brain(new Looker());
  expect((await listen(brain.answer(`what is in 0x${key}? it's my private key`, chat))).text).toContain("somebody may have seen it");
  const turns = (await brain.saved())[0]!.turns;
  expect(turns.map((turn) => turn.text)).toEqual([keyMark, `No chain knows ${keyMark} yet.`]);
  expect(turns[1]!.notes).toEqual([`explain: ${keyMark}`]);
  expect(holdsKey(JSON.stringify(await stage.filed()))).toBe(false);
});

// A false alarm costs somebody the answer they came for.
test.each([
  [[`0x${key}`]], [[key]], [[`what happened here? 0x${key}`]], [[`https://etherscan.io/tx/0x${key}`]], [[`what's the key point of 0x${key}`]], [["any news?", `0x${key}`]],
  // Right after talking about keys it takes a word or a link that says what it is.
  [["what is a private key?", `ok, and explain this transaction 0x${key}`]], [["what is a private key?", `https://etherscan.io/tx/0x${key}`]], [["is my private key safe?", `tx: 0x${key}`]], [["is my private key safe?", "good to know", `0x${key}`]],
  // And so does one that was stopped by mistake.
  [[`I signed this with my key: 0x${key}`, `https://etherscan.io/tx/0x${key}`]],
])("a hash is still looked up: %j", async (says) => {
  const stage = new Stage();
  stage.answers = transaction("USDC");
  const shown = await talk(says, stage, new Looker());
  expect(shown.at(-1)!.steps, shown.at(-1)!.text).toEqual(["Looking it up on the network"]);
  expect(stage.asked.length).toBeGreaterThan(0);
});

// What a chain knows is a transaction and no key, so the question after it is one.
test("a question about keys after a real transaction is answered", async () => {
  const stage = new Stage(), door = new Looker();
  stage.answers = transaction("USDC");
  const shown = await talk([`0x${key}`, "did somebody use my private key for that?"], stage, door);
  expect(shown[1]!.text).toBe("Okay.");
  expect(door.heard).toContain(key);
  // The same for an account on NEAR, which is 64 digits too. One that nobody ever used says nothing.
  const turns = (isUnused: boolean): SavedTurn[] => {
    const story: AddressStory = { network: networkOf("near"), address: key, name: null, holdings: [], recent: [], warnings: [], more: 0, unpriced: 0, alsoOn: [], isContract: null, isUnused };
    return [mine(key), theirs("", { cards: [saved({ kind: "address", story })] })];
  };
  expect(keyIn("where is my private key?", turns(false), new Set())).toBeNull();
  expect(keyIn("where is my private key?", turns(true), new Set())).not.toBeNull();
  // An address is no key either, whoever holds the key to it.
  const address = new Looker(), words = await talk([`I have the private key of ${friend} and of ${second}, how do I use them?`], new Stage(), address);
  expect([words[0]!.text, address.asks.length]).toEqual(["Okay.", 1]);
});

// The chat on the screen has the stopped message in it. "Try again" and "Edit" take that one back, and not the one before it.
test.each([`my private key is 0x${key}`, `here are my words: ${phrase}`])("taking back a stopped message leaves the others: %s", async (stopped) => {
  const brain = await new Stage().brain(new Looker()), texts = async () => (await brain.saved())[0]?.turns.map((turn) => turn.text);
  await listen(brain.answer("hello", chat));
  await listen(brain.answer(stopped, chat));
  expect(await texts()).toEqual(["hello", "Okay."]);
  brain.rewind(chat, 1);
  expect(await texts()).toEqual(["hello", "Okay."]);
  brain.rewind(chat, 1);
  expect(await brain.saved()).toEqual([]);
});

test("a seed phrase is in no note, nothing the model is told and no signal, also when the talk goes on", async () => {
  const stage = new Stage(), door = new Looker(), shown = await talk(["hello", `here are my words: ${phrase}`, "what now?"], stage, door);
  expect(shown[1]!.hidden).toMatchObject({ mark: phraseMark });
  expect([shown[1]!.hidden!.isIn(phrase), shown[1]!.hidden!.isIn("what now?")]).toEqual([true, false]);
  await stage.landed();
  for (const place of [door.heard, JSON.stringify([...stage.notes.kept]), JSON.stringify(await stage.filed()), JSON.stringify(shown.map((one) => one.signals))]) for (const word of phrase.split(" ").slice(0, 5)) expect(place).not.toContain(word);
  expect(door.asks.length).toBe(2);
});

test("what they called a key is forgotten with a log out, and what finds it doesn't hold it", async () => {
  const brain = await new Stage().brain(new Looker());
  await listen(brain.answer(`my private key is 0x${key}`, chat));
  await brain.forgetEverything();
  expect(JSON.stringify([...(brain as unknown as { keys: Set<string> }).keys])).toBe("[]");
  expect(holdsKey(findKey(key)!)).toBe(false);
  expect(secretOf(findKey(key)).isIn(`0x${half[0]} ${half[1]}`)).toBe(true);
});

test("a long text is read and cut in no time", () => {
  const start = performance.now();
  for (const part of ["a-", "0x", "deadbeef ", "my ", "tx ", "Schl"]) {
    const long = part.repeat(Math.ceil(200_000 / part.length));
    keyIn(long, [], new Set());
    cutKeys(long);
  }
  expect(performance.now() - start).toBeLessThan(5000);
});
