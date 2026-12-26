import { useEffect, useState } from "react";
import { isZero } from "../../../amount";
import type { Coin, Deposit } from "../../../wallet";
import { useApp, useHasSnapshot, useWallet } from "../../context";
import { amountOf, dayAndTime, exactOf } from "../../format";
import { glide } from "../../glide";
import { t } from "../../i18n";
import { Address } from "../../kit/Address";
import { Button } from "../../kit/Button";
import { CoinIcon } from "../../kit/CoinIcon";
import { Cubes } from "../../kit/Cubes";
import { Icon } from "../../kit/Icon";
import { NetworkMark } from "../../kit/NetworkMark";
import { QRCode } from "../../kit/QRCode";
import { useCopied } from "../../kit/useCopied";
import { networkHelp, placeOf, shareText, staysHere, swapsOnly } from "../../receive/words";
import { useStore } from "../../store";
import { stopsReceive } from "../../outages";
import { isOver, noWayIn, reason, story } from "../../words";
import { MoveProgress } from "./MoveProgress";
import { CardBox, CardChoice, CardFact, CardNote, CoinBones, Fold, shortened, Stage } from "./parts";
import type { ReceiveCardModel } from "./receive";

/** QR, address, copy and share. It says when something was found, and when it is there. */
export function ReceiveCard({ card, id, isLast }: { card: ReceiveCardModel; id: string; isLast: boolean }) {
  const { model } = useApp();
  // It shows no price, so only the first numbers draw it again.
  const isRead = useHasSnapshot(), coin = isRead ? model.coin(card.coin) : undefined;
  const { arrival, load, network } = useStore(card, (s) => s);
  useEffect(() => {
    if (isRead) card.see(model);
    return () => card.leave();
  }, [card, model, isRead]);
  if (!coin) return <CardBox card={id} id="receive-card">{isRead ? <CardNote look="ink">{t("This wallet can't receive that coin.")}</CardNote> : <CoinBones />}</CardBox>;
  const renew = <Button look="white" isSmall onClick={() => card.renew()} id="card-renew">{t("Get a new address")}</Button>;
  if (arrival && arrival.status.kind !== "short") {
    return (
      <CardBox card={id}>
        <Stage name="progress">
          <MoveProgress move={arrival} />
          {isOver(arrival) && isLast && renew}
        </Stage>
      </CardBox>
    );
  }
  return (
    <CardBox card={id} id="receive-card" gap={8}>
      <Form card={card} coin={coin} key={`${load.kind === "resting"} ${network?.id}`} renew={renew} />
    </CardBox>
  );
}

function Form({ card, coin, renew }: { card: ReceiveCardModel; coin: Coin; renew: React.ReactNode }) {
  const { face } = useApp();
  const [isPicking, setPicking] = useState(false);
  const { network, load } = card.state, { deposit } = card, isResting = load.kind === "resting", canChange = coin.networks.length > 1;
  const isGone = deposit?.life.kind === "once" && deposit.life.until.getTime() <= Date.now();
  const isPaused = stopsReceive(useWallet((s) => s.outages), coin, network) !== null;
  return (
    <>
      <div className="talk-row">
        <span className="talk-coin"><CoinIcon coin={coin} /></span>
        <span className="talk-title">{t("Receive {coin}", { coin: coin.symbol })}</span>
        {network && !isResting && (
          <button type="button" className="talk-capsule" aria-label={t("Network, {network}", { network: network.name })} aria-expanded={isPicking} disabled={!canChange} data-testid="card-network" onClick={() => glide(() => setPicking(!isPicking))}>
            <NetworkMark network={network} />
            {network.name}
            {canChange && <Icon name="chevronDown" size={14} />}
          </button>
        )}
      </div>
      {isResting ? (
        <>
          <CardNote look="ink">{t("The address from before may no longer work.")}</CardNote>
          {renew}
        </>
      ) : !network || isPicking ? (
        <Stage name="networks">
          <CardNote>{t("Which network is it coming from?")} {networkHelp()}</CardNote>
          <div>
            {coin.networks.map((one) => (
              <CardChoice key={one.id} title={placeOf(one)} isPicked={one.id === network?.id} id={`card-network-${one.id}`} pick={() => (one.id === network?.id ? glide(() => setPicking(false)) : card.pick(one))} symbol={<NetworkMark network={one} />} />
            ))}
          </div>
        </Stage>
      ) : load.kind === "failed" ? (
        <Stage name="failed">
          <CardNote look="ink" id="card-trouble" isAlert>{t("No address yet, so nothing can be sent here. {reason}", { reason: network ? noWayIn(load.problem, coin, network, isPaused, face) : reason(load.problem, face) })}</CardNote>
          <Button look="white" isSmall onClick={() => card.renew()} id="card-renew">{t("Try again")}</Button>
        </Stage>
      ) : !deposit ? (
        <Stage name="waiting"><Getting /></Stage>
      ) : isGone ? (
        <Stage name="gone">
          <CardNote look="ink" id="card-trouble">{t("This address no longer works. Don't send anything to it.")}</CardNote>
          {renew}
        </Stage>
      ) : (
        <Stage name="address"><Found card={card} deposit={deposit} coin={coin} /></Stage>
      )}
    </>
  );
}

const Getting = () => (
  <div className="talk-getting" role="status">
    <Cubes size={36} isWorking />
    {t("Getting an address")}
  </div>
);

function Found({ card, deposit, coin }: { card: ReceiveCardModel; deposit: Deposit; coin: Coin }) {
  const { model } = useApp();
  const [isCopied, copy] = useCopied(), [isMemoCopied, copyMemo] = useCopied(), [showsMore, setShowsMore] = useState(false);
  // Another copy of the app may have logged out since. An address is on the page with a yes from the phone, and with nothing else.
  const isHere = useWallet((s) => s.isHere), isPaused = stopsReceive(useWallet((s) => s.outages), coin, deposit.network) !== null;
  const { address, memo, life, minimum, network } = deposit, { arrival } = card.state, waiting = life.kind === "permanent" && !isZero(life.waiting) ? life.waiting : null;
  if (!isHere) {
    if (isHere === null) return <Getting />;
    return (
      <>
        <CardNote look="ink" id="card-trouble" isAlert>{t("This phone did not say whether your wallet is still on it, so no address is shown.")}</CardNote>
        <Button look="white" isSmall onClick={() => void model.makeSure()}>{t("Try again")}</Button>
      </>
    );
  }
  // Too little came, or what can go here at all.
  const place = { coin: coin.symbol, network: placeOf(network) };
  const rule = arrival
    ? story(arrival, model.find)
    : minimum && life.kind === "once"
      ? t("Only send {coin} on the {network} network, at least {amount}. Anything else can be lost. Use this address once, before {until}. Get a new one next time.", { ...place, amount: exactOf(coin, minimum), until: dayAndTime(life.until) })
      : minimum
      ? t("Only send {coin} on the {network} network. Anything else can be lost. At least {amount}.", { ...place, amount: exactOf(coin, minimum) })
      : t("Only send {coin} on the {network} network. Anything else can be lost.", place);
  return (
    <>
      {/* What is already here comes before more of it, and is the one yellow button then. */}
      {waiting && <Button isSmall onClick={() => model.go({ at: "receive", coin: coin.id })} id="card-bring-in">{t("Bring in {amount}", { amount: amountOf(coin, waiting) })}</Button>}
      {isPaused && <CardNote look="ink" id="card-paused" isAlert>{t("{network} is paused on NEAR Intents right now. Send nothing to this address until it is back.", { network: network.name })}</CardNote>}
      {memo && (
        <button type="button" className="talk-memo" aria-label={t("Memo, {memo}. Copy", { memo })} data-testid="card-memo" onClick={() => copyMemo(memo)}>
          <span className="talk-copy-words">
            <span className="talk-caption">{t("Memo")}</span>
            <b>{memo}</b>
            <span className="talk-note" data-look="ink">{t("Put this in too. Without it the money is lost, and the code does not hold it.")}</span>
          </span>
          <span className="talk-dot grey"><Icon name={isMemoCopied ? "check" : "copy"} size={15} /></span>
        </button>
      )}
      <button type="button" className="talk-qr" aria-label={t("Address, {address}. Copy", { address })} data-testid="card-address" data-copied={isCopied || undefined} onClick={() => copy(address)}>
        <QRCode text={address} label={t("QR code of your {coin} address on {network}", { coin: coin.symbol, network: network.name })} />
        {isCopied && <span className="talk-qr-done"><Icon name="check" size={24} /></span>}
      </button>
      {staysHere(coin) && <CardNote id="card-swaps-only">{swapsOnly(coin)}</CardNote>}
      <CardNote look={arrival ? "ink" : undefined} id="card-rule">{rule}</CardNote>
      <div className="side-by-side talk-side">
        <Button look={waiting || isPaused ? "white" : "yellow"} isSmall onClick={() => copy(address)} id="card-copy">
          <Icon name={isCopied ? "check" : "copy"} size={16} /> {isCopied ? t("Copied") : t("Copy")}
        </Button>
        {typeof navigator.share === "function" && (
          <Button look="white" isSmall onClick={() => void navigator.share({ text: shareText(deposit, coin) }).catch(() => {})} id="card-share">
            <Icon name="share" size={16} /> {t("Share")}
          </Button>
        )}
      </div>
      <Fold title={shortened(address)} isOpen={showsMore} setOpen={setShowsMore}>
        <div className="talk-address"><Address text={address} id="card-whole-address" /></div>
        <dl className="talk-facts">
          {minimum && <CardFact name={t("Send at least")}>{exactOf(coin, minimum)}</CardFact>}
          {life.kind === "once" && <CardFact name={t("Works once, until")}>{dayAndTime(life.until)}</CardFact>}
        </dl>
      </Fold>
    </>
  );
}
