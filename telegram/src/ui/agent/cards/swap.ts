import type { AgentCard, CardId, SwapDraft } from "../../../agent/contract";
import { type Amount, amount, compare, floorTo, isZero } from "../../../amount";
import type { Approval, Coin, CoinId } from "../../../wallet";
import { fieldText } from "../../format";
import { glide } from "../../glide";
import type { WalletModel } from "../../model";
import { flipped, slippages, SwapModel } from "../../swap/model";
import { MoneyCard } from "./money";

const nothing = amount(0n, 0);

/** A swap the agent filled in, and turning it around. */
export class SwapCardModel extends MoneyCard<SwapModel> {
  private readonly start: SwapDraft;
  private wallet: WalletModel | null = null;
  /** One of the coins is not in this wallet's list. */
  isUnknown = false;

  constructor(draft: SwapDraft, id: CardId, replaces: readonly CardId[] = []) {
    super(id, replaces);
    // It can be from a file, and a file can say anything.
    this.start = { ...draft, pay: draft.pay && draft.pay.units > 0n ? draft.pay : null, slippage: slippages.includes(draft.slippage) ? draft.slippage : 0.005 };
  }

  get draft(): SwapDraft {
    const { move } = this;
    if (!move) return this.start;
    const { to, pay, slippage } = move.state;
    return { from: move.from, to, pay: isZero(pay) ? null : pay, slippage };
  }
  protected get card(): AgentCard {
    return { kind: "swap", draft: this.draft };
  }
  /** It came without the coin to get, so that one is theirs to pick, and to pick again. */
  get picksCoin(): boolean {
    return this.start.to === null;
  }
  override get isOpen(): boolean {
    return super.isOpen && !this.isUnknown;
  }

  /** Once the wallet is read. */
  prepare(wallet: WalletModel): void {
    if (this.move || this.isUnknown) return;
    this.wallet = wallet;
    const { from: id, to, pay, slippage } = this.start, from = wallet.coin(id);
    if (!from || (to !== null && (to === id || !wallet.coin(to)?.isOffered))) {
      this.isUnknown = true;
      this.fail(true);
      return this.set({ beat: this.state.beat + 1 });
    }
    this.take(this.filled(new SwapModel(wallet, from, to), to, pay ?? nothing, slippage));
    this.look();
  }
  private filled(swap: SwapModel, to: CoinId | null, pay: Amount, slippage: SwapDraft["slippage"]): SwapModel {
    swap.change({ to, text: fieldText(pay), pay, slippage });
    // Whether it asks for a price is the card's to say.
    swap.rest();
    return swap;
  }

  protected ask(): void {
    this.move?.retry();
  }
  protected get isPriced(): boolean {
    const { move } = this;
    return move !== null && move.isReady && move.state.problem === null && compare(move.state.pay, move.balance) <= 0;
  }
  protected pay(move: SwapModel, approval: Approval) {
    return move.submit(approval, this.id, this.replaces);
  }
  protected anew(move: SwapModel, rest: Amount | null): SwapModel {
    const { to, pay, slippage } = move.state;
    return this.filled(new SwapModel(this.wallet!, this.wallet!.coin(move.from) ?? move.coin, to), to, rest ?? pay, slippage);
  }

  type(raw: string): void {
    this.move?.type(raw);
  }
  percent(share: number): void {
    this.move?.take(share);
  }
  /** The coin to get, from the list. */
  pick(to: CoinId): void {
    glide(() => this.move?.change({ to }));
  }

  canFlip(to: Coin | undefined): boolean {
    return to !== undefined && !isZero(to.spendable) && this.isOpen && !this.isUnderWay;
  }
  /** The other way around, for the same money: what would have come in goes out, as far as there is enough of it. */
  flip(): void {
    const { move, wallet } = this, to = move?.state.to ? wallet?.coin(move.state.to) : undefined, from = move && wallet?.coin(move.from);
    if (!move || !wallet || !to || !from?.isOffered || !this.canFlip(to)) return;
    const { quote, pay, slippage } = move.state;
    const worth = flipped(from, to, pay, move.isReady ? quote : null) ?? floorTo(to.spendable, to.isDollar ? 2 : Math.min(to.decimals, 8));
    const next = this.filled(new SwapModel(wallet, to, from.id), from.id, worth, slippage);
    glide(() => this.take(next));
    this.renew();
  }
}
