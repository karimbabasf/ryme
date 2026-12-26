import type { AgentBrain, AgentCard, AgentLimits, AgentSignal, AgentTrouble, CardId, CardOutcome, ChartAsk, ChartDrawing, SavedChat, SavedTurn } from "../agent/contract";
import { exactText } from "../amount";
import { Answer } from "../ui/agent/answer";
import { ChatThread, Turn } from "../ui/agent/chat";
import { Store } from "../ui/store";
import { drawingsFor } from "./agentCandles";
import { address, failed, hostile, news, pending, swapped } from "./agentStories";
import { addressOn, coins, of, words } from "./data";

type Beat = { wait: number } | { step: readonly [title: string, past: string, detail: string] } | { say: string } | { card: AgentCard } | { draw: readonly ChartDrawing[] } | { trouble: AgentTrouble } | { hide: true };

const coinOf = (id: string) => coins.find((coin) => coin.id === id)!;
const solana = coinOf("sol").networks[0]!, base = coinOf("usdc").networks[0]!, home = addressOn("base");
const swap = (from: string, to: string | null, pay: string | null): AgentCard => ({ kind: "swap", draft: { from, to, pay: pay === null ? null : of(pay), slippage: 0.005 } });
const toSolana = (amount: string): AgentCard => ({ kind: "send", draft: { coin: "sol", network: solana, address: addressOn("sol"), amount: of(amount), known: [] } });

interface Options {
  readonly isFast: boolean;
  /** Off, as in a wallet that was just made: nobody has said yes to it yet. */
  readonly isAgreed: boolean;
  /** Brings back a chat from before the app was closed, with a card of every outcome. */
  readonly hasSaved: boolean;
}

/**
 * Canned answers that fit the sample wallet, so the chat can be built and tested without an agent behind it. The first known word picks the answer: make it
 * (which changes the card before), also (which doesn't), swap, "swap long" (long amounts), send, "send without coin, amount, address and network" for a card with those parts open, swap
 * without, receive, balance, changed, price, chart, draw, story, pending, failed, address, news, nonews, long, markdown, code, stock, hostile, secret, offline,
 * busy, limit, private, again, silent.
 */
export class SampleBrain implements AgentBrain {
  /** What it was told, for the tests. */
  readonly log: string[] = [];
  readonly settings;
  private readonly options: Options;
  private kept = ["You buy ETH every Friday.", "You keep about $500 in dollars for rent."];
  private lastChart: CardId | null = null;
  private lastMove: CardId | null = null;

  constructor(options: Options) {
    this.options = options;
    const limits = new Store<AgentLimits>({ isAgreed: options.isAgreed, maySwap: true, maySend: true, mostPerMove: 10, onlyKnownPeople: false });
    this.settings = {
      get now() {
        return limits.state;
      },
      change: (change: Partial<AgentLimits>) => limits.set(change),
      subscribe: limits.subscribe,
    };
  }

  warmUp(): void {
    this.log.push("warm");
  }
  noted(outcome: CardOutcome): void {
    this.log.push(`noted ${outcome.kind}`);
  }
  changed(card: AgentCard): void {
    this.log.push(`changed ${card.kind}`);
  }
  rewind(_: string, turns: number): void {
    this.log.push(`rewind ${turns}`);
  }
  forget(): void {
    this.log.push("forget");
  }
  keep(_: string, name: string | null, isPinned: boolean): void {
    this.log.push(`keep ${name ?? "-"} ${isPinned}`);
  }
  facts(): readonly string[] {
    return this.kept;
  }
  forgetFact(fact: string): void {
    this.kept = this.kept.filter((one) => one !== fact);
  }
  forgetChats(): void {
    this.log.push("forget chats");
  }
  async forgetEverything(): Promise<void> {
    this.log.push("forget everything");
    this.kept = [];
    this.settings.change({ isAgreed: false, maySwap: true, maySend: true, mostPerMove: 10, onlyKnownPeople: false });
  }
  async saved(): Promise<readonly SavedChat[]> {
    if (!this.options.hasSaved) return [];
    const date = Date.now() - 5 * 3_600_000;
    const turns = (question: string, answer: string, card: AgentCard, outcome: CardOutcome | null): SavedTurn[] => {
      const turn = { date, readOutside: false, notes: [], isStopped: false };
      return [{ ...turn, isMine: true, text: question, cards: [] }, { ...turn, isMine: false, text: answer, cards: [{ id: crypto.randomUUID(), card, outcome, replaces: [] }] }];
    };
    return [{
      id: crypto.randomUUID(), name: null, isPinned: false,
      turns: [
        ...turns("Buy ETH for $900", "Here it is.", swap("usdc", "eth", "903.22"), { kind: "approved", activity: "a2" }),
        ...turns("And some Bitcoin", "Half of that?", swap("usdc", "btc", "450"), { kind: "declined" }),
        ...turns("Send 1.5 SOL to my other wallet", "To the address you used before.", toSolana("1.5"), { kind: "failed" }),
        ...turns("Swap half my SOL to USDC", "Here's half of it.", swap("sol", "usdc", "1.709"), null),
      ],
    }];
  }

  answer(text: string): AsyncIterable<AgentSignal> {
    this.log.push(`answer ${text}`);
    const asked = text.toLowerCase(), pace = this.options.isFast ? 100 : 1000, queue: AgentSignal[] = [];
    let heard: (() => void) | null = null, isOver = false, timer: ReturnType<typeof setTimeout> | undefined, goOn = () => {};
    const wake = () => (heard?.(), (heard = null));
    const tell = (signal: AgentSignal) => (queue.push(signal), wake());
    const wait = (seconds: number) => new Promise<void>((resolve) => ((goOn = resolve), (timer = setTimeout(resolve, seconds * pace))));
    const run = async () => {
      await wait(0.6);
      for (const beat of this.beats(asked)) {
        if (isOver) return;
        if ("wait" in beat) await wait(beat.wait);
        else if ("step" in beat) {
          const [title, past, detail] = beat.step, id = crypto.randomUUID();
          tell({ kind: "began", id, title, past });
          await wait(1);
          tell({ kind: "finished", id, detail });
          await wait(0.15);
        } else if ("say" in beat) {
          // In uneven lumps, the way a network brings them.
          for (let at = 0, size = 3; at < beat.say.length && !isOver; at += size, size = ((size * 7) % 23) + 3) {
            tell({ kind: "text", text: beat.say.slice(at, at + size) });
            await wait(0.06);
          }
        } else if ("card" in beat) {
          const id = crypto.randomUUID(), { card } = beat, isMoney = card.kind === "swap" || card.kind === "send", replaces = asked.includes("make it") && this.lastMove ? [this.lastMove] : [];
          if (card.kind === "chart") this.lastChart = id;
          if (isMoney) this.lastMove = id;
          tell({ kind: "card", id, card, replaces });
          await wait(0.2);
        } else if ("draw" in beat) {
          if (this.lastChart) tell({ kind: "draw", on: this.lastChart, drawings: beat.draw });
        } else if ("hide" in beat) tell({ kind: "hide", secret: { mark: "(a seed phrase, taken out)", isIn: (text) => words.filter((word) => text.includes(word)).length > 5 } });
        else tell({ kind: "trouble", trouble: beat.trouble });
      }
      isOver = true;
      wake();
    };
    void run();
    const end = async (): Promise<IteratorResult<AgentSignal>> => {
      isOver = true;
      queue.length = 0;
      clearTimeout(timer);
      goOn();
      wake();
      return { done: true, value: undefined };
    };
    const next = async (): Promise<IteratorResult<AgentSignal>> => {
      while (queue.length === 0 && !isOver) await new Promise<void>((resolve) => (heard = resolve));
      const value = queue.shift();
      return value ? { done: false, value } : { done: true, value: undefined };
    };
    return { [Symbol.asyncIterator]: () => ({ next, return: end }) };
  }

  /** 25 USDC on Base to somebody, apart from what the words name. */
  private open(text: string): AgentCard {
    const has = (part: string) => !text.includes("anything") && !text.includes(part);
    return { kind: "send", draft: { coin: has("coin") ? "usdc" : null, network: has("network") ? base : null, address: has("address") ? home : null, amount: has("amount") ? of("25") : null, known: has("address") || text.includes("anything") ? [] : [home] } };
  }

  private beats(text: string): Beat[] {
    const has = (...words: string[]) => words.some((word) => text.includes(word));
    const balance: Beat = { step: ["Reading your balance", "Read your balance", "7 coins"] };
    if (has("silent")) return [{ wait: 60 }];
    if (has(words[0]!)) return [{ hide: true }, { say: "That was a seed phrase. I took it out, and it went nowhere. Never type it anywhere but on paper." }];
    if (has("hostile")) {
      const { story, news } = hostile();
      return [{ say: `${"[".repeat(3000)}${"**a ".repeat(3000)}\n\n<script>document.title='broken'</script> ${"W".repeat(3000)}\n\n|${"a|".repeat(60)}\n|${"---|".repeat(60)}\n|${"b|".repeat(60)}\n\n` }, { card: { kind: "address", story } }, { card: { kind: "news", items: news } }];
    }
    if (has("offline")) return [{ trouble: { kind: "offline" } }];
    if (has("busy")) return [{ say: "Let me look at " }, { trouble: { kind: "busy" } }];
    if (has("limit")) return [{ trouble: { kind: "dailyLimit", until: Date.now() + 7 * 3_600_000 } }];
    if (has("private")) return [{ trouble: { kind: "notPrivate" } }];
    if (has("again")) return [{ trouble: { kind: "openAgain" } }];
    if (has("make it", "also")) return [{ say: "Two it is." }, { card: swap("sol", has("also") ? "btc" : "usdc", "2") }];
    // Every unit of ETH into a coin worth millionths of a dollar, and the most digits a field takes.
    if (has("swap long")) return [{ card: swap("eth", "pepe", exactText(coinOf("eth").balance)) }, { card: swap("pepe", "btc", "1249999.12345678") }];
    if (has("swap without")) return [{ say: "Your card is up. Fill in what's open." }, { card: swap("usdc", has("coin") ? null : "eth", has("amount") ? null : "100") }];
    if (has("swap all", "too much")) return [{ say: "Here's all of it and then some." }, { card: swap("sol", "usdc", "20") }];
    if (has("tiny")) return [{ card: swap("sol", "usdc", "0.001") }];
    if (has("swap")) return [{ step: ["Reading your balance", "Read your balance", "You have 3.418 SOL"] }, { say: "Here's half of your SOL. The price holds for half a minute and renews itself." }, { card: swap("sol", "usdc", "1.709") }];
    if (has("misfit")) return [{ card: { kind: "send", draft: { coin: "btc", network: null, address: addressOn("sol"), amount: of("0.01"), known: [] } } }];
    if (has("lookalike")) return [{ card: { kind: "send", draft: { coin: "usdc", network: base, address: `0x5290${"a".repeat(32)}9EE7`, amount: of("25"), known: [] } } }];
    if (has("gram")) return [{ card: { kind: "send", draft: { coin: "gram", network: coinOf("gram").networks[0]!, address: "UQDrjaLahLkMB-hMCmkzOyBuHJ139ZUYmPHu6RRBKnbdLIYI", amount: of("20"), known: [] } } }];
    if (has("without")) return [{ say: "Your card is up. Fill in what's open." }, { card: this.open(text) }];
    if (has("send")) return [{ say: "Here it is. Check the address before you approve." }, { card: toSolana("1.5") }];
    if (has("receive near")) return [{ card: { kind: "receive", coin: "near", network: null } }];
    if (has("receive btc")) return [{ say: "This address works once, for a day." }, { card: { kind: "receive", coin: "btc", network: null } }];
    if (has("receive xlm")) return [{ card: { kind: "receive", coin: "xlm", network: null } }];
    if (has("receive usdt")) return [{ card: { kind: "receive", coin: "usdt", network: null } }];
    if (has("receive")) return [{ say: "Pick the network your friend sends from." }, { card: { kind: "receive", coin: "usdc", network: null } }];
    if (has("markdown")) return [{ say: markdown }];
    if (has("own", "have", "balance")) return [balance, { say: "Most of it is in Bitcoin and Ethereum." }, { card: { kind: "balance" } }];
    if (has("changed", "today")) {
      return [balance, { step: ["Looking at prices", "Looked at prices", "Against this time yesterday"] }, { say: "You're up **$122.00** since yesterday.\n\n- **SOL** did the most, up 4.36%\n- **BTC** is up 2.14%\n- **DOGE** fell 1.10%\n\nNothing here needs you today." }];
    }
    if (has("price")) return [{ say: "Bitcoin is up a little today." }, { card: { kind: "price", coin: "btc" } }];
    if (has("draw", "chart")) {
      const ask: ChartAsk = { coin: "btc", symbol: "BTC", name: "Bitcoin", span: "1H", drawings: [] }, start: Beat = { step: ["Looking at the chart", "Looked at the chart", "300 hours of Bitcoin"] };
      if (!has("draw")) return [start, { say: "Bitcoin by the hour. Drag it, pinch it, or hold a candle." }, { card: { kind: "chart", ask } }];
      return [start, { card: { kind: "chart", ask } }, { wait: 1.2 }, { draw: drawingsFor(ask) }, { say: "Buyers stepped in twice at the same price. I'd wait for a close over the line at the top. **Why** has a reason for every mark." }];
    }
    const onEthereum = (found: string): Beat => ({ step: ["Looking on Ethereum", "Looked on Ethereum", found] });
    if (has("pending")) return [onEthereum("Not in a block yet"), { card: { kind: "story", story: pending() } }];
    if (has("failed")) return [onEthereum("Found it"), { card: { kind: "story", story: failed() } }];
    if (has("story", "transaction")) return [onEthereum("Found it"), { say: "A plain swap, and it went through." }, { card: { kind: "story", story: swapped() } }];
    if (has("address")) return [{ step: ["Looking at the address", "Looked at the address", "4 coins"] }, { card: { kind: "address", story: address() } }];
    if (has("nonews")) return [{ card: { kind: "news", items: [] } }];
    if (has("news")) return [{ step: ["Reading the news", "Read the news", "6 sources"] }, { say: "Three things people talk about today." }, { card: { kind: "news", items: news() } }];
    if (has("code", "table")) return [{ say: code }];
    if (has("stock")) return [{ say: "**Short answer:** no, and " }, { wait: 3 }, { say: "here is why." }];
    if (has("long", "explain")) return [{ say: long }];
    return [{ say: "This is a preview, so I only know a few answers. Try *What do I own right now?* or *Swap half my SOL to USDC*." }];
  }
}

export const markdown = `Buying a bit each week is called **dollar cost averaging**. You buy for the same amount every time, *whatever* the price is.

## How it works
1. Pick an amount you won't miss, such as **$25**
2. Pick a day
3. Do it every week, also when the price falls

A \`limit\` on how much you put in helps. [Read more](https://example.com) when you like.

| Week | Price | You get |
|---|---|---|
| 1 | $97,000 | 0.000257 BTC |
| 2 | $91,000 | 0.000274 BTC |
| 3 | $99,500 | 0.000251 BTC |

That evens out the price you pay.`;

const code = `Here is what the transaction carries:

\`\`\`json
{"method": "swapExactTokensForTokens", "amountIn": "1200000000", "amountOutMin": "309000000000000000", "deadline": 1766102400}
\`\`\`

Nothing in it can take more than you approved.`;

const part = (number: number) => `## Part ${number}
Prices move for **many reasons** at once, and nobody can tell you which one it was. What you can do is decide beforehand how much you are ready to lose, and stick to that number when it is loud out there.

- Split a buy into **four parts** and spread them over a month
- Take some out when you have **doubled** it
- Keep what you need this year in dollars

None of this is a promise. It only keeps one bad day from deciding everything.`;
const long = [1, 2, 3, 4, 5, 6].map(part).join("\n\n");

const chat = (title: string, hoursAgo: number, ask: string, answer: string, isPinned = false): ChatThread =>
  new ChatThread(title, { date: Date.now() - hoursAgo * 3_600_000, isPinned, turns: [new Turn(ask, new Answer(answer))] });

export const sampleChats = (): ChatThread[] => [
  chat("Monthly ETH plan", 70, "How much ETH can I buy each month with $200?", "At today's price, $200 gets you about **0.0553 ETH**, before a fee of around $0.50.", true),
  chat("Why did ETH drop?", 0.4, "Why is my ETH down?", "ETH is down 0.8% since yesterday. Most big coins went up in that time."),
  chat("Moving USDC to Base", 26, "Can I get my USDC out on Base?", "Yes. Tap **Send**, pick USDC, and paste a Base address. It usually takes under a minute."),
  chat("What is Zcash?", 98, "What is Zcash?", "Zcash is a coin like Bitcoin that can hide who paid whom."),
  chat("Safest way to keep my seed phrase", 190, "Where should I keep my seed phrase?", "On paper, somewhere only you can get to. Never in a photo or a note on your phone."),
];

/** As many turns as somebody who uses it every day for a month, for the scrolling. */
export const month = (count: number): ChatThread =>
  new ChatThread("A long one", { date: Date.now() - 60_000, turns: Array.from({ length: Math.floor(count / 2) }, (_, i) => new Turn(`Question ${i + 1}: what should I look at before I buy more?`, new Answer(i % 3 === 2 ? markdown : part(1)))) });
