import { expect, test } from "vitest";
import { phrase, ScriptedDoor, Stage, text } from "./stage";
import { MemoryNotes } from "./support";

/** Review 4, L1, the brain's side: a seed phrase is known without the chats, so `hide` comes before anything waits for them, and also when Stop comes first. */
class SlowNotes extends MemoryNotes {
  open!: () => void;
  private readonly gate = new Promise<void>((resolve) => (this.open = resolve));
  override async get(key: string): Promise<string | null> {
    if (key === "ryme.agent") await this.gate;
    return super.get(key);
  }
}

test("hide is the first signal, while the chats are still being read, and a Stop right after sends nothing and writes nothing", async () => {
  const notes = new SlowNotes(), stage = new Stage(notes), door = new ScriptedDoor([text("Hi.")]), brain = await stage.brain(door);
  const signals = brain.answer(`is this right? ${phrase}`, "chat")[Symbol.asyncIterator]();
  // Nothing has been read yet, so it can't wait for that.
  const first = await Promise.race([signals.next(), new Promise<never>((_, refuse) => setTimeout(() => refuse(new Error("it waited for the chats")), 1000))]);
  expect(first.done).toBe(false);
  if (first.done || first.value.kind !== "hide") throw new Error(`first: ${JSON.stringify(first.value)}`);
  expect([first.value.secret.mark, first.value.secret.isIn(phrase), first.value.secret.isIn("what is my balance")]).toEqual(["(a seed phrase, taken out)", true, false]);
  await signals.return?.();
  notes.open();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect([door.asks.length, notes.kept.has("ryme.agent")]).toEqual([0, false]);
});

test("other words bring no hide", async () => {
  const notes = new SlowNotes(), stage = new Stage(notes), brain = await stage.brain(new ScriptedDoor([text("Hi.")]));
  const signals = brain.answer("what is my balance", "chat")[Symbol.asyncIterator]();
  notes.open();
  const kinds: string[] = [];
  for (let next = await signals.next(); !next.done; next = await signals.next()) kinds.push(next.value.kind);
  expect(kinds).not.toContain("hide");
});
