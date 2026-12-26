import type { AddressStory, AgentCard, CandleSource, CardId, CardOutcome, ChainStory, NewsItem, SavedCard } from "../../../agent/contract";
import { CandleChart } from "../../chart/candles";
import type { Listener } from "./money";
import { PriceCardModel } from "./price";
import { ReceiveCardModel } from "./receive";
import { SendCardModel } from "./send";
import { SwapCardModel } from "./swap";

type Live =
  | { kind: "swap"; card: SwapCardModel }
  | { kind: "send"; card: SendCardModel }
  | { kind: "receive"; card: ReceiveCardModel }
  | { kind: "balance" }
  | { kind: "price"; card: PriceCardModel }
  | { kind: "chart"; chart: CandleChart }
  | { kind: "story"; story: ChainStory }
  | { kind: "address"; story: AddressStory }
  | { kind: "news"; items: readonly NewsItem[] };

function living(id: CardId, card: AgentCard, candles: CandleSource | null, replaces: readonly CardId[], isSaved: boolean): Live {
  switch (card.kind) {
    case "swap": return { kind: "swap", card: new SwapCardModel(card.draft, id, replaces) };
    case "send": return { kind: "send", card: new SendCardModel(card.draft, id, replaces) };
    case "receive": return { kind: "receive", card: new ReceiveCardModel(card.coin, card.network, isSaved) };
    case "balance": return { kind: "balance" };
    case "price": return { kind: "price", card: new PriceCardModel(card.coin, candles) };
    case "chart": return { kind: "chart", chart: new CandleChart(card.ask, candles) };
    case "story": return { kind: "story", story: card.story };
    case "address": return { kind: "address", story: card.story };
    case "news": return { kind: "news", items: card.items };
  }
}

/** A card in an answer, and whatever it has to remember while the page comes and goes. */
export class CardSlot {
  readonly id: CardId;
  /** As it came. */
  readonly card: AgentCard;
  readonly live: Live;
  /** A move from before the app was closed, and what became of it. It can be looked at, and never be approved again. */
  readonly past: CardOutcome | null;
  /** The older cards it took the place of. */
  readonly replaces: readonly CardId[];
  readonly isSaved: boolean;

  constructor(id: CardId, card: AgentCard, candles: CandleSource | null, replaces: readonly CardId[] = [], saved?: CardOutcome | null) {
    this.id = id;
    this.card = card;
    this.replaces = replaces;
    this.isSaved = saved !== undefined;
    this.live = living(id, card, candles, replaces, this.isSaved);
    this.past = (this.money && saved) || null;
  }

  static from({ id, card, outcome, replaces }: SavedCard, candles: CandleSource | null): CardSlot {
    const slot = new CardSlot(id, card, candles, replaces, outcome);
    // Nobody asks for a price for something that was said days ago, until its owner does.
    slot.money?.tired();
    return slot;
  }

  get money(): SwapCardModel | SendCardModel | null {
    return this.live.kind === "swap" || this.live.kind === "send" ? this.live.card : null;
  }
  get chart(): CandleChart | null {
    return this.live.kind === "chart" ? this.live.chart : null;
  }
  /** Approved, whatever came of it since. */
  get hasMovedMoney(): boolean {
    return this.past?.kind === "approved" || this.money?.wasApproved === true;
  }

  listen(listener: Listener): void {
    if (this.money) this.money.listener = listener;
  }
  /** For whoever shows whether money has moved. */
  readonly subscribe = (heard: () => void): (() => void) => this.money?.subscribe(heard) ?? (() => {});

  close(): void {
    this.money?.close();
    if (this.live.kind === "receive") this.live.card.leave();
    const chart = this.live.kind === "price" ? this.live.card.state.candles : this.chart;
    chart?.close();
  }
}
