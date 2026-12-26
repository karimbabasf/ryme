import { type RefObject, useEffect, useRef, useState } from "react";
import { compare, isZero, toNumber } from "../../../amount";
import type { Activity, Coin, Network } from "../../../wallet";
import { useApp, useCoin, useHasSnapshot, useWallet } from "../../context";
import { amountOf, coins as written, exactOf } from "../../format";
import { glide } from "../../glide";
import { t, tn, tp } from "../../i18n";
import { Address } from "../../kit/Address";
import { Approve } from "../../kit/Approve";
import { Button } from "../../kit/Button";
import { Icon } from "../../kit/Icon";
import { NetworkMark } from "../../kit/NetworkMark";
import { WayOnButton } from "../../kit/wayOn";
import { held } from "../../model";
import { revealing } from "../../motion";
import type { SendModel } from "../../send/model";
import { canScan, scan } from "../../shell";
import { useStore } from "../../store";
import { isAboutAddress, isAboutAmount, reason, sentence, unreadNote } from "../../words";
import type { AgentModel } from "../model";
import { useLimits } from "../useAgent";
import { when } from "../when";
import { MoveProgress } from "./MoveProgress";
import { AmountRow, Bone, CardActions, CardChoice, CardFact, CardNote, Closed, CoinBones, CoinChoices, Fold, NetworkName, shortened, useEditing } from "./parts";
import { type Offer, offersFor, type SendCardModel, sendsTo } from "./send";
import { CardFrame, feeLine, openField, useCard } from "./SwapCard";

/** How much, and to whom. What they said stands there, what is missing is one question at a time, and the whole address is always in sight: it is the one thing that can't be taken back. */
export function SendCard({ card, agent, isLast }: { card: SendCardModel; agent: AgentModel; isLast: boolean }) {
  const { model } = useApp();
  // It waits for the first numbers, and not for every new price.
  const isRead = useHasSnapshot(), history = useWallet((s) => s.history), { onlyKnownPeople } = useLimits(agent);
  const { isDeclined } = useStore(card, (s) => s);
  useEffect(() => card.know(history, onlyKnownPeople), [card, history, onlyKnownPeople]);
  useEffect(() => {
    if (isRead) card.prepare(model);
  }, [card, model, isRead]);
  useCard(card, isLast);
  const closed = { kind: "send", draft: card.draft } as const, { tracked } = card;
  if (card.isClosed) return <CardFrame card={card} name="closed"><Closed card={closed} text={t("A newer card took its place.")} id="card-replaced" /></CardFrame>;
  if (tracked) return <CardFrame card={card} name="progress"><MoveProgress move={tracked} again={isLast ? () => card.again() : undefined} /></CardFrame>;
  if (isDeclined) return <CardFrame card={card} name="closed"><Closed card={closed} /></CardFrame>;
  if (!card.isPrepared) return <CardFrame card={card} name="form"><CoinBones /><Bone height={36} /></CardFrame>;
  return <CardFrame card={card} name="form" id="send-card"><Form card={card} agent={agent} history={history} /></CardFrame>;
}

/** A list that is open to change what is there already. One that is missing opens its list by itself. */
type Picking = "coin" | "network" | null;

function Form({ card, agent, history }: { card: SendCardModel; agent: AgentModel; history: readonly Activity[] | null }) {
  const { model } = useApp();
  const editing = useStore(agent, (s) => s.editing?.card === card.id);
  const [picking, setPicking] = useState<Picking>(null);
  const { draft, move: send } = card, coin = send?.coin;
  // Drawn again for a price of the coin it sends, and not for those of the others.
  useCoin(coin?.id);
  /** What they hold and can send, to this address if there is one. */
  const places = draft.address ? model.service.networksFor(draft.address) : draft.network && [draft.network], own = held(model.read);
  const coins = own.filter((one) => one.isOffered && one.networks.some((network) => network.canSend && (!places || places.some(({ id }) => id === network.id))));
  const open = (list: Picking) => {
    (document.activeElement as HTMLElement | null)?.blur();
    glide(() => setPicking(picking === list ? null : list));
  };
  const pick = (id: string) => {
    card.pick(id);
    if (picking) glide(() => setPicking(null));
  };
  return (
    <div className="talk-form">
      {send && coin ? (
        <>
          <AmountRow
            card={card.id} agent={agent} coin={coin} text={send.state.text} pay={send.state.pay} isOver={compare(send.state.pay, coin.balance) > 0} isPicking={picking === "coin"}
            type={(raw) => card.typeAmount(raw)} take={(share) => card.percent(share)} change={() => open("coin")}
          />
          {picking === "coin" ? (
            <CoinChoices prompt={t("Which coin do you want to send?")} coins={coins} picked={coin.id} pick={pick} />
          ) : (
            <To card={card} agent={agent} send={send} coin={coin} history={history} isPicking={picking === "network"} change={() => open("network")} picked={() => setPicking(null)} />
          )}
          {!picking && <Middle card={card} send={send} coin={coin} />}
        </>
      ) : (
        <>
          {coins.length === 0 ? (
            <CardNote look="ink" id="card-no-coins">{own.length === 0 ? t("You have no coins to send yet.") : t("None of your coins can go there.")}</CardNote>
          ) : (
            <CoinChoices prompt={draft.amount ? t("{amount} of which coin?", { amount: written(draft.amount) }) : t("Which coin do you want to send?")} coins={coins} pick={pick} />
          )}
          {draft.address && <Lines address={draft.address} network={draft.network} />}
        </>
      )}
      <CardActions canDecline={!card.isUnderWay} decline={() => card.decline()}>
        <Yes card={card} coin={coin} picking={picking} isEditing={editing} hasLookedBack={history !== null} isEmpty={own.length === 0} />
      </CardActions>
    </div>
  );
}

/** Who gets it and over which network: what is there, and under it the first of the two that is not. */
function To({ card, agent, send, coin, history, isPicking, change, picked }: { card: SendCardModel; agent: AgentModel; send: SendModel; coin: Coin; history: readonly Activity[] | null; isPicking: boolean; change: () => void; picked: () => void }) {
  const { model, face } = useApp();
  const [isTyping, setTyping] = useState(false);
  const { address, network, comment } = send.state, { draft } = card, choices = send.choices();
  /** Whole, and nobody is typing in it any more. */
  const isRead = card.isRead && !isTyping;
  const offers = address ? [] : offersFor(draft, coin, history ?? [], card.isOnlyKnown, (one) => model.service.networksFor(one));
  const before = sendsTo(history ?? [], address), note = card.note((problem) => reason(problem, face)) ?? (card.isAllowed || !address ? null : onlyPaid());
  return (
    <div className="talk-to">
      {isRead ? (
        <Lines address={address} network={network} isPicking={isPicking} change={choices.length > 1 && network ? change : undefined} clear={() => glide(() => card.type(""))} />
      ) : (
        <>
          <ToHeader network={draft.network} />
          <Entry card={card} agent={agent} address={address} offers={offers} setTyping={setTyping} />
        </>
      )}
      {note ? (
        <CardNote look="ink" id="card-address-note" isAlert>{note}</CardNote>
      ) : card.isOnlyKnown && !address ? (
        <CardNote id="card-address-note">{offers.length === 0 ? t("Your settings allow only people you've paid before. Nobody yet can get {coin}.", { coin: coin.symbol }) : onlyPaid()}</CardNote>
      ) : isRead && (!network || isPicking) ? (
        <NetworkChoices networks={choices} picked={network} used={before} pick={(next) => (card.pickNetwork(next), glide(picked))} />
      ) : isRead && history && before.length === 0 ? (
        <CardNote look="ink" id="card-final">{t("First time sending here. A send can't be undone. Is the address right?")}</CardNote>
      ) : isRead && history ? (
        <CardNote id="card-known">{t("A send can't be undone.")}</CardNote>
      ) : null}
      {isRead && network?.takesComment && (
        <label className="talk-comment">
          <input type="text" value={comment} placeholder={t("Comment, if they gave you one")} aria-label={t("Comment, if they gave you one")} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" data-testid="card-comment" onChange={(event) => send.write(event.target.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
        </label>
      )}
    </div>
  );
}

const onlyPaid = () => t("Your settings allow only people you've paid before.");

/** "To", and the network on the other side of the line. It opens the list where there is another one to pick. */
function ToHeader({ network, isPicking = false, change }: { network: Network | null; isPicking?: boolean; change?: () => void }) {
  return (
    <div className="talk-to-head">
      <span>{t("To")}</span>
      {network && change ? (
        <button type="button" className="talk-network-turn" aria-label={t("On {network}. Pick another network", { network: network.name })} aria-expanded={isPicking} data-testid="card-network" onClick={change}>
          {tn("on {network}", { network: <NetworkName network={network} /> })}
          <Icon name="chevronDown" size={14} />
        </button>
      ) : (
        network && <span className="talk-network-turn" data-testid="card-network">{tn("on {network}", { network: <NetworkName network={network} /> })}</span>
      )}
    </div>
  );
}

/** The whole address in groups of four. Scam addresses copy the ends, so no part of it stands out. */
function Lines({ address, network, isPicking, change, clear }: { address: string; network: Network | null; isPicking?: boolean; change?: () => void; clear?: () => void }) {
  return (
    <div className="talk-lines">
      <ToHeader network={network} isPicking={isPicking} change={change} />
      <div className="talk-address">
        <Address text={address} id="card-address" />
        {clear && <Tool name="close" label={t("Clear the address")} id="card-clear" run={clear} />}
      </div>
    </div>
  );
}

const Tool = ({ name, label, id, run, isGrey = false }: { name: "close" | "paste" | "scan"; label: string; id: string; run: () => void; isGrey?: boolean }) => (
  <button type="button" className={isGrey ? "talk-tool grey" : "talk-tool"} aria-label={label} data-testid={id} data-keeps-keyboard="" onMouseDown={(event) => event.preventDefault()} onClick={run}>
    <Icon name={name} size={name === "close" ? 14 : 16} />
  </button>
);

/** A place to paste, scan or type an address, and the ones that are known, to tap. None of them is picked for anybody. */
function Entry({ card, agent, address, offers, setTyping }: { card: SendCardModel; agent: AgentModel; address: string; offers: readonly Offer[]; setTyping: (isTyping: boolean) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const take = (text: string) => {
    glide(() => {
      card.type(text);
      setTyping(false);
    });
    field.current?.blur();
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) take(text);
    } catch {
      /* Not every Telegram lets a page read the clipboard. Then the person pastes into the field. */
      field.current?.focus();
    }
  };
  return (
    <div className="talk-entry">
      {!card.isOnlyKnown && (
        <div className="talk-entry-field">
          <EntryField field={field} card={card} agent={agent} address={address} take={take} setTyping={setTyping} />
          {address ? (
            <Tool isGrey name="close" label={t("Clear the address")} id="card-clear" run={() => card.type("")} />
          ) : (
            <>
              <Tool isGrey name="paste" label={t("Paste an address")} id="card-paste" run={() => void paste()} />
              {canScan() && <Tool isGrey name="scan" label={t("Scan a code")} id="card-scan" run={() => scan(t("Point at the address"), (text) => (take(text), true))} />}
            </>
          )}
        </div>
      )}
      {offers.map(({ address, last }) => (
        <CardChoice key={address} title={shortened(address)} note={last ? <Sent move={last} /> : t("From this chat")} isMono id={`card-offer-${address.slice(0, 6)}`} pick={() => take(address)} />
      ))}
    </div>
  );
}

function EntryField({ field, card, agent, address, take, setTyping }: { field: RefObject<HTMLTextAreaElement | null>; card: SendCardModel; agent: AgentModel; address: string; take: (text: string) => void; setTyping: (isTyping: boolean) => void }) {
  useEditing(agent, card.id, field, null);
  return (
    <textarea
      ref={field} rows={address.length > 26 ? 2 : 1} placeholder={t("Paste or type an address")} aria-label={t("Address to send to")} value={address} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done" data-testid="card-to"
      onFocus={() => setTyping(true)}
      onBlur={() => glide(() => setTyping(false))}
      // What was pasted whole puts the keyboard away.
      onChange={({ target: { value } }) => (value.length > address.length + 8 && card.move?.state.address !== value ? take(value) : card.type(value))}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
}

/** "Sent 40 USDC yesterday". */
function Sent({ move: { what, date } }: { move: Activity }) {
  const { model } = useApp(), coin = what.kind === "sent" ? model.coin(what.coin) : undefined;
  return what.kind === "sent" && coin ? <>{t("Sent {amount} {when}", { amount: `${written(what.amount)} ${coin.symbol}`, when: when(date.getTime()) })}</> : null;
}

/** The networks this address can be reached over. The one it was paid over before is marked, and never chosen. */
function NetworkChoices({ networks, picked, used, pick }: { networks: readonly Network[]; picked: Network | null; used: readonly Activity[]; pick: (network: Network) => void }) {
  const before = new Set(used.flatMap(({ what }) => (what.kind === "sent" ? [what.network.id] : [])));
  return (
    <div className="talk-choices" data-testid="card-networks" data-enter="fade" data-enter-wait={revealing} data-leave="quick">
      <CardNote look="ink">{t("Which network do they use?")}</CardNote>
      {networks.map((network) => (
        <CardChoice key={network.id} title={network.name} note={before.has(network.id) ? t("Used before") : null} isPicked={network.id === picked?.id} id={`card-network-${network.id}`} pick={() => pick(network)} symbol={<NetworkMark network={network} />} />
      ))}
    </div>
  );
}

/** The fee, or what is in the way. */
function Middle({ card, send, coin }: { card: SendCardModel; send: SendModel; coin: Coin }) {
  const { face } = useApp();
  const [showsMore, setShowsMore] = useState(false);
  const { pay, problem, quote, isNew, unread } = send.state;
  if (isZero(coin.balance)) return <CardNote look="ink">{t("You have no {coin} yet.", { coin: coin.symbol })}</CardNote>;
  if (unread) return <CardNote look="bad" isAlert>{unreadNote(unread)}</CardNote>;
  if (compare(pay, coin.balance) > 0) return <CardNote look="bad" isAlert>{t("You only have {amount}.", { amount: exactOf(coin, coin.balance) })}</CardNote>;
  if (problem?.kind === "needsFee") return <CardNote look="bad" isAlert>{t("Keep {amount} for the fee.", { amount: amountOf(coin, problem.keep) })}</CardNote>;
  if (problem?.kind === "belowMinimum") return <CardNote look="bad" isAlert>{problem.minimum ? t("Smallest is {amount}.", { amount: amountOf(coin, problem.minimum) }) : t("That is too small to send.")}</CardNote>;
  if (problem && !isAboutAddress(problem)) return <CardNote look="ink" id="card-trouble" isAlert>{sentence(problem, face, send.state.hasTried)}</CardNote>;
  if (!card.request) return null;
  const isOnTop = quote !== null && compare(quote.arrives, quote.request.amount) >= 0 && !isZero(quote.fee);
  const title = !quote ? (card.isWaiting ? t("No fee yet") : t("Getting the fee")) : feeLine(coin.price === null ? amountOf(coin, quote.fee) : coin.price * toNumber(quote.fee), isOnTop);
  return (
    <>
      {isNew && <CardNote look="ink" id="card-trouble" isAlert>{t("Your money has not moved. The price got worse, so here is the new one.")}</CardNote>}
      <Fold title={title} id="card-more" isOpen={showsMore} setOpen={setShowsMore}>
        {quote && (
          <dl className="talk-facts">
            <CardFact name={t("They get")}>{amountOf(coin, quote.arrives)}</CardFact>
            {amountOf(coin, quote.minimum) !== amountOf(coin, quote.arrives) && <CardFact name={t("They get at least")}>{amountOf(coin, quote.minimum)}</CardFact>}
          </dl>
        )}
        {quote && quote.payments > 1 && <CardNote>{tp(quote.payments, { one: "It goes as {count} payment, and one that can't get through comes back to you.", other: "It goes as {count} payments, and one that can't get through comes back to you." })}</CardNote>}
      </Fold>
    </>
  );
}

/** Their answer. The button says the next thing to do, from the top of the card. */
function Yes({ card, coin, picking, isEditing, hasLookedBack, isEmpty }: { card: SendCardModel; coin: Coin | undefined; picking: Picking; isEditing: boolean; hasLookedBack: boolean; isEmpty: boolean }) {
  const { model } = useApp();
  const { move: send, problem } = card;
  if (!send || !coin) {
    if (isEmpty) return <Button isSmall onClick={() => model.go({ at: "receive", coin: null })} id="card-receive">{t("button|Receive")}</Button>;
    return <Button isSmall isDisabled id="card-approve">{t("Pick a coin")}</Button>;
  }
  if (isZero(coin.balance) && !card.isUnderWay) return <Button isSmall onClick={() => model.go({ at: "receive", coin: coin.id })}>{t("Receive {coin}", { coin: coin.symbol })}</Button>;
  if (card.request && problem && !isAboutAmount(problem) && !isAboutAddress(problem)) {
    return <WayOnButton isSmall id="card-renew" problem={problem} hasLooked={card.hasLooked} again={() => card.renew()} seeActivity={() => ((card.hasLooked = true), model.turn("activity"))} />;
  }
  if (card.isWaiting) return <Button isSmall onClick={() => card.renew()} id="card-renew">{t("Get a new price")}</Button>;
  const title = titleOf(card, send, coin, picking), field = picking || isEditing ? null : isZero(send.state.pay) ? "amount" : !send.state.address && !card.isOnlyKnown ? "card-to" : null;
  // White until all of it is there. An empty amount is a small thing to hit, and this is not.
  if (field) return <Button look="white" isSmall onClick={(event) => openField(event.currentTarget, field)} id="card-next">{title}</Button>;
  // Only with all of it in sight: an open list hides the address, and whether this phone has sent there before has to be known to be said.
  const isReady = card.isReady && !picking && hasLookedBack;
  return (
    <Approve
      isSmall id="card-approve" approving={send.approving} verb={title} going={t("Sending")} first={t("Getting the final fee")} waitsFor={isReady || card.isUnderWay ? null : title} purpose={t("Enter your wallet password to send {amount}.", { amount: exactOf(coin, send.state.pay) })}
      submit={(approval) => ((document.activeElement as HTMLElement | null)?.blur(), card.approve(approval))}
    />
  );
}

function titleOf(card: SendCardModel, send: SendModel, coin: Coin, picking: Picking): string {
  const { pay, problem, address, network } = send.state;
  if (picking === "coin") return t("Pick a coin");
  if (picking === "network") return t("Pick a network");
  if (isZero(pay)) return t("Enter an amount");
  if (compare(pay, coin.balance) > 0) return t("Not enough {coin}", { coin: coin.symbol });
  if (problem?.kind === "needsFee") return t("Leave some for the fee");
  if (problem?.kind === "belowMinimum") return t("Too small to send");
  if (!address) return t("Add an address");
  if (!card.isRead || send.choices().length === 0 || !card.isAllowed || isAboutAddress(problem)) return t("Check the address");
  return network ? t("button|Send") : t("Pick a network");
}
