import { expect, it } from "vitest";
import { noteNames } from "../../src/agent/store";
import { AgentSeat } from "../../src/ui/agent/seat";
import { MemoryNotes } from "../agent/support";

/** Review 4: a log out takes the agent's notes by their names, also when the agent's code can't be fetched at that moment (offline, or after a deploy). */
it("a log out takes Intel's papers along, also when the agent's code does not come", async () => {
  const notes = new MemoryNotes(), seat = new AgentSeat();
  notes.kept.set(noteNames.intel, JSON.stringify({ ee0000000001: "junk" }));
  notes.kept.set("ryme.agent.near", "{}");
  seat.notes = notes;
  seat.source = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
  await expect(seat.forget()).rejects.toThrow("Failed to fetch");
  expect([...notes.kept.keys()], "NEAR's list stays: it is the floor").toEqual(["ryme.agent.near"]);
});

it("a log out takes the chats and the yes along, also when the agent's code does not come (review 4, Info 6)", async () => {
  const notes = new MemoryNotes(), seat = new AgentSeat();
  for (const name of [noteNames.chats, noteNames.settings]) notes.kept.set(name, "sealed");
  seat.notes = notes;
  seat.source = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
  await seat.forget().catch(() => undefined);
  expect([...notes.kept.keys()]).toEqual([]);
});
