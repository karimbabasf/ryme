import { type ReactNode, useEffect, useState } from "react";
import { isZero, toNumber } from "../../../amount";
import type { Coin } from "../../../wallet";
import { useApp, useCoin, useHasSnapshot } from "../../context";
import { amountOf, dollarsAndCents, exactOf, floorCents, ratePercent } from "../../format";
import { glide } from "../../glide";
import { Approve } from "../../kit/Approve";
import { Button } from "../../kit/Button";
import { CoinIcon } from "../../kit/CoinIcon";
import { Icon } from "../../kit/Icon";
import { Spinner } from "../../kit/Spinner";
import { WayOnButton } from "../../kit/wayOn";
import { offered } from "../../model";
import { useStore } from "../../store";
import type { SwapModel } from "../../swap/model";
import { isAboutAmount, sentence, unreadNote } from "../../words";
import type { AgentModel } from "../model";
import { MoveProgress } from "./MoveProgress";
import { AmountRow, CardActions, CardBox, CardFact, CardNote, Closed, CoinBones, CoinChoices, Fold, said, SaidAmount, Stage } from "./parts";
import type { SwapCardModel } from "./swap";
import { intl, t } from "../../i18n";

/** Keeps a card that moves money awake while it is on the page, and only then. */
export function useCard(card: SwapCardModel | { see: (isLast: boolean) => void; leave: () => void }, isLast: boolean): void {
  useEffect(() => {
    card.see(isLast);
  }, [card, isLast]);
  useEffect(() => () => card.leave(), [card]);
}

/** Two coins, one fee, one yes. The amount is typed in place, and the price keeps itself fresh. */
export function SwapCard({ card, agent, isLast }: { card: SwapCardModel; agent: AgentModel; isLast: boolean }) {
  const { model } = useApp();
  // It waits for the first numbers, and not for every new price.
  const isRead = useHasSnapshot();
  const { move, isDeclined } = useStore(card, (s) => s);
  useEffect(() => {
    if (isRead) card.prepare(model);
  }, [card, model, isRead]);
  useCard(card, isLast);
  const { tracked } = card;
  if (card.isClosed) return <CardFrame card={card} name="closed"><Closed card={{ kind: "swap", draft: card.draft }} text={t("A newer card took its place.")} id="card-replaced" /></CardFrame>;
  if (tracked) return <CardFrame card={card} name="progress"><MoveProgress move={tracked} again={isLast ? () => card.again() : undefined} /></CardFrame>;
  if (isDeclined) return <CardFrame card={card} name="closed"><Closed card={{ kind: "swap", draft: card.draft }} /></CardFrame>;
  if (card.isUnknown) return <CardFrame card={card} name="form"><CardNote look="ink" id="card-trouble">{t("Your money has not moved. This wallet doesn't have one of these coins.")}</CardNote></CardFrame>;
  if (!move) return <CardFrame card={card} name="form"><CoinBones /><CoinBones /></CardFrame>;
  return <CardFrame card={card} name="form" id="swap-card"><Form card={card} swap={move} agent={agent} /></CardFrame>;
}

/** The card stays while what is in it changes, or the page is empty for a moment. */
export const CardFrame = ({ card, name, id, children }: { card: { id: string }; name: string; id?: string; children: ReactNode }) => (
  <CardBox card={card.id} id={id}>
    <Stage name={name}>{children}</Stage>
  </CardBox>
);

function Form({ card, swap, agent }: { card: SwapCardModel; swap: SwapModel; agent: AgentModel }) {
  const { model } = useApp();
  const editing = useStore(agent, (s) => s.editing?.card === card.id);
  const [isPicking, setPicking] = useState(false);
  // Drawn again for a price of one of its two coins, and not for those of the others.
  const { to: toId, text, pay } = swap.state, from = useCoin(swap.from) ?? swap.coin, to = useCoin(toId);
  return (
    <div className="talk-form">
      <div className="talk-pair">
        <div className="talk-pair-rows">
          <AmountRow card={card.id} agent={agent} coin={from} text={text} pay={pay} isOver={swap.state.problem?.kind === "notEnough"} type={(raw) => card.type(raw)} take={(share) => card.percent(share)} />
          {to && <GetRow card={card} swap={swap} coin={to} isPicking={isPicking} change={card.picksCoin ? () => glide(() => setPicking(!isPicking)) : undefined} />}
        </div>
        {to && (
          <button type="button" className="round talk-round" aria-label={t("Swap the other way")} disabled={!card.canFlip(to)} data-testid="card-flip" onClick={() => card.flip()}>
            <Icon name="swap" size={18} />
          </button>
        )}
      </div>
      {(!to || isPicking) && (
        <CoinChoices
          prompt={t("Which coin do you want to get?")} coins={offered(model.read).filter(({ id }) => id !== from.id)} picked={to?.id}
          pick={(id) => {
            card.pick(id);
            if (isPicking) glide(() => setPicking(false));
          }}
        />
      )}
      {to && <Middle card={card} swap={swap} from={from} to={to} />}
      <CardActions canDecline={!card.isUnderWay} decline={() => card.decline()}>
        <Yes card={card} swap={swap} from={from} isEditing={editing} />
      </CardActions>
    </div>
  );
}

/** What comes in. It dims while the next price is on its way. */
function GetRow({ card, swap, coin, isPicking, change }: { card: SwapCardModel; swap: SwapModel; coin: Coin; isPicking: boolean; change?: () => void }) {
  const { quote, isQuoting } = swap.state, { isOld } = card.state, look = !quote || isQuoting ? "off" : isOld ? "dim" : undefined;
  return (
    <div className="talk-row talk-get">
      <span className="talk-coin"><CoinIcon coin={coin} /></span>
      <SaidAmount coin={coin} value={quote?.get ?? { units: 0n, scale: 0 }} look={look} id="card-get" />
      {change && (
        <button type="button" className="talk-turn" aria-label={t("Pick another coin")} aria-expanded={isPicking} data-testid="card-coin" onClick={change}>
          <Icon name="chevronDown" size={14} />
        </button>
      )}
      <span className="talk-aside">{isQuoting ? <Spinner size={14} /> : isOld ? t("Old price") : null}</span>
    </div>
  );
}

function Middle({ card, swap, from, to }: { card: SwapCardModel; swap: SwapModel; from: Coin; to: Coin }) {
  const { face } = useApp();
  const [showsMore, setShowsMore] = useState(false);
  const { problem, moved, pay, quote, unread } = swap.state;
  if (isZero(from.balance)) return <CardNote look="ink">{t("You have no {coin} yet.", { coin: from.symbol })}</CardNote>;
  if (unread) return <CardNote look="bad" isAlert>{unreadNote(unread)}</CardNote>;
  if (problem?.kind === "notEnough") return <CardNote look="bad" isAlert>{t("You only have {amount}.", { amount: exactOf(from, problem.have) })}</CardNote>;
  if (problem?.kind === "needsFee") return <CardNote look="bad" isAlert>{t("Keep {amount} for the fee.", { amount: amountOf(from, problem.keep) })}</CardNote>;
  if (problem?.kind === "belowMinimum") return <CardNote look="bad" isAlert>{problem.minimum ? t("Smallest is {amount}.", { amount: amountOf(from, problem.minimum) }) : t("That is too small to swap.")}</CardNote>;
  if (problem) return <CardNote look="ink" id="card-trouble" isAlert>{sentence(problem, face, swap.state.hasTried)}</CardNote>;
  if (moved) return <CardNote look="ink" id="card-trouble" isAlert>{t("Your money has not moved. The price got worse: it was {amount}.", { amount: said(to, moved.get) })}</CardNote>;
  if (isZero(pay)) return null;
  const { fee = null, share = null, shareRate = null } = quote ?? {};
  const title = !quote ? (card.isWaiting ? t("No price yet") : t("Getting a price")) : fee === null ? t("Fee unknown") : feeLine(fee);
  return (
    <Fold title={title} id="card-more" isOpen={showsMore} setOpen={setShowsMore}>
      <dl className="talk-facts">
        {quote && share !== null && share > 0 && (
          <>
            <CardFact name={shareRate ? t("Ryme's fee, {rate}", { rate: ratePercent(shareRate) }) : t("Ryme's fee")}>{dollarsAndCents(share)}</CardFact>
            <CardFact name={t("Swap service")}>{fee === null ? t("Unknown") : dollarsAndCents(Math.max(0, fee - share))}</CardFact>
          </>
        )}
        {quote && said(to, quote.get) !== exactOf(to, quote.get) && <CardFact name={t("You'll get")}>{exactOf(to, quote.get)}</CardFact>}
        <CardFact name={t("You'll get at least")}>{quote ? amountOf(to, quote.minimum) : "0"}</CardFact>
        <CardFact name={t("Rate")}>{quote ? `1 ${from.symbol} = ${rate(toNumber(quote.get) / toNumber(quote.request.pay))} ${to.symbol}` : "0"}</CardFact>
        <CardFact name={t("Price may slip")}>{ratePercent(swap.state.slippage)}</CardFact>
      </dl>
    </Fold>
  );
}

/** "Fee $0.12", "Fee under $0.01, on top". A string is an amount of a coin, written already. */
export function feeLine(value: number | string, isOnTop = false): string {
  if (typeof value === "number" && value > 0 && floorCents(value) === 0) {
    const amount = dollarsAndCents(0.01);
    return isOnTop ? t("Fee under {amount}, on top", { amount }) : t("Fee under {amount}", { amount });
  }
  const fee = typeof value === "number" ? dollarsAndCents(value) : value;
  return isOnTop ? t("Fee {fee}, on top", { fee }) : t("Fee {fee}", { fee });
}
const rates = new Map<string, Intl.NumberFormat>();
const rate = (value: number): string => {
  const key = `${intl()} ${value >= 1000 ? 6 : 4}`;
  let format = rates.get(key);
  if (!format) rates.set(key, (format = new Intl.NumberFormat(intl(), { maximumSignificantDigits: value >= 1000 ? 6 : 4 })));
  return format.format(value);
};

function Yes({ card, swap, from, isEditing }: { card: SwapCardModel; swap: SwapModel; from: Coin; isEditing: boolean }) {
  const { model } = useApp();
  const { problem, pay, to, moved, quote } = swap.state;
  if (isZero(from.balance) && !card.isUnderWay) return <Button isSmall onClick={() => model.go({ at: "receive", coin: from.id })}>{t("Receive {coin}", { coin: from.symbol })}</Button>;
  if (problem && !isAboutAmount(problem)) {
    return <WayOnButton isSmall id="card-renew" problem={problem} hasLooked={card.hasLooked} again={() => card.renew()} seeActivity={() => ((card.hasLooked = true), model.turn("activity"))} />;
  }
  if (card.isWaiting) return <Button isSmall onClick={() => card.renew()} id="card-renew">{t("Get a new price")}</Button>;
  if (isZero(pay) && !isEditing) return <Button look="white" isSmall onClick={(event) => openField(event.currentTarget, "amount")} id="card-next">{t("Enter an amount")}</Button>;
  const title = isZero(pay) ? t("Enter an amount") : !to ? t("Pick a coin") : problem?.kind === "notEnough" ? t("Not enough {coin}", { coin: from.symbol }) : problem?.kind === "needsFee" ? t("Leave some for the fee") : problem ? t("Too small to swap") : moved ? t("Swap at this price") : t("button|Swap");
  return (
    <Approve
      isSmall id="card-approve" approving={swap.approving} verb={title} going={t("Swapping")} first={t("Getting the final price")} waitsFor={card.isReady || card.isUnderWay ? null : title} purpose={t("Enter your wallet password to swap {amount}.", { amount: exactOf(from, quote?.request.pay ?? pay) })}
      submit={(approval) => ((document.activeElement as HTMLElement | null)?.blur(), card.approve(approval))}
    />
  );
}

/** At once, or a phone does not bring up its keyboard. */
export const openField = (inCard: Element, id: string): void => inCard.closest("[data-card]")?.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.focus();
