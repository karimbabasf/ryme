import { base58, hex } from "@scure/base";
import { type Amount, amount, compare, floorTo } from "../amount";
import type { Store } from "../telegram/phone";
import { isLegOpen, isOpen, isPaid, type Leg, missing, type Move, rowOf, settle, type State, stateOf, type Wish } from "./activity";
import { readAddress, readTon } from "./addresses";
import { type BalanceSheet, hasHoles, readSheet, rowsOf, sameAmounts, sheetName, writeSheet } from "./balances";
import { type Clock, hours, minutes, type Moment, moment, seconds, since } from "./clock";
import { assetOn, coin as coinNamed, type CoinEntry, coins, gram, gramAsset, gramDecimals, received } from "./coins";
import { addressReuse, learnDeposit, makeDeposit } from "./deposit";
import type { Fee } from "./fee";
import { called, NoAnswer } from "./http";
import type { Json } from "./json";
import { nearText } from "./keys";
import type { Ledger } from "./ledger";
import { isSignedBy, leastNear, nearAsset, outcomeOf, stillHolds, validBlocks, waitingAt, wrapper } from "./near-deposit";
import type { NetworkId } from "./networks";
import { type OneClick, Refused, type SwapStatus, type Token } from "./one-click";
import { type Beside, isFresh, leaves, makeOffer, type Offer, type OfferLeg, signedMove, tonMove, transferOf } from "./offer";
import type { Hyperliquid, Kraken, Market, Point, Span } from "./prices";
import { type Quote, QuoteError, type QuoteRequest } from "./quote";
import { contractsIn, isClosed, no, place, receiver, refusal, type Spend, SpendError, split } from "./spend";
import type { MoveStore } from "./store";
import { gramKept, gramReserve, longestComment, overAt, tonFate, tonLife } from "./ton";
import type * as TonLibrary from "./ton-message";
import type { Toncenter } from "./toncenter";
import { deadlineMargin, longestLife, Nonce, type SignedTransfer, signTransfer } from "./transfer";
import { isOwnPayment, keepHashes, type Trail, trailOf } from "./trail";
import { part } from "./units";
import { type Account, type Unlock, type Vault, VaultError } from "./vault";

export interface WalletParts {
  readonly vault: Vault;
  readonly oneClick: OneClick;
  readonly ledger: Ledger;
  readonly markets: Hyperliquid;
  readonly dollars: Kraken;
  readonly center: Toncenter;
  readonly store: MoveStore;
  readonly notes: Store;
  readonly clock: Clock;
  readonly ton: () => Promise<typeof TonLibrary>;
  /** What Ryme takes from a swap. Null takes nothing. */
  readonly fee: Fee | null;
  /** How long somebody who approved waits for a service's word before they see the move as it is. */
  readonly patience: () => Promise<void>;
}

/** Where to send a coin so that it lands in this wallet. */
export interface ReceiveAddress {
  readonly address: string;
  /** Half of the address where a network uses one. Money sent without it is lost. */
  readonly memo: string | null;
  /** The least to send, or what is missing after a deposit that was too small. Null when any amount works. */
  readonly minimum: Amount | null;
  /** What a deposit that was too small brought so far. */
  readonly came: Amount | null;
  /** Null for the wallet's own address, which never closes. */
  readonly expires: number | null;
  /** Plain NEAR that is at the own address already. */
  readonly waiting?: Amount;
}

/** The price and the face take up to two minutes, and another device can move the same coin meanwhile. So its moves are brought in once more right before this one is written down. */
type Look = () => Promise<unknown>;
const noLook: Look = async () => undefined;
/** How far back a move from another device can be the same wish: as long as a price may wait for a face, and a minute for the looks around it. */
const meanwhile = minutes(3);

const unsettled = (until: number): SpendError => new SpendError({ kind: "unsettled", until });

/**
 * Everything the screens need: balances, charts, offers, deposits and what became of them. The secret stays in the vault,
 * and only an approval ever asks it to sign.
 */
export class Wallet {
  readonly vault: Vault;
  private readonly parts: WalletParts;
  private me: Account | null = null;
  private tokenList: { tokens: Token[]; read: Moment } | null = null;
  private listing: Promise<Token[]> | null = null;
  private market: { markets: ReadonlyMap<string, Market>; read: Moment } | null = null;
  private steady: { changes: ReadonlyMap<string, number>; read: Moment } | null = null;
  /** The last balance read on TON, which has a service of its own that is busy at times. */
  private gramRead: { units: bigint; read: number } | null = null;
  private sheet: BalanceSheet | null = null;
  /** The sheet as the phone has it. */
  private kept: BalanceSheet | null = null;
  /** Offers being approved or already signed. One signature per offer, whatever the button does. */
  private readonly taken = new Set<string>();
  /** Rows with an approval under way. */
  private leaving = new Set<string>();
  /** Moves that may have gone, and whose owner was just told so. Written down with the next yes: after a restart it is said again. */
  private said = new Set<string>();
  private isBringingIn = false;

  constructor(parts: WalletParts) {
    this.parts = parts;
    this.vault = parts.vault;
  }

  /** Whose wallet this is. `isNew` for one made just now, which has nothing on TON for certain. */
  async use(account: Account, isNew = false): Promise<void> {
    this.me = account;
    this.kept = this.sheet = readSheet(await this.parts.notes.get(sheetName).catch(() => null), account.id);
    const held = this.sheet?.rows.find((row) => row.id === gram.symbol)?.amount;
    if (this.sheet && held) this.gramRead = { units: held.units, read: this.sheet.readTon };
    else this.gramRead = isNew ? { units: 0n, read: this.parts.clock.now() } : null;
  }

  /** The owner logged out. Nothing of that wallet stays in here, and what was asked for it and comes late finds nobody. */
  leave(): void {
    this.me = this.sheet = this.kept = this.gramRead = null;
    this.leaving = new Set();
    this.said = new Set();
  }

  get account(): Account {
    if (!this.me) throw new VaultError({ kind: "noWallet" });
    return this.me;
  }

  get isBackedUp(): boolean {
    return this.me !== null && this.vault.isBackedUp(this.me.id);
  }

  /** What was asked for one wallet is no answer about the next. */
  private isStill(me: Account): void {
    if (this.account !== me) throw new VaultError({ kind: "noWallet" });
  }

  // What is held

  /**
   * Throws when a balance could not be read: an unread balance is never an empty one. A price that could not be read is
   * null on its row.
   */
  async balances(): Promise<BalanceSheet> {
    const { markets, clock, notes } = this.parts, me = this.account, { id } = me;
    const [held, ton, tokens, market, steady] = await Promise.all([
      this.held(),
      this.gramHeld(),
      this.tokens().catch(() => null),
      markets.markets().catch(() => null),
      this.dollarDays(),
    ]);
    this.isStill(me);
    if (market) this.market = { markets: market, read: moment(clock) };
    const fresh: BalanceSheet = {
      account: id,
      rows: rowsOf(held, ton.units, tokens ?? [], market ?? new Map(), steady),
      read: clock.now(),
      readTon: ton.read,
      hasList: tokens !== null,
      hasMarkets: market !== null,
    };
    // One with holes never replaces the last good one. The notes are written for news only, not for every price.
    if (!hasHoles(fresh)) {
      const isNews = !this.kept || !sameAmounts(this.kept, fresh) || fresh.read - this.kept.read > minutes(5);
      this.sheet = fresh;
      // Another copy of the app may have logged out since. Then nothing about the wallet is left on this phone, and nothing is put back.
      if (isNews && (await this.vault.isHere(id).catch(() => false))) {
        this.kept = fresh;
        await notes.set(sheetName, writeSheet(fresh)).catch(() => undefined);
      }
    }
    return fresh;
  }

  /** What is held inside NEAR Intents. An account that strangers filled up is asked for everything that has a name instead. */
  private async held(): Promise<Map<string, bigint>> {
    const { ledger } = this.parts, { id } = this.account, { ids, isAll } = await ledger.assets(id);
    const named = isAll ? [] : [...coins.flatMap((entry) => assetsOf(entry.symbol)), ...(await this.tokens()).map((token) => token.id)];
    return ledger.balances(id, [...new Set([...named, ...ids])]);
  }

  /** The last good read, to show with its age when a new one fails. */
  lastBalances(): BalanceSheet | null {
    return this.sheet;
  }

  chart(coin: CoinEntry, span: Span): Promise<Point[]> {
    return coin.dollarPair ? this.parts.dollars.chart(coin.dollarPair, span) : this.parts.markets.chart(coin, span);
  }

  /** A dollar coin hardly moves, so once a minute is enough, also after no answer. Asked briefly: the balance waits for it. */
  private async dollarDays(): Promise<ReadonlyMap<string, number>> {
    const { dollars, clock } = this.parts;
    if (this.steady && since(this.steady.read, clock) < minutes(1)) return this.steady.changes;
    const changes = new Map<string, number>(), pairs = coins.flatMap((entry) => entry.dollarPair ?? []);
    await Promise.all(pairs.map((pair) => dollars.day(pair, 1_500).then((change) => changes.set(pair, change), () => undefined)));
    this.steady = { changes, read: moment(clock) };
    return changes;
  }

  /**
   * The balance on TON. Its service takes one request a second, so one read less than `enough` ago will do. When it is
   * silent the last one stands for ten minutes, and after that the read has failed.
   */
  private async gramHeld(enough = 0): Promise<{ units: bigint; read: number }> {
    const { center, clock } = this.parts, me = this.account, age = () => (this.gramRead ? clock.now() - this.gramRead.read : Infinity);
    if (this.gramRead && age() >= 0 && age() < enough) return this.gramRead;
    try {
      const { balance } = await center.state(me.ton.address), fresh = { units: balance, read: clock.now() };
      return this.me === me ? (this.gramRead = fresh) : fresh;
    } catch (error) {
      if (this.gramRead && age() >= 0 && age() <= minutes(10)) return this.gramRead;
      throw error;
    }
  }

  /**
   * Whether it is sure that nothing is in this wallet and that nobody can be paying it: made here, neither an address nor its words ever shown, no
   * move on record, and nothing anywhere right now. Rejects when one of them does not answer.
   */
  async isUntouched(): Promise<boolean> {
    const { store, ledger, center } = this.parts, { id, ton } = this.account;
    // That is what speaks for before. NEAR Intents forgets a coin that was spent to the last unit, so an empty list is only about now.
    if (!(await this.vault.isUnseen(id)) || (await store.all(id)).length > 0) return false;
    const [{ ids }, { balance, isActive }, near] = await Promise.all([ledger.assets(id), center.state(ton.address), ledger.rpc.account(id)]);
    return ids.length === 0 && balance === 0n && !isActive && near === null;
  }

  // Swap and send

  /**
   * What each side is worth by Hyperliquid, to hold 1Click's own figures against. Null where one of them has no second price. A dollar
   * coin is a dollar, for as long as 1Click lists it as one: away from that nobody here can tell a fall from a lie.
   */
  private async beside(from: CoinEntry | null, into: CoinEntry, tokens: readonly Token[]): Promise<Beside | null> {
    const { markets, clock } = this.parts;
    if (from === into) return { from: 1, into: 1 };
    if (!from) return null;
    if ((from.market || into.market) && (!this.market || since(this.market.read, clock) > seconds(30))) {
      const read = await markets.markets(seconds(3)).catch(() => null);
      this.market = read && { markets: read, read: moment(clock) };
    }
    const worth = (entry: CoinEntry): number | null => {
      if (entry.market) return (this.market?.markets.get(entry.market)?.price ?? 0) / (entry.marketUnits ?? 1) || null;
      return Math.abs((tokens.find((token) => token.id === entry.receives)?.price ?? 0) - 1) < 0.01 ? 1 : null;
    };
    const [gives, takes] = [worth(from), worth(into)];
    return gives && takes ? { from: gives, into: takes } : null;
  }

  /** A price to show while somebody is still typing. Commits nobody. */
  estimate(spend: Spend, signal?: AbortSignal): Promise<Offer> {
    return this.offer(spend, false, signal);
  }

  /**
   * The offer to confirm, for exactly the amount that was on screen and never with a lower minimum. The first ask keeps a
   * fifth of the slack for a price that moved since, and when that is not enough a second one takes what is left.
   */
  async prepare(seen: Offer, signal?: AbortSignal): Promise<Offer> {
    if (seen.payment) return seen;
    const spend = { ...seen.spend, amount: seen.pays.amount, slippage: Math.floor((seen.spend.slippage * 4) / 5) };
    const floor = seen.atLeast.units, first = await this.offer(spend, true, signal);
    if (first.atLeast.units >= floor) return first;
    const gets = first.gets.amount.units;
    if (gets <= floor) throw no("priceMoved");
    const second = await this.offer({ ...spend, slippage: Number(part(10_000n, gets - floor, gets)) }, true, signal);
    if (second.atLeast.units < floor) throw no("priceMoved");
    return second;
  }

  /**
   * One approval of the offer on screen: a live quote held to what was shown, then signed, written down and handed over. It
   * goes once however often this is called, and it throws only when nothing was sent. A card in a chat pays once as well, together with the older
   * cards it took the place of, and again only after the money came back. Calling it off works until the move is written down, and `written` hears
   * of that at once.
   */
  async approve(seen: Offer, unlock: Unlock, signal?: AbortSignal, written: () => void = () => undefined, wish: Wish | null = null, look: Look = noLook): Promise<Move> {
    if (this.taken.has(seen.id)) throw no("alreadySent");
    this.taken.add(seen.id);
    try {
      const row = rowOf(seen.pays), { leaving } = this;
      if (leaving.has(row)) throw unsettled(this.parts.clock.now() + longestLife + deadlineMargin);
      leaving.add(row);
      try {
        // The live price takes about as long as the look at the other devices, and commits nobody, so the two go side by side. Whether anything may
        // go out is asked first all the same, and its answer comes first.
        const pricing = this.prepare(seen, signal);
        pricing.catch(() => undefined);
        await look();
        called(signal);
        // Before the face. What counts is the same question in the step that writes the move down.
        if (wish && isPaid(wish, await this.activity())) throw no("alreadySent");
        const known = await this.knowTheLast(row, signal);
        called(signal);
        const offer = await pricing;
        called(signal);
        // The price was asked for before the other devices had told of their moves. An address that one of them has paid takes no second payment.
        const used = this.usedBy(await this.activity());
        if (offer.legs.some(({ quote }) => quote.address !== null && used.has(place(quote.address)))) throw new QuoteError("strangeAddress");
        // The live price was asked for whoever is here by now. What was approved is a move of this one wallet.
        if (offer.account !== seen.account) throw new VaultError({ kind: "noWallet" });
        return await (row === gram.symbol ? this.payFromTon(offer, known, unlock, signal, written, wish, look) : this.confirm(offer, known, unlock, signal, written, wish, look));
      } finally {
        leaving.delete(row);
      }
    } catch (error) {
      this.taken.delete(seen.id);
      throw error;
    }
  }

  /**
   * Throws while an earlier move out of this row could still run with nobody able to say whether it did. Moving the coin
   * again then could be the same money twice. Once that one is over it throws a last time if it may have gone and nobody
   * was told: the person asking again may think it failed. Not to somebody who called this approval off, because the screen
   * shows nothing for one like that. Answers with every move it looked at.
   */
  private async knowTheLast(row: string, signal?: AbortSignal): Promise<Set<string>> {
    const { store, clock } = this.parts, untold: string[] = [];
    let ends = await this.blindUntil();
    const moves = await store.all(this.account.id);
    for (const move of await this.bounded(moves.filter((one) => leaves(one, row)))) {
      const isChecking = move.legs.some((leg) => leg.state === "checking");
      const now = isChecking ? await this.update(move) : move;
      for (const leg of now.legs) if (leg.state === "checking") ends = Math.max(ends, overAt(leg));
      const isNews = now.isUntold && now.legs.some((leg) => leg.state !== "neverLeft");
      // That a payment on TON never left is the word of one service alone, so it never opens the way to a second one in silence.
      if (isNews || (!now.isWarned && now.legs.some((leg) => leg.ton && !leg.receipt && leg.state === "neverLeft"))) untold.push(now.id);
    }
    if (ends > 0 && (clock.now() <= ends || !((await this.chainTime().catch(() => 0)) > ends))) throw unsettled(ends);
    if (untold.some((id) => !this.said.has(id))) {
      // Nothing waits between this look at the signal and the screen.
      called(signal);
      for (const id of untold) this.said.add(id);
      throw no("lastMayHaveGone");
    }
    for (const id of untold) await store.change(id, (move) => void (delete move.isUntold, (move.isWarned = true)));
    return new Set(moves.map((move) => move.id));
  }

  /**
   * A transfer lives for three minutes, so whatever another device signed before now is over soon. Its record can say any end, and a far one would hold the
   * coin back for as long as whoever wrote it likes. The chain's clock decides, with the five minutes any clock may be off here. It is written down, so
   * that many such records end together and not one after the other.
   */
  private async bounded(moves: readonly Move[]): Promise<Move[]> {
    const { store, clock } = this.parts, ahead = moves.some((move) => move.elsewhere && move.legs.some((leg) => leg.deadline > clock.now()));
    const time = ahead ? await this.chainTime().catch(() => null) : null;
    if (time === null) return [...moves];
    const latest = time + longestLife + minutes(5);
    return Promise.all(moves.map(async (move) => {
      if (!move.elsewhere || move.legs.every((leg) => leg.deadline <= latest)) return move;
      return (await store.change(move.id, ({ legs }) => { for (const leg of legs) leg.deadline = Math.min(leg.deadline, latest); })) ?? move;
    }));
  }

  /** The notes were lost, and with them whatever was on its way. Until then that could still run, and nobody here would know. */
  private async blindUntil(): Promise<number> {
    const { store, clock } = this.parts, lostAt = await store.lostAt();
    if (lostAt === null) return 0;
    // A clock that ran ahead wrote that down. The few minutes start over, once.
    return (lostAt > clock.now() ? await store.lostNow() : lostAt) + longestLife + deadlineMargin;
  }

  private chainTime = async (): Promise<number> => (await this.parts.ledger.rpc.finalBlock()).time;

  /**
   * Signs the offer, writes the move down, and only then hands it over. What is on record is read again right before the
   * write, in one turn with it, because another copy of the app may be open.
   */
  private async confirm(offer: Offer, known: Set<string>, unlock: Unlock, signal: AbortSignal | undefined, written: () => void, wish: Wish | null, look: Look): Promise<Move> {
    const { vault, store, clock } = this.parts, { salt } = offer;
    if (!salt || !offer.isLive || !isFresh(offer, clock)) throw no("stale");
    const signed = await vault.withKeys(offer.account, unlock, async ({ near }) => {
      called(signal);
      if (!isFresh(offer, clock)) throw no("stale");
      // 1Click's clock, not the phone's, decides when three minutes are up.
      const waited = since(offer.made, clock);
      return offer.legs.map((leg) => signTransfer(transferOf(leg, offer.account), near, salt, leg.quote.signedAt + waited));
    });
    await look();
    const move = signedMove(offer, signed, wish);
    await store.add(move, this.isStillAlone(move, known, signal));
    written();
    return this.inTime(move, this.handOver(move, signed));
  }

  /**
   * Written down and signed, so it goes, whoever waits. Where the answer takes long, the move says so meanwhile: somebody who still reads "Waiting for
   * Face ID" over money that has gone asks for it a second time. What the answer says is written down when it comes.
   */
  private inTime(move: Move, answer: Promise<Move>): Promise<Move> {
    return Promise.race([answer, this.parts.patience().then(() => move)]);
  }

  /**
   * Stops a move when another one left the same row since `known` was read: one that could still run or that nobody was told of, and one made while this
   * one waited, unless its money is back. An old one that another device tells of late stops nobody.
   */
  private isStillAlone(move: Move, known: Set<string>, signal?: AbortSignal): (moves: Move[]) => void {
    const row = rowOf(move.out);
    // Both dates are 1Click's, of when it signed the price: the wait for this face and a phone's own clock have no say in it.
    const counts = (one: Move) => one.isUntold || one.legs.some((leg) => leg.state === "checking") || (one.date > move.date - meanwhile && one.legs.some((leg) => leg.state !== "returned" && leg.state !== "neverLeft"));
    return (moves) => {
      called(signal);
      const other = moves.find((one) => leaves(one, row) && !known.has(one.id) && counts(one));
      if (other) throw unsettled(Math.max(...other.legs.map(overAt)));
    };
  }

  private async handOver(move: Move, signed: readonly SignedTransfer[]): Promise<Move> {
    const accepted = await Promise.all(signed.map((one) => this.parts.oneClick.submit(one.body).then(() => true, () => false)));
    return this.markAccepted(move, accepted);
  }

  /** What was accepted is on its way. The rest stays a question until somebody proves one or the other. */
  private markAccepted(move: Move, accepted: readonly boolean[]): Promise<Move> {
    return this.learn(move, (now) => {
      for (const [index, leg] of now.legs.entries()) if (accepted[index] && leg.state === "checking") leg.state = "moving";
      if (accepted.every(Boolean)) delete now.isUntold;
    });
  }

  private async offer(spend: Spend, isLive: boolean, signal?: AbortSignal): Promise<Offer> {
    called(signal);
    const me = this.account, moves = await this.parts.store.all(me.id);
    const used = this.usedBy(moves);
    // The wallet's own accounts, where this app could not show what arrives.
    const own = new Set([...used, this.account.id, place(this.account.ton.address)]);
    const make = (tokens: Token[]) => (spend.from === gram.symbol ? this.offerFromTon(spend, isLive, tokens, own, used) : this.offerFromBalance(spend, isLive, tokens, own, used));
    const tokens = await this.tokens(!isLive), made = await make(tokens).catch(async (error: unknown) => {
      // By an older list a dollar coin that just fell looks like a price that takes too much.
      const fresh = error instanceof SpendError && error.trouble.kind === "tooMuchLoss" ? await this.tokens() : tokens;
      if (fresh === tokens) throw error;
      called(signal);
      return make(fresh);
    });
    this.isStill(me);
    called(signal);
    return made;
  }

  /** Every address of 1Click's that took its one deposit or waits for it. Only those came with a quote. */
  private usedBy(moves: readonly Move[]): Set<string> {
    return new Set(moves.flatMap((move) => move.legs.filter((leg) => leg.receipt && (!move.elsewhere || this.parts.oneClick.hasSigned(leg.receipt, leg.address))).map((leg) => place(leg.address))));
  }

  private async offerFromBalance(spend: Spend, isLive: boolean, tokens: Token[], own: Set<string>, used: Set<string>): Promise<Offer> {
    const { ledger, clock } = this.parts, { goal } = spend, { id, ton } = this.account;
    const to = goal.kind === "send" ? receiver(goal, await contractsIn(tokens), own, false) : null;
    // A NEAR name has no checksum, so a mistyped one shows only by nobody having it.
    if (goal.kind === "send" && goal.network === "near" && to!.includes(".") && (await ledger.rpc.account(to!)) === null) throw no("badAddress");
    // By name, so that nothing a stranger put beside it stands in the way.
    const [held, salt] = await Promise.all([ledger.balances(id, assetsOf(spend.from)), isLive ? ledger.salt() : null]);
    const source = rowsOf(held, 0n, tokens, new Map()).find((row) => row.id === spend.from);
    if (!source?.amount) throw no("nothingToSpend");

    let target: CoinEntry, asset;
    if (goal.kind === "swap") {
      if (goal.into.symbol === source.id) throw no("sameCoin");
      [target, asset] = [goal.into, received(goal.into)];
    } else {
      const on = source.coin && assetOn(source.coin, goal.network);
      if (!source.coin || !on) throw no("networkNotSupported");
      [target, asset] = [source.coin, on];
    }
    // GRAM is paid out to the wallet's own address on TON. Every other coin a swap brings stays in the balance.
    const recipient = to ?? (asset.native ? ton.address : id), isPaidOut = to !== null || asset.native === true;
    const parts = split(source.parts, spend.amount ?? source.amount, [asset.id, source.coin?.receives ?? ""]);
    const isEverything = spend.amount === null || compare(floorTo(spend.amount, source.amount.scale), source.amount) === 0;
    const other = this.beside(source.coin, target, tokens), answers = await Promise.all(
      parts.map((one) =>
        this.quote({
          dry: !isLive,
          origin: one.asset,
          destination: asset.id,
          units: one.amount.units,
          // The same asset has no price to slip, only a fee.
          slippage: one.asset === asset.id ? Math.min(10, spend.slippage) : spend.slippage,
          from: "INTENTS",
          recipient,
          to: isPaidOut ? "DESTINATION_CHAIN" : "INTENTS",
          refundTo: id,
          refund: "INTENTS",
          // Only a swap that stays in the balance pays one. GRAM comes and goes over its own chain, and a send is no swap.
          fee: isPaidOut ? null : this.parts.fee,
        }).catch((error: unknown) => error),
      ),
    );
    const legs: OfferLeg[] = [];
    for (const [index, answer] of answers.entries()) {
      const { amount: out } = parts[index]!;
      if (answer instanceof Refused) {
        // Spending everything leaves behind a scrap nobody will quote, instead of failing over it.
        if (isEverything && parts.length > 1 && out.units * 100n * 10n ** BigInt(source.amount.scale - out.scale) < source.amount.units) continue;
        if (isPaidOut && isClosed(answer)) throw new SpendError({ kind: "paused", network: asset.network, ...(goal.kind === "swap" ? { coin: target.symbol } : {}) });
        const trouble = refusal(answer, out.scale);
        throw trouble ? new SpendError(trouble) : answer;
      }
      if (answer instanceof Error) throw answer;
      legs.push(this.checkedLeg(answer as Quote, out, asset.decimals, used));
    }
    return makeOffer(spend, id, source, target, legs, { isLive, salt }, clock, await other);
  }

  /** GRAM leaves from the wallet's own address: to somebody, or to 1Click, which puts another coin into the balance. */
  private async offerFromTon(spend: Spend, isLive: boolean, tokens: Token[], own: Set<string>, used: Set<string>): Promise<Offer> {
    const { center, clock } = this.parts, { goal } = spend, { id, ton } = this.account;
    const to = goal.kind === "send" ? receiver(goal, await contractsIn(tokens), own, true) : null;
    if (goal.kind === "send" && new TextEncoder().encode(goal.comment).length > longestComment) throw no("networkNotSupported");
    if (goal.kind === "swap" && goal.into.symbol === gram.symbol) throw no("sameCoin");
    const held = (await this.gramHeld(seconds(30))).units;
    const units = spend.amount === null ? held - gramReserve : floorTo(spend.amount, gramDecimals).units;
    this.canPay(held, units);
    const pays = amount(units, gramDecimals);
    const source = rowsOf(new Map(), held, tokens, new Map()).find((row) => row.id === gram.symbol)!;

    if (goal.kind === "swap") {
      const asset = received(goal.into), other = this.beside(gram, goal.into, tokens);
      const quote = await this.quote({
        dry: !isLive, origin: gramAsset, destination: asset.id, units, slippage: spend.slippage, from: "ORIGIN_CHAIN", recipient: id, to: "INTENTS",
        refundTo: ton.address, refund: "ORIGIN_CHAIN",
      }).catch((error: unknown) => {
        if (error instanceof Refused && isClosed(error)) throw new SpendError({ kind: "paused", network: "ton", coin: gram.symbol });
        const trouble = error instanceof Refused ? refusal(error, gramDecimals) : null;
        throw trouble ? new SpendError(trouble) : error;
      });
      // The address comes from 1Click and the money goes there, so it gets the same look as one a person typed.
      if (quote.address !== null && readAddress("ton", quote.address) !== quote.address) throw new QuoteError("strangeAddress");
      return makeOffer(spend, id, source, goal.into, [this.checkedLeg(quote, pays, asset.decimals, used)], { isLive, salt: null }, clock, await other);
    }
    const [library, { me }] = await Promise.all([this.parts.ton(), center.pair(ton.address, to!)]);
    const draft = await library.draftOrder(
      { to: to!, units, comment: goal.comment, bounce: false, seqno: me.seqno, until: Math.floor(clock.now() / 1000) + 600, isFirst: !me.isActive },
      hex.decode(ton.key),
    );
    const fee = amount(await center.fee(ton.address, draft), gramDecimals);
    if (me.balance < units + fee.units) throw new SpendError({ kind: "needsFee", keep: fee.units > gramReserve ? fee : gramKept });
    const money = { symbol: gram.symbol, amount: pays };
    return {
      id: crypto.randomUUID(), spend, account: id, legs: [], payment: { to: to!, units, comment: goal.comment, fee }, pays: money, gets: money, atLeast: pays,
      loss: 0, isLive, salt: null, made: moment(clock),
    };
  }

  private canPay(held: bigint, units: bigint): void {
    if (units > held) throw no("notEnough");
    if (units <= 0n) throw held > 0n && held <= gramReserve ? new SpendError({ kind: "needsFee", keep: gramKept }) : no("nothingToSpend");
    if (units + gramReserve > held) throw new SpendError({ kind: "needsFee", keep: gramKept });
  }

  private quote(asked: Omit<QuoteRequest, "kind" | "needsMemo" | "deadline">): Promise<Quote> {
    return this.parts.oneClick.quote({ ...asked, kind: "EXACT_INPUT", needsMemo: false, deadline: this.parts.clock.now() + minutes(10) });
  }

  /** A quote's address takes one payment. One that had its money, or wants a memo nobody can send, is not paid. */
  private checkedLeg(quote: Quote, out: Amount, scale: number, used: Set<string>): OfferLeg {
    if (quote.memo !== null || (quote.address !== null && used.has(place(quote.address)))) throw new QuoteError("strangeAddress");
    return { quote, out, into: amount(quote.unitsOut, scale), atLeast: amount(quote.minimumOut, scale) };
  }

  /** One payment out of the wallet's own address on TON: one message, with one number, that one block can take once. */
  private async payFromTon(offer: Offer, known: Set<string>, unlock: Unlock, signal: AbortSignal | undefined, written: () => void, wish: Wish | null, look: Look): Promise<Move> {
    const { center, clock, vault, store } = this.parts, { ton } = this.account;
    const to = offer.payment?.to ?? offer.legs[0]?.quote.address, units = offer.pays.amount.units;
    if (!to || (!offer.isLive && !offer.payment)) throw no("stale");
    const library = await this.parts.ton();
    const [state, time] = await Promise.all([center.pair(ton.address, to), this.chainTime()]);
    const read = moment(clock), isStale = () => since(read, clock) > minutes(1) || (!offer.payment && !isFresh(offer, clock));
    // The deadline is in the chain's time. A phone this far off could never prove that it has passed.
    if (Math.abs(time - clock.now()) > minutes(5)) throw new QuoteError("notFresh");
    this.canPay(state.me.balance, units);
    // The next number is still the one an earlier message was signed with, so that one has not run yet. Two messages with
    // one number can never both pay, but one of them would be lost without a word.
    const waiting = (await store.all(this.account.id)).filter((move) => leaves(move, gram.symbol)).flatMap((move) => move.legs)
      .find((leg) => leg.ton && leg.ton.seqno >= state.me.seqno && leg.state !== "neverLeft" && Math.min(clock.now(), time) <= overAt(leg));
    if (waiting) throw unsettled(overAt(waiting));
    called(signal);
    const proof = await vault.withKeys(offer.account, unlock, async (keys) => {
      called(signal);
      if (isStale()) throw no("stale");
      if (library.addressOf(keys.ton.publicKey) !== ton.address) throw new VaultError({ kind: "damaged" });
      return library.signOrder(
        {
          to,
          units,
          comment: offer.payment?.comment ?? "",
          // Asked back only from a contract that is there. At an address nobody used yet it would bounce for sure.
          bounce: state.isActive && readTon(to)!.bounceable,
          seqno: state.me.seqno,
          until: Math.floor((time + since(read, clock)) / 1000) + tonLife,
          isFirst: !state.me.isActive,
        },
        keys.ton,
      );
    });
    await look();
    const move = tonMove(offer, to, proof, clock.now(), wish);
    await store.add(move, this.isStillAlone(move, known, signal));
    written();
    this.gramRead = null;
    return this.inTime(move, this.broadcast(proof.boc).then((isTaken) => this.markAccepted(move, [isTaken])));
  }

  /** The same bytes again are the same payment, so a busy service is simply asked again. */
  private async broadcast(boc: string): Promise<boolean> {
    for (const pause of [0, 1500, 3000, 6000]) {
      if (pause > 0) await this.parts.clock.pause(pause);
      try {
        await this.parts.center.send(boc);
        return true;
      } catch (error) {
        if (!(error instanceof NoAnswer)) return false;
      }
    }
    return false;
  }

  // Receive

  /**
   * An address to send this coin to. NEAR and GRAM use the wallet's own. Every other is made for one deposit and is on
   * record here before anyone sees it. The phone is asked last, right before the address is handed out: whether this wallet is still in it, and
   * to write down that somebody may pay it from now on.
   */
  async receive(coin: CoinEntry, network: NetworkId, signal?: AbortSignal): Promise<ReceiveAddress> {
    const { store, oneClick, clock } = this.parts, { id, ton } = this.account, asset = assetOn(coin, network);
    if (!asset) throw no("networkNotSupported");
    const own = asset.native ? ton.address : asset.id === nearAsset ? id : null;
    if (own !== null) {
      const more = own === id ? { waiting: await this.waitingNear() } : {};
      await this.vault.noteSeen(id);
      return { address: own, memo: null, minimum: own === id ? amount(leastNear, 24) : null, came: null, expires: null, ...more };
    }
    const now = clock.now();
    const open = (await store.all(id)).find((move) => {
      // Only an address this phone asked for itself. The book's key opens without a face, so whoever has it could write in his own.
      if (move.kind !== "deposit" || move.elsewhere || move.into.symbol !== coin.symbol || move.network !== network) return false;
      const age = now - move.date, state = stateOf(move);
      // A short deposit is topped up where it is, for as long as that is open.
      return (state === "short" && move.legs[0]!.deadline > now) || (state === "waiting" && age >= 0 && age < addressReuse);
    });
    let move = open ? await this.unused(open) : null;
    called(signal);
    if (!move) {
      move = await makeDeposit(coin, asset, id, oneClick, now);
      const address = place(move.legs[0]!.address);
      await store.add(move, (moves) => {
        called(signal);
        // It takes one deposit, so one that was on record before is an old answer played back.
        if (moves.some((one) => one.legs.some((leg) => place(leg.address) === address))) throw new QuoteError("strangeAddress");
      });
    }
    const leg = move.legs[0]!;
    await this.vault.noteSeen(id);
    return { address: leg.address, memo: leg.memo ?? null, minimum: missing(leg), came: leg.state === "short" ? (leg.received ?? null) : null, expires: leg.deadline };
  }

  /**
   * The address again, if 1Click says right now that it can still take its one deposit. One that was used, or that nobody
   * can vouch for, is never shown twice.
   */
  private async unused(open: Move): Promise<Move | null> {
    const leg = open.legs[0]!, status = await this.parts.oneClick.status(leg.address, leg.memo ?? null).catch(() => null);
    if (!status) return null;
    const learned = learnDeposit(status, leg, open.into.amount.scale, this.parts.clock.now());
    const known = await this.learn(open, (move) => {
      if (!isSame(move.legs[0]!, leg)) return;
      move.legs[0] = learned;
      settle(move);
    });
    return status.stage === "waiting" || status.stage === "short" ? known : null;
  }

  /** Plain NEAR on the wallet's own address, waiting for one approval to bring it in. */
  async waitingNear(): Promise<Amount> {
    const waiting = await waitingAt(this.parts.ledger.rpc, this.account.id);
    return amount(waiting ? waiting.plain + waiting.wrapped : 0n, 24);
  }

  async bringInNear(unlock: Unlock, signal?: AbortSignal, written: () => void = () => undefined): Promise<Move> {
    if (this.isBringingIn) throw no("alreadySent");
    this.isBringingIn = true;
    try {
      const { store, ledger, vault, clock } = this.parts, { id } = this.account;
      // Another device's counts when this wallet's key signed it. The word of a record alone would hold the NEAR out for good.
      const isUnderWay = (moves: Move[]) => moves.some((move) => move.kind === "nearDeposit" && isOpen(move, clock.now()) && (!move.elsewhere || isSignedBy(move.account, move.transaction)));
      if (isUnderWay(await store.all(id))) throw no("alreadySent");
      const waiting = await waitingAt(ledger.rpc, id);
      if (!waiting) throw no("nothingToSpend");
      // A part of the app that could not be fetched is a network that did not answer.
      const { signNearDeposit } = await import("./near-transaction").catch(() => Promise.reject(new NoAnswer()));
      const [used, block] = await Promise.all([ledger.rpc.nonce(id, nearText(hex.decode(id))), ledger.rpc.finalBlock()]);
      const blockHash = base58.decode(block.hash), nonce = used + 1n;
      called(signal);
      const signed = await vault.withKeys(id, unlock, async ({ near }) => {
        called(signal);
        return signNearDeposit(waiting, id, nonce, blockHash, near);
      });
      const brought = amount(waiting.plain + waiting.wrapped, 24), money = { symbol: "NEAR", amount: brought };
      const move: Move = {
        id: crypto.randomUUID(),
        account: id,
        kind: "nearDeposit",
        date: clock.now(),
        out: money,
        into: money,
        network: "near",
        legs: [{ address: wrapper, out: brought, deadline: clock.now(), state: "checking" }],
        transaction: { ...signed, nonce: String(nonce), lastBlock: block.height + validBlocks },
      };
      await store.add(move, (moves) => {
        called(signal);
        if (isUnderWay(moves)) throw no("alreadySent");
      });
      written();
      return await this.update(move);
    } finally {
      this.isBringingIn = false;
    }
  }

  // What became of it

  /** Everything there is to show about one move. One from before this app kept hashes is asked about once more, and the answer is kept. */
  async trail(id: string): Promise<Trail | null> {
    const me = this.account, { oneClick, center, clock } = this.parts;
    let move = (await this.activity()).find((one) => one.id === id);
    if (!move) return null;
    for (const [index, leg] of move.legs.entries()) {
      if (move.transaction || leg.state === "waiting" || leg.settledAs || leg.paidOutAs) continue;
      if (isOwnPayment(leg)) {
        const fate = await tonFate(center, clock, me.ton.address, leg).catch(() => null);
        if (fate?.kind === "left") move = await this.learn(move, ({ legs }) => void (legs[index]!.paidOutAs = [fate.hash]));
        continue;
      }
      const status = await oneClick.status(leg.address, leg.memo ?? null).catch(() => null);
      if (status) move = await this.learn(move, ({ legs }) => void (legs[index] = keepHashes(legs[index]!, status)));
    }
    return trailOf(move);
  }

  activity(): Promise<Move[]> {
    return this.parts.store.all(this.account.id);
  }

  /**
   * Asks about everything still open and returns it all. Never throws for a service that did not answer: what is not known
   * stays as it was.
   */
  async refresh(isAsked: (move: Move) => boolean = () => true): Promise<Move[]> {
    const open = (await this.activity()).filter((move) => isOpen(move, this.parts.clock.now()) && isAsked(move));
    await Promise.all(open.map((move) => this.update(move)));
    return this.activity();
  }

  /** Every new state of one move, quickly at first, until there is nothing left to find out. Returns the stop function. */
  follow(move: Move, onUpdate: (next: Move) => void): () => void {
    const { clock } = this.parts;
    let isWanted = true;
    void (async () => {
      let last = move, pause = 1500, turns = 0;
      // The caller has its stop function before it hears anything.
      await null;
      if (isWanted) onUpdate(last);
      while (isWanted && isOpen(last, clock.now())) {
        await clock.pause(pause);
        if (!isWanted) return;
        const next = await this.update(last);
        if (!isWanted) return;
        if (!isSame(next, last)) onUpdate(next);
        last = next;
        // Most swaps are over in ten seconds, and somebody watches the first twenty.
        if ((turns += 1) >= 12) pause = Math.min(pause * 1.2, 15_000);
      }
    })();
    return () => {
      isWanted = false;
    };
  }

  /** By the addresses of the wallet that made it, also when that one has been logged out of since. Another one's would say that it never left. */
  private async update(move: Move): Promise<Move> {
    const { me } = this;
    if (me?.id !== move.account) return move;
    const asked = structuredClone(move.legs), legs = structuredClone(move.legs), now = this.parts.clock.now();
    if (move.transaction) legs[0]!.state = await this.nearState(move);
    else await Promise.all(legs.map(async (leg, index) => isLegOpen(leg, now) && (legs[index] = await this.legNow(leg, move, me))));
    return this.learn(move, (current) => {
      const hasFailed = () => current.legs.some((leg) => leg.isFailed), had = hasFailed();
      for (const [index, learned] of legs.entries()) if (isSame(current.legs[index]!, asked[index]!)) current.legs[index] = learned;
      // Whoever put "Not there yet" away has not heard this.
      if (!had && hasFailed() && current.seen === "held") delete current.seen;
      settle(current);
    });
  }

  /** Writes down what was found out. When it cannot be written the answer still reaches the screen. */
  private async learn(move: Move, change: (move: Move) => void): Promise<Move> {
    const written = await this.parts.store.change(move.id, change).catch(() => null);
    if (written) return written;
    const unwritten = structuredClone(move);
    change(unwritten);
    return unwritten;
  }

  private async legNow(leg: Leg, move: Move, me: Account): Promise<Leg> {
    if (leg.ton && !leg.receipt) return this.paymentNow(leg, me);
    const status = await this.parts.oneClick.status(leg.address, leg.memo ?? null).catch(() => null);
    if (!status) return leg;
    const next = move.kind === "deposit" ? learnDeposit(status, leg, move.into.amount.scale, this.parts.clock.now()) : await this.legAt(status, leg, move, me);
    // Said again with every answer, so it goes when 1Click takes it back.
    const { isFailed: _, ...known } = next;
    return keepHashes(next.state === "held" && status.stage === "failed" ? { ...known, isFailed: true } : known, status);
  }

  private async legAt(status: SwapStatus, leg: Leg, move: Move, me: Account): Promise<Leg> {
    switch (status.stage) {
      case "done": {
        const came = status.unitsOut === null ? null : amount(status.unitsOut, (leg.into ?? move.into.amount).scale);
        // Paid out on a chain it has arrived once there is a payment there, which can come after 1Click's "success".
        const isThere = status.payout !== null || (move.kind === "send" ? move.network === "near" : move.into.symbol !== gram.symbol);
        // Less than 1Click signed for is not done: it owes the rest.
        const isShort = came !== null && leg.atLeast !== undefined && came.units < leg.atLeast.units;
        return { ...leg, ...(came ? { received: came } : {}), state: isShort ? "held" : isThere ? "done" : "moving" };
      }
      case "refunded":
        return { ...leg, ...(status.refunded === null ? {} : { refunded: amount(status.refunded, leg.out.scale) }), state: "returned" };
      case "processing":
      case "seen":
        return { ...leg, state: "moving" };
      default: {
        // 1Click has not seen the money, or says it failed. Only the chain it leaves from can say whether it left.
        const fate = await this.fateOf(leg, me);
        if (fate === "ran") return { ...leg, state: status.stage === "failed" || status.stage === "short" ? "held" : "moving" };
        // Two have to say so: the chain that it never ran, and 1Click that no money came. A word nobody here knows says neither.
        return fate === "dead" && (status.stage === "waiting" || status.stage === "failed") ? { ...leg, state: "neverLeft" } : leg;
      }
    }
  }

  /** GRAM sent to somebody. Done when it is there, returned when their contract sent it back. */
  private async paymentNow(leg: Leg, me: Account): Promise<Leg> {
    const { center, clock } = this.parts;
    const fate = await tonFate(center, clock, me.ton.address, leg).catch(() => null);
    switch (fate?.kind) {
      case "left": {
        const there = await center.arrival(fate.hash).catch(() => null);
        const left = { ...leg, paidOutAs: [fate.hash] };
        if (!there) return { ...left, state: "moving" };
        if (there.returned !== null) return { ...left, state: "returned", refunded: amount(there.returned, gramDecimals) };
        return { ...left, state: "done", received: leg.out };
      }
      case "dead":
        return { ...leg, state: "neverLeft" };
      case "seen":
        return { ...leg, state: "moving" };
      default:
        await this.sendAgain(leg);
        return leg;
    }
  }

  /** Signed and written down, and the app died before it was handed over. The same bytes may still go, for as long as they live. */
  private async sendAgain(leg: Leg): Promise<void> {
    if (leg.state === "checking" && leg.ton && this.parts.clock.now() < leg.ton.until * 1000) await this.parts.center.send(leg.ton.boc).catch(() => undefined);
  }

  private async fateOf(leg: Leg, me: Account): Promise<"ran" | "dead" | "unknown"> {
    if (!leg.ton) return this.nonceFate(leg, me);
    const fate = await tonFate(this.parts.center, this.parts.clock, me.ton.address, leg).catch(() => null);
    if (fate?.kind === "left" || fate?.kind === "seen") return "ran";
    if (fate?.kind === "dead") return "dead";
    await this.sendAgain(leg);
    return "unknown";
  }

  /**
   * Whether a transfer signed for NEAR Intents ran, and whether it still can. Dead takes four facts about one final block:
   * it is past the deadline, the nonce is unused there, its salt is still accepted, and the nonce's own life is not over.
   * The last two are what make "unused" mean it never ran, because intents.near forgets old nonces.
   */
  private async nonceFate(leg: Leg, me: Account): Promise<"ran" | "dead" | "unknown"> {
    const { ledger, clock } = this.parts, nonce = Nonce.read(leg.nonce), past = leg.deadline + deadlineMargin;
    if (!nonce) return "unknown";
    try {
      const block = await ledger.rpc.finalBlock();
      if (await ledger.hasRun(nonce, me.id, block.hash)) return "ran";
      const isOver = block.time > past && clock.now() > past && block.time < nonce.deadline;
      return isOver && (await ledger.accepts(nonce.salt, block.hash)) ? "dead" : "unknown";
    } catch {
      return "unknown";
    }
  }

  private async nearState(move: Move): Promise<State> {
    const { rpc } = this.parts.ledger, { account } = move, { bytes, hash, nonce, lastBlock } = move.transaction!, brought = move.out.amount.units;
    const outcome = async (ask: () => Promise<Json>) => {
      try {
        return outcomeOf(await ask(), brought);
      } catch {
        return null;
      }
    };
    // The same bytes again are the same transaction, so this both sends it and asks about it.
    const said = (await outcome(() => rpc.send(bytes))) ?? (await outcome(() => rpc.transaction(hash, account)));
    if (said) return said;
    try {
      if ((await rpc.finalBlock()).height <= lastBlock) return "checking";
      // No block will take it any more. A key that has not reached its nonce means none ever did.
      if ((await rpc.nonce(account, nearText(hex.decode(account)))) < BigInt(nonce)) return "neverLeft";
      // Something used that nonce, perhaps the same words in another wallet, and no node remembers what. If the NEAR is
      // still here it was not this.
      return (await stillHolds(brought, rpc, account)) ? "neverLeft" : "done";
    } catch {
      return "checking";
    }
  }

  // Shared reads

  /**
   * 1Click's list, at most a minute old. It takes longer to come than a price, so for a price that is only looked at (`isLook`) one of the last hour
   * will do, and the new one comes behind it, in time for the yes.
   */
  private async tokens(isLook = false): Promise<Token[]> {
    const { clock } = this.parts, last = this.tokenList, age = last ? since(last.read, clock) : Infinity;
    if (last && age < minutes(1)) return last.tokens;
    const fresh = (this.listing ??= this.list().finally(() => (this.listing = null)));
    if (!last || !isLook || age > hours(1)) return fresh;
    fresh.catch(() => undefined);
    return last.tokens;
  }

  private async list(): Promise<Token[]> {
    const tokens = await this.parts.oneClick.tokens();
    this.tokenList = { tokens, read: moment(this.parts.clock) };
    return tokens;
  }
}

/** The assets behind one row: a coin's own, or the one thing the app does not offer. */
const assetsOf = (row: string): string[] => coinNamed(row)?.assets.filter((asset) => !asset.native).map((asset) => asset.id) ?? [row];

/** By value, whatever the order of the fields. */
export function isSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].every((name) => isSame((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]));
}
