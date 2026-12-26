import type { AgentCard, CardId, SendDraft } from "../../../agent/contract";
import { type Amount, compare, floorTo, isZero } from "../../../amount";
import type { Activity, Approval, Coin, CoinId, Network, SendRequest } from "../../../wallet";
import { fieldText } from "../../format";
import { glide } from "../../glide";
import { t } from "../../i18n";
import { imitatedBy, imitates, isSameAddress, paid as paidAnywhere } from "../../kit/lookalike";
import type { WalletModel } from "../../model";
import { SendModel } from "../../send/model";
import { isAboutAddress } from "../../words";
import { MoneyCard } from "./money";

/**
 * A send as far as it was said, and what is filled in here by hand. The address is read, the price asked and the money sent by `SendModel`, the same as on the
 * send page. Nothing is chosen for anybody, apart from a network when there is only one.
 */
export class SendCardModel extends MoneyCard<SendModel> {
  private start: SendDraft;
  private wallet: WalletModel | null = null;
  /** Its coins were looked up, so a coin that is missing now is one to ask for. */
  isPrepared = false;
  /** The one they said or tapped. It stays while the address is missing, and for another address that can be reached over it. */
  private network: Network | null;
  /** Where only these may get something, by their own settings. */
  private onlyTo: readonly string[] | null = null;
  /** Whoever got something from them before, so that an address that only looks like one of theirs is told apart. */
  private paid: readonly string[] = [];
  private paidHere: readonly string[] = [];
  private lastRead = "";
  private asking: ReturnType<typeof setTimeout> | undefined;
  private wanted: string | null = null;

  constructor(draft: SendDraft, id: CardId, replaces: readonly CardId[] = []) {
    super(id, replaces);
    this.start = { ...draft, amount: draft.amount && draft.amount.units > 0n ? draft.amount : null };
    this.network = draft.network;
  }

  // What is on it

  /** Right now, with what was filled in by hand. */
  get draft(): SendDraft {
    const { move, start } = this;
    if (!move) return start;
    const { network, address, pay } = move.state, { coin } = move;
    const said = coin.networks.find(({ id }) => id === this.network?.id) ?? null;
    return { coin: coin.id, network: this.isRead ? network : said, address: this.isRead ? address : null, amount: isZero(pay) ? null : pay, known: start.known };
  }
  protected get card(): AgentCard {
    return { kind: "send", draft: this.draft };
  }

  /** An address that some network has. One that imitates another goes nowhere, like one that is none. */
  get isRead(): boolean {
    return this.move !== null && this.move.state.found.length > 0 && !this.isImitation;
  }
  get isImitation(): boolean {
    const address = this.move?.state.address ?? "";
    return imitatedBy(address, this.paid, this.paidHere) !== null;
  }
  /** Their settings may keep it to people they have paid. */
  get isAllowed(): boolean {
    return !this.onlyTo || this.onlyTo.some((one) => isSameAddress(one, this.move?.state.address ?? ""));
  }
  get isOnlyKnown(): boolean {
    return this.onlyTo !== null;
  }
  /** What would be sent. Null until every part of it is there. */
  get request(): SendRequest | null {
    return this.isRead && this.isAllowed ? (this.move?.request ?? null) : null;
  }
  override get isWaiting(): boolean {
    return this.request !== null && super.isWaiting;
  }

  /** Why nothing can go to this address, for the line under it. */
  note(why: (problem: NonNullable<SendModel["state"]["problem"]>) => string): string | null {
    const { move } = this;
    if (!move?.state.address) return null;
    const { found, problem } = move.state, { name } = move.coin, first = found[0];
    if (this.isImitation) return imitates();
    if (problem && isAboutAddress(problem)) return why(problem);
    if (!first) return t("This app does not know that kind of address. Check it, letter by letter.");
    if (!found.some(({ canSend }) => canSend)) return t("This app can't send on {network}. Exchanges there need a memo that it can't add, so the money could be lost.", { network: first.name });
    if (move.choices().length > 0) return null;
    return found.length > 1
      ? t("{coin} can't go to this address. It is for {network} and networks like it, so pick another coin.", { coin: name, network: first.name })
      : t("{coin} can't go to this address. It is on the {network} network, so pick another coin.", { coin: name, network: first.name });
  }

  /** Once the wallet is read. */
  prepare(wallet: WalletModel): void {
    if (this.isPrepared) return;
    this.isPrepared = true;
    this.wallet = wallet;
    const coin = this.start.coin ? wallet.coin(this.start.coin) : undefined;
    // One this wallet doesn't have is asked for, like one nobody named.
    if (coin) this.begin(coin);
    else {
      this.start = { ...this.start, coin: null };
      this.set({ beat: this.state.beat + 1 });
    }
    this.look();
  }
  private begin(coin: Coin): void {
    const { address, network, amount } = this.start, send = new SendModel(this.wallet!, coin.id);
    send.readAddress(address ?? "");
    this.lastRead = send.state.address;
    // They named one that this coin can't go over, so the only other one is theirs to pick as well.
    if (address && (network ? !send.choices().some(({ id }) => id === network.id) : coin.id === this.start.coin)) send.askNetwork();
    if (amount) this.fill(send, floorTo(amount, Math.min(amount.scale, coin.decimals)));
    this.keepNetwork(send);
    this.take(send);
  }
  private fill(send: SendModel, pay: Amount): void {
    send.change({ text: fieldText(pay), pay });
  }

  /** What they said without a coin stays. Twenty-five of one coin are not twenty-five of another, so from then on another coin starts without an amount. */
  pick(id: CoinId): void {
    const { move } = this, coin = this.wallet?.coin(id);
    if (!coin || id === move?.state.coin) return;
    if (!move) {
      glide(() => this.begin(coin));
      this.listener?.changed(this.card, this.id);
      return this.touch();
    }
    glide(() =>
      this.together(() => {
        move.pickCoin(id);
        this.keepNetwork(move);
      }),
    );
  }
  pickNetwork(network: Network): void {
    this.network = network;
    glide(() => this.move?.pickNetwork(network));
  }

  /** Another address is asked for its network again, unless they said one that it has. */
  type(raw: string): void {
    const { move } = this;
    if (!move) return;
    this.together(() => {
      move.readAddress(raw);
      if (move.state.address === this.lastRead) return;
      this.lastRead = move.state.address;
      this.keepNetwork(move);
    });
  }
  private keepNetwork(send: SendModel): void {
    const said = send.choices().find(({ id }) => id === this.network?.id);
    if (said && send.state.network?.id !== said.id) send.change({ network: said });
  }
  typeAmount(raw: string): void {
    this.move?.type(raw);
  }
  percent(share: number): void {
    const { move } = this;
    if (!move) return;
    const all = move.coin.spendable;
    this.fill(move, share >= 100 ? all : floorTo({ units: (all.units * BigInt(share)) / 100n, scale: all.scale }, Math.min(all.scale, 8)));
  }

  /** Who got something before, from any device, for the check for addresses that imitate one. And whether only those this phone paid may. Null while nobody has looked. */
  know(history: readonly Activity[] | null, onlyKnown: boolean): void {
    const paid = paidAnywhere(history ?? []), paidHere = paidBefore(history ?? []), onlyTo = onlyKnown ? paidHere : null;
    if (paid.join() === this.paid.join() && paidHere.join() === this.paidHere.join() && onlyTo?.join() === this.onlyTo?.join()) return;
    const was = this.request;
    this.paid = paid;
    this.paidHere = paidHere;
    this.onlyTo = onlyTo;
    // What can't go any more must not be agreed to either.
    if (was && !this.request) this.move?.approving.callOff();
    this.follow();
    this.set({ beat: this.state.beat + 1 });
  }

  // Its price

  protected ask(): void {
    this.wanted = null;
    this.move?.change({});
    this.follow();
  }
  /** Asks a moment after the last letter, and only for what is whole. `SendModel` asks for the next one by itself. */
  private follow(): void {
    const { request, move } = this, now = request && this.asks ? this.askedFor(request) : null;
    if (!move || now === this.wanted) return;
    this.wanted = now;
    clearTimeout(this.asking);
    if (now === null || move.state.tracked) return move.rest();
    if (compare(request!.amount, move.coin.balance) > 0) return;
    this.asking = setTimeout(() => void move.review(true), 250);
  }
  private askedFor = ({ coin, network, address, amount, comment = "" }: SendRequest) => [coin, network.id, address, amount.units, amount.scale, comment].join(" ");

  override set(patch: Parameters<MoneyCard<SendModel>["set"]>[0]): void {
    super.set(patch);
    this.follow();
  }
  override close(): void {
    clearTimeout(this.asking);
    super.close();
  }

  protected get isPriced(): boolean {
    const { move } = this;
    return move !== null && this.request !== null && move.isReady && compare(move.state.pay, move.coin.balance) <= 0;
  }
  protected pay(move: SendModel, approval: Approval) {
    return move.submit(approval, this.id, this.replaces);
  }
  protected anew(move: SendModel, rest: Amount | null): SendModel {
    const { coin, address, network, comment, pay } = move.state, send = new SendModel(this.wallet!, coin);
    send.readAddress(address);
    send.change({ comment, network: send.choices().find(({ id }) => id === network?.id) ?? null });
    this.fill(send, rest ?? pay);
    this.wanted = null;
    return send;
  }
}

/** Those from this phone that got there, the newest first. */
export const sendsTo = (history: readonly Activity[], address: string): Activity[] =>
  history.filter(({ what, status, elsewhere }) => !elsewhere && what.kind === "sent" && status.kind === "done" && isSameAddress(what.to, address)).sort((a, b) => b.date.getTime() - a.date.getTime());

/** Everybody who got something from this phone, the last one first. */
export function paidBefore(history: readonly Activity[]): string[] {
  const all = [...history].sort((a, b) => b.date.getTime() - a.date.getTime()).flatMap(({ what, status, elsewhere }) => (!elsewhere && what.kind === "sent" && status.kind === "done" && what.to ? [what.to] : []));
  return all.filter((one, i) => all.findIndex((other) => isSameAddress(one, other)) === i);
}

/** An address to tap, and the send that says why it is there. Null when it is only from this chat. */
export interface Offer {
  readonly address: string;
  readonly last: Activity | null;
}

/** The ones they wrote in this chat, then the ones this phone has sent to. At most four, and only those that can get this coin, over the network they said if there is one. */
export function offersFor(draft: SendDraft, coin: Coin, history: readonly Activity[], onlyPaid: boolean, networksFor: (address: string) => readonly Network[]): Offer[] {
  const places = new Set((draft.network ? [draft.network] : coin.networks.filter(({ canSend }) => canSend)).map(({ id }) => id)), offers: Offer[] = [];
  for (const address of [...(onlyPaid ? [] : draft.known), ...paidBefore(history)]) {
    if (offers.length === 4) break;
    if (offers.some((one) => isSameAddress(one.address, address)) || !networksFor(address).some(({ id }) => places.has(id))) continue;
    offers.push({ address, last: sendsTo(history, address)[0] ?? null });
  }
  return offers;
}
