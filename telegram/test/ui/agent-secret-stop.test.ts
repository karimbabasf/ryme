import { expect, it, vi } from "vitest";
import { agentOf } from "../../src/ui/agent/model";
import { AgentSeat } from "../../src/ui/agent/seat";
import { phrase, ScriptedDoor, Stage, text } from "../agent/stage";
import { MemoryNotes } from "../agent/support";

vi.mock("../../src/ui/glide", async (load) => (await import("./agent-still")).still(load));
vi.mock("../../src/ui/shell", async () => (await import("./agent-still")).quiet());

/**
 * Review 4, L1: a seed phrase stayed in the bubble, in the chat's name and in search when Stop came before the chats were read, or when there was no brain at all. The chats note answers only when the
 * gate opens: Telegram's DeviceStorage goes over a bridge, and the first read after the tab opens is slow.
 */
class SlowNotes extends MemoryNotes {
  open!: () => void;
  private readonly gate = new Promise<void>((resolve) => (this.open = resolve));
  override async get(key: string): Promise<string | null> {
    if (key === "ryme.agent") await this.gate;
    return super.get(key);
  }
}
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const start = "shoot island position";

it("a seed phrase sent while the chats are still being read, then Stop: it leaves the bubble, the chat's name and search, and goes nowhere", async () => {
  const notes = new SlowNotes(), stage = new Stage(notes), door = new ScriptedDoor([text("Hi.")]);
  const brain = await stage.brain(door), seat = new AgentSeat();
  seat.source = async () => ({ brain, candles: null });
  const agent = await agentOf(seat);
  agent.send(`oops is this right? ${phrase}`);
  await wait(50);
  agent.stop();
  notes.open();
  await wait(300);
  const chat = agent.state.open!;
  expect(chat.state.turns[0]!.state.question).not.toContain(start);
  expect(chat.state.title).not.toContain(start);
  expect(agent.found("island")).toEqual([]);
  expect([door.asks.length, notes.kept.has("ryme.agent")]).toEqual([0, false]);
});

it("without Stop the same message leaves the screen too", async () => {
  const notes = new SlowNotes(), stage = new Stage(notes), door = new ScriptedDoor([text("Hi.")]);
  const brain = await stage.brain(door), seat = new AgentSeat();
  seat.source = async () => ({ brain, candles: null });
  const agent = await agentOf(seat);
  agent.send(`oops is this right? ${phrase}`);
  notes.open();
  await vi.waitFor(() => expect(agent.state.isWorking).toBe(false), { timeout: 5000 });
  expect([agent.state.open!.state.turns[0]!.state.question, door.asks.length]).toEqual(["(a seed phrase, taken out)", 0]);
});

it("with no brain (its code did not load, or there is no server), a seed phrase is never drawn", async () => {
  const seat = new AgentSeat();
  seat.source = async () => ({ brain: null, candles: null });
  const agent = await agentOf(seat);
  agent.send(phrase);
  const chat = agent.state.open!;
  expect([chat.state.turns[0]!.state.question, chat.state.title]).toEqual(["(a seed phrase, taken out)", "(a seed phrase, taken out)"]);
  agent.start();
  agent.send("what can you do?");
  expect(agent.state.open!.state.turns[0]!.state.question, "other words stay as they are").toBe("what can you do?");
});
