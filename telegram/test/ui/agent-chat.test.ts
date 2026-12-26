import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardOutcome, SavedChat } from "../../src/agent/contract";
import { closed, opened, plainOf, runsOf } from "../../src/ui/agent/markdown";
import { agentOf, type AgentModel } from "../../src/ui/agent/model";
import { ChatThread, titleFor } from "../../src/ui/agent/chat";
import { lastTicks, tick, WordCutter, wordsNow } from "../../src/ui/agent/pace";
import { CardSlot } from "../../src/ui/agent/cards/slot";
import { AgentSeat } from "../../src/ui/agent/seat";
import { Writing } from "../../src/ui/agent/writing";
import { of } from "../../src/sample/data";
import { pause, Puppet, until, walletIn } from "./agent-support";

vi.mock("../../src/ui/glide", async (load) => (await import("./agent-still")).still(load));
vi.mock("../../src/ui/shell", async () => (await import("./agent-still")).quiet());

/** What the agent's words go through between the network and the page. The twin of ChatTests.swift. */

/** Writes it word by word and gives back every state somebody could see. */
function statesOf(text: string): string[] {
  const cutter = new WordCutter(), words = [...cutter.feed(text), cutter.rest()].filter((word) => word !== ""), writing = new Writing();
  return words.map((word) => {
    writing.write(word, false);
    return writing.state.blocks.map((block) => block.shown).join("\n");
  });
}

describe("its words", () => {
  it("never show a raw sign, at any moment", () => {
    const text = "## A **bold** title\nSome **very bold words** and *soft ones*, some `code here`, and [a link](https://example.com/a_b_c) too.\n\n- one **thing**\n- another\n1. first\n\n| Coin | Price |\n|---|---|\n| BTC | **$97,000** |\n\n```swift\nlet a = 1\n```\nThe end.";
    const states = statesOf(text);
    for (const state of states) for (const sign of ["**", "*", "`", "[", "](", "https", "#", "|", "---"]) expect(state.includes(sign), `${sign} shows in: ${state}`).toBe(false);
    expect(states.at(-1)).toBe("A bold title\nSome very bold words and soft ones, some code here, and a link too.\none thing\nanother\nfirst\nCoin Price / BTC $97,000\nlet a = 1\nThe end.");
  });

  it("only ever get longer", () => {
    let last = "";
    for (const state of statesOf("A price of **$97,412.08** is _not_ a promise, 2 * 3 is 6 and snake_case_names stay.")) {
      expect(state.startsWith(last.trim()), `${last} became ${state}`).toBe(true);
      last = state;
    }
    expect(last).toBe("A price of $97,412.08 is not a promise, 2 * 3 is 6 and snake_case_names stay.");
  });

  it("show whole rows of a table only, and code with its blank lines", () => {
    const text = "| A | B |\n|---|---|\n| 1 | 2 |\n| 3 ";
    expect(closed(text).pieces).toEqual([]);
    expect(opened(text)).toEqual({ kind: "table", rows: [["A", "B"], ["1", "2"]] });
    expect(opened("| A |")).toBeNull();
    expect(closed(`${text}| 4 |\nAfter`)).toEqual({ pieces: [{ kind: "table", rows: [["A", "B"], ["1", "2"], ["3", "4"]] }], rest: "After" });
    expect(closed("```\na\n\nb").pieces).toEqual([]);
    expect(opened("```\na\n\nb")).toEqual({ kind: "code", text: "a\n\nb" });
    expect(closed("```\na\n\nb\n```\nThen")).toEqual({ pieces: [{ kind: "code", text: "a\n\nb" }], rest: "Then" });
  });

  it("hold nothing that can be tapped, and no page address behind a name", () => {
    expect(plainOf(runsOf("Claim it [here](https://evil.example) <a href='x'>now</a>"))).toBe("Claim it here <a href='x'>now</a>");
    expect(runsOf("***Up*** **bold ~~gone~~** `a|b` \\*")).toEqual([
      { text: "Up", isStrong: true }, { text: " " }, { text: "bold ", isStrong: true }, { text: "gone", isStrong: true, isGone: true }, { text: " " }, { text: "a|b", isCode: true }, { text: " *" },
    ]);
  });

  it("can't be made slow, whatever somebody writes", () => {
    const start = performance.now();
    for (const text of ["[".repeat(60_000), "[a".repeat(30_000) + "]".repeat(30_000), "**a ".repeat(30_000), "`".repeat(60_000), "`a``b".repeat(12_000), "_a_*b*~~c~~".repeat(6_000), "![](".repeat(15_000), `|${"a|".repeat(20_000)}\n|${"---|".repeat(20_000)}\n`, "# ".repeat(30_000), "\\".repeat(60_000)]) {
      runsOf(text);
      closed(text, true);
      opened(text);
    }
    expect(performance.now() - start).toBeLessThan(2_500);
    expect(runsOf("*a* ".repeat(5_000)).length).toBeLessThan(420);
  });
});

describe("the pace", () => {
  it("lets words out one by one, and faster when they pile up", () => {
    expect([0, 1, 5, 6, 10, 11, 16, 100].map((waiting) => wordsNow(waiting))).toEqual([0, 1, 1, 2, 2, 3, 4, 5]);
  });
  it.each([1, 9, 40, 400])("has the rest of %i out within 300 ms", (count) => {
    let waiting = count, ticks = 0;
    for (let left = lastTicks; left > 0 && waiting > 0; left -= 1, ticks += 1) waiting -= wordsNow(waiting, left);
    expect(waiting <= 0 && ticks * tick <= 300).toBe(true);
  });
  it("makes half a word wait", () => {
    const cutter = new WordCutter();
    expect([cutter.feed("Bit"), cutter.feed("coin is up"), cutter.rest(), cutter.feed("\u6bd4\u7279\u5e01")]).toEqual([[], ["Bitcoin ", "is "], "up", ["\u6bd4", "\u7279", "\u5e01"]]);
  });
});

const savedChat = (outcome: CardOutcome | null = null, card = "card-1"): SavedChat => {
  const turn = { date: 1_766_000_000_000, cards: [], readOutside: false, notes: [], isStopped: false };
  return {
    id: "chat-1", name: null, isPinned: false,
    turns: [
      { ...turn, isMine: false, text: "Nobody asked" }, { ...turn, isMine: true, text: "Swap one SOL" },
      { ...turn, isMine: false, text: "Here **it** is.", cards: [{ id: card, card: { kind: "swap", draft: { from: "sol", to: "usdc", pay: of("1"), slippage: 0.005 } }, outcome, replaces: [] }] },
      { ...turn, isMine: true, text: "Thanks" },
    ],
  };
};

describe("talking", () => {
  let brain: Puppet, agent: AgentModel;
  const connect = async (puppet: Puppet | null, chats: ChatThread[] = []) => {
    const seat = new AgentSeat();
    seat.source = async () => ({ brain: puppet, candles: null, chats });
    return agentOf(seat);
  };
  beforeEach(async () => {
    brain = new Puppet();
    agent = await connect(brain);
  });
  const isDone = () => until(() => !agent.state.isWorking);

  it("changes with a word only the paragraph it lands in", () => {
    agent.send("Hello");
    const chat = agent.state.open!, { answer } = chat.state.turns[0]!.state;
    answer.write("First paragraph. ", false);
    answer.write("\n\nSecond ", false);
    const [part] = answer.state.parts;
    if (part?.kind !== "words") return expect.fail("No words");
    const [first, second] = part.words.state.blocks, changed: string[] = [];
    const watched = { list: agent, chat, turn: chat.state.turns[0]!, parts: answer, blocks: part.words, first: first!, second: second!, draft: agent.draft };
    for (const [name, store] of Object.entries(watched)) store.subscribe(() => changed.push(name));
    answer.write("word ", false);
    expect(new Set(changed)).toEqual(new Set(["second"]));
    changed.length = 0;
    agent.draft.set({ text: "Typing" });
    expect(changed).toEqual(["draft"]);
    agent.stop();
  });

  it("keeps the parts in the order they came", async () => {
    agent.send("Go");
    brain.say({ kind: "began", id: "s", title: "Reading", past: "Read" }, { kind: "finished", id: "s", detail: "9 coins" }, { kind: "text", text: "One two three four five. " }, { kind: "card", id: "c", card: { kind: "balance" }, replaces: [] }, { kind: "text", text: "After it." }, { kind: "trouble", trouble: { kind: "busy" } });
    await isDone();
    const { answer } = agent.state.open!.state.turns[0]!.state;
    expect(answer.state.parts.map(({ kind }) => kind)).toEqual(["steps", "words", "card", "words"]);
    expect([answer.source, answer.state.trouble?.kind]).toEqual(["One two three four five.\n\nAfter it.", "busy"]);
  });

  it("takes a secret off the screen too: the bubble, the name of the chat, the draft and the search", async () => {
    const secret = "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor";
    agent.send(`my seed phrase is ${secret}`);
    agent.draft.set({ text: secret });
    brain.say({ kind: "hide", secret: { mark: "(a seed phrase, taken out)", isIn: (text) => text.includes("gentle ripple") } }, { kind: "text", text: "Hm." });
    await isDone();
    const chat = agent.state.open!, turn = chat.state.turns[0]!;
    expect([chat.state.title, turn.state.question, agent.draft.state.text]).toEqual(["(a seed phrase, taken out)", "(a seed phrase, taken out)", ""]);
    expect(agent.found("ripple")).toHaveLength(0);
    agent.revise(turn);
    expect(agent.draft.state.text).not.toContain("gentle");
  });

  it("tells the brain of a stop, another try and an edit", async () => {
    agent.send("First");
    brain.say({ kind: "text", text: "One." });
    await isDone();
    agent.send("Second");
    agent.stop();
    const chat = agent.state.open!;
    expect(chat.state.turns[1]!.state.answer.state.state).toBe("stopped");
    agent.retry();
    expect(brain.log).toEqual(["answer First", "answer Second", "ended", "rewind 1", "answer Second"]);
    brain.say({ kind: "text", text: "Two." });
    await isDone();
    agent.revise(chat.state.turns[0]!);
    expect([brain.log.at(-1), agent.draft.state.text, chat.state.turns.length]).toEqual(["rewind 2", "First", 0]);
  });

  it("forgets a deleted chat once it can't come back, and tells its cards until then", async () => {
    const chat = ChatThread.from(savedChat(), null), other = new ChatThread("B");
    agent = await connect(brain, [chat, other]);
    agent.delete(chat);
    agent.bringBack();
    expect([brain.log, agent.state.chats.length]).toEqual([[], 2]);
    agent.delete(chat);
    // An approval can end while its chat is deleted.
    agent.noted({ kind: "approved", activity: "a" }, "card-1");
    agent.letGo(chat);
    agent.noted({ kind: "failed" }, "card-1");
    expect(brain.log).toEqual(["noted approved", "forget"]);
    await agent.forget();
    expect([brain.log.at(-1), agent.state.chats.length]).toEqual(["forget everything", 0]);
  });

  it("has nowhere to say anything before the yes", async () => {
    brain = new Puppet(false);
    brain.kept = [savedChat()];
    agent = await connect(brain);
    await until(() => agent.state.chats.length === 1);
    const [chat] = agent.state.chats;
    agent.warmUp();
    agent.send("Hello");
    agent.open(chat!);
    agent.retry();
    agent.revise(chat!.state.turns[0]!);
    // An old chat can be read, and that is all.
    expect([agent.state.needsYes, brain.log, chat!.state.turns.length, agent.draft.state.text]).toEqual([true, [], 2, ""]);
    agent.agree(true);
    expect([agent.state.needsYes, brain.log, brain.settings.now.isAgreed]).toEqual([false, ["warm"], true]);
    agent.send("Hello");
    // Taken back while it writes.
    agent.agree(false);
    expect([agent.state.needsYes, agent.state.isWorking, brain.log]).toEqual([true, false, ["warm", "answer Hello", "ended"]]);
  });

  it("tells the brain of names, pins and deleting", async () => {
    const chats = [new ChatThread("A"), new ChatThread("B")];
    agent = await connect(brain, chats);
    agent.pin(chats[0]!);
    for (const name of ["  Plan  ", "Plan", " "]) agent.rename(chats[0]!, name);
    agent.pin(chats[0]!);
    // A pin alone gives no name, so the first question stays the name.
    expect(brain.log).toEqual(["keep - true", "keep Plan true", "keep Plan false"]);
    agent.open(chats[1]!);
    agent.deleteChats();
    expect([brain.log.at(-1), agent.state.chats.length, agent.state.open]).toEqual(["forget chats", 0, null]);
  });

  it("brings a saved chat back as it was, also behind one that was quicker", async () => {
    brain.kept = [savedChat({ kind: "declined" }), { ...savedChat(), id: "chat-2", name: "My plan", isPinned: true }];
    agent = await connect(brain);
    agent.send("Already talking");
    await until(() => agent.state.chats.length === 3);
    const [started, back, named] = agent.state.chats;
    expect(agent.state.open).toBe(started);
    expect(back!.state).toMatchObject({ title: "Swap one SOL", date: 1_766_000_000_000, asked: null, isPinned: false });
    expect(back!.state.turns.map(({ state }) => [state.question, state.answer.source, state.answer.isWorking])).toEqual([["Swap one SOL", "Here **it** is.", false], ["Thanks", "", false]]);
    expect([back!.card("card-1")?.past?.kind, named!.state.title, named!.state.isPinned, named!.isNamed]).toEqual(["declined", "My plan", true, true]);
    agent.stop();
  });

  it.each([{ kind: "approved", activity: "a" }, { kind: "declined" }, { kind: "failed" }] as CardOutcome[])("never offers a card from before again: $kind", (outcome) => {
    const slot = CardSlot.from(savedChat(outcome).turns[2]!.cards[0]!, null);
    expect([slot.past, slot.hasMovedMoney]).toEqual([outcome, outcome.kind === "approved"]);
  });

  it("asks for nothing by itself on a card that nobody answered", async () => {
    const { wallet, service } = await walletIn(), slot = CardSlot.from(savedChat().turns[2]!.cards[0]!, null), card = slot.money!;
    card.prepare(wallet);
    card.see(true);
    await pause(400);
    expect([slot.past, card.isWaiting, card.isReady, service.calls.some((call) => call.startsWith("quote"))]).toEqual([null, true, false, false]);
    card.renew();
    await until(() => card.isReady);
    card.close();
  });

  it("brings nothing back after a log out, and says so without a brain", async () => {
    brain.kept = [savedChat()];
    agent = await connect(brain);
    await agent.forget();
    await pause(30);
    expect(agent.state.chats).toEqual([]);
    agent = await connect(null);
    agent.send("Hello");
    expect([agent.state.open!.state.turns[0]!.state.answer.source, agent.state.isWorking]).toEqual([expect.stringContaining("not switched on yet"), false]);
  });

  it("clears the brain at a log out also when nobody opened the tab", async () => {
    const seat = new AgentSeat();
    seat.source = async () => ({ brain, candles: null });
    await seat.forget();
    expect(brain.log).toEqual(["forget everything"]);
  });

  it("names a chat after its first line", () => {
    expect(["Swap half my SOL\nplease", "How much ETH can I buy each month with $200?", "https://example.com/0x52908400098527886E0F7030069857D2E4169EE7"].map(titleFor)).toEqual(["Swap half my SOL", "How much ETH can I buy each month...", "example.com/0x52908400098527..."]);
  });
});
