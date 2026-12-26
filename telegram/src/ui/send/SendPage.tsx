import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { compare, isZero } from "../../amount";
import type { Coin, CoinId } from "../../wallet";
import { useApp, useWallet } from "../context";
import { amountOf, dollars, worth } from "../format";
import { glide } from "../glide";
import { t } from "../i18n";
import { Address } from "../kit/Address";
import { AmountInput } from "../kit/AmountInput";
import { Button } from "../kit/Button";
import { CoinIcon } from "../kit/CoinIcon";
import { CoinPicker } from "../kit/CoinPicker";
import { Icon } from "../kit/Icon";
import { imitates } from "../kit/lookalike";
import { GetSome, type Known, unread, useKnown } from "../kit/Nothing";
import { Networks } from "../kit/Networks";
import { Outcome } from "../kit/Outcome";
import { NetworkMark } from "../kit/NetworkMark";
import { Foot, PageTitle } from "../kit/PageFrame";
import { Scroller } from "../kit/Scroller";
import { needsEdit, wayOn, wayTitle } from "../kit/wayOn";
import { offered } from "../model";
import { canScan, scan, useBack } from "../shell";
import { useStore } from "../store";
import { asProblem, stopsSend } from "../outages";
import { isAboutAddress, isAboutAmount, isBack, reason, unreadNote } from "../words";
import { SendModel } from "./model";
import { Review } from "./Review";

export function SendPage({ coin }: { coin: CoinId | null }) {
  const { model } = useApp();
  // The list follows the balance.
  const snapshot = useWallet((s) => s.snapshot);
  const [send] = useState(() => new SendModel(model, (model.coin(coin ?? "") ?? offered(snapshot)[0]!).id));
  useEffect(() => () => send.close(), [send]);
  const step = useStore(send, (s) => s.step);
  const tracked = useStore(send, (s) => s.tracked);
  const chosen = useStore(send, (s) => s.coin);
  useBack(() => (tracked || step === "edit" ? model.go(null) : send.goTo("edit")));

  if (tracked) {
    const { kind } = tracked.status;
    return (
      <Outcome
        activity={tracked}
        leave={() => model.go(null)}
        actions={
          <>
            {isBack(tracked) && (
              <Button onClick={() => send.again()} id="send-again">
                {t("Try again")}
              </Button>
            )}
            <Button look={kind === "done" ? "yellow" : isBack(tracked) ? "plain" : "grey"} onClick={() => model.go(null)} id="send-done">
              {t("Back to wallet")}
            </Button>
          </>
        }
      />
    );
  }
  if (step === "coin") return <CoinPicker title={t("Send")} coins={send.pickable} chosen={chosen} showsBalance choose={(id) => send.pickCoin(id)} />;
  if (step === "review") return <Review send={send} />;
  return <Form send={send} />;
}

function Form({ send }: { send: SendModel }) {
  const { model, face } = useApp();
  const state = useStore(send, (s) => s);
  const coin = model.coin(state.coin) ?? send.coin;
  const { problem, network, isQuoting } = state;
  // Said before anybody types an amount, and not only once a price fails to come.
  const outage = stopsSend(useWallet((s) => s.outages), coin, network), isElsewhere = problem !== null && (isAboutAmount(problem) || isAboutAddress(problem));
  const trouble = problem && !isElsewhere ? reason(problem, face) : outage ? reason(asProblem(outage), face) : null;
  const asks = waitsFor(send, coin);
  const known = useKnown(coin);
  const hasOthers = send.pickable.some((other) => other.id !== coin.id);
  return (
    <>
      <PageTitle text={t("Send")} />
      <Scroller>
        <ToCard send={send} coin={coin} />
        <button type="button" className="card choice" data-testid="send-coin" disabled={!hasOthers} onClick={() => send.goTo("coin")}>
          <span className="ground" data-glide="pick" data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
          <span className="card-label" data-enter="fade" data-leave="">
            {t("Coin")}
          </span>
          <span className="choice-line">
            <span className="choice-mark" data-glide={`icon-${coin.id}`} data-glide-as="size" data-enter="fade" data-enter-wait={120} data-leave="">
              <CoinIcon coin={coin} />
            </span>
            <span className="choice-name" data-glide={`name-${coin.id}`} data-enter="fade" data-enter-wait={120} data-leave="">
              {coin.symbol}
            </span>
            {hasOthers && (
              <span className="choice-turn" data-enter="fade" data-leave="">
                <Icon name="chevronDown" size={20} />
              </span>
            )}
          </span>
        </button>
        <AmountCard send={send} coin={coin} known={known} />
        {network?.takesComment && <CommentCard send={send} />}
        {trouble && (
          <p className="form-note" role="alert" data-testid="send-trouble">
            {trouble}
          </p>
        )}
      </Scroller>
      <Foot>
        {known === "some" ? (
          <Button isDisabled={asks !== null} isBusy={isQuoting} onClick={() => void send.review()} id="review">
            {isQuoting ? t("Getting a price") : (asks ?? t("Review"))}
          </Button>
        ) : (
          <GetSome coin={coin} known={known} />
        )}
      </Foot>
    </>
  );
}

function waitsFor(send: SendModel, coin: Coin): string | null {
  const { address, found, network, pay, problem } = send.state;
  if (!address) return t("Add an address");
  if (found.length === 0 || send.choices().length === 0 || isAboutAddress(problem)) return t("Check the address");
  if (!network) return t("Pick a network");
  if (isZero(pay)) return t("Enter an amount");
  if (compare(pay, coin.balance) > 0) return t("Not enough {coin}", { coin: coin.symbol });
  if (compare(pay, coin.spendable) > 0 || problem?.kind === "needsFee") return t("Leave some for the fee");
  if (problem?.kind === "belowMinimum") return t("Too small to send");
  if (problem?.kind === "notEnough") return t("Not enough {coin}", { coin: coin.symbol });
  // The same amount once more would bring the same answer.
  if (problem && needsEdit(wayOn(problem))) return wayTitle(wayOn(problem));
  return null;
}

/** Why this address can't take this coin, or null. */
function addressTrouble(send: SendModel, coin: Coin, face: string): string | null {
  const { address, found, problem, imitated, hasMemo } = send.state;
  if (imitated !== null) return imitates();
  if (hasMemo) return t("This code asks for a memo that this app can't send. Without it the money could be lost, so ask for an address that needs none.");
  if (problem && isAboutAddress(problem)) return reason(problem, face);
  if (!address || send.choices().length > 0) return null;
  const first = found[0];
  if (!first) return t("This app does not know that kind of address. Check it, letter by letter.");
  if (!found.some((network) => network.canSend))
    return t("This app can't send on {network}. Exchanges there need a memo that it can't add, so the money could be lost.", { network: first.name });
  return found.length > 1
    ? t("{coin} can't go to this address. It is for {network} and networks like it, so pick another coin.", { coin: coin.symbol, network: first.name })
    : t("{coin} can't go to this address. It is on the {network} network, so pick another coin.", { coin: coin.symbol, network: first.name });
}

function ToCard({ send, coin }: { send: SendModel; coin: Coin }) {
  const { face } = useApp();
  const { address, network } = useStore(send, (s) => s);
  const [isTyping, setTyping] = useState(address === "");
  const field = useRef<HTMLTextAreaElement>(null);
  const trouble = addressTrouble(send, coin, face);
  const choices = send.choices(coin);
  const take = (text: string) => {
    glide(() => {
      send.readAddress(text);
      setTyping(false);
    });
  };
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) return take(text.trim());
    } catch {
      /* Not every Telegram lets a page read the clipboard. Then the person pastes into the field. */
    }
    setTyping(true);
    field.current?.focus();
  };
  return (
    <section className="card to" onClick={(event) => {
      // The label and the room around it are the card's too. What is a button stays one.
      if ((event.target as Element).closest("button, textarea, ul")) return;
      flushSync(() => setTyping(true));
      field.current?.focus();
    }}>
      <span className="ground" data-glide="send-facts" data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
      <div className="card-line to-head" data-enter="fade" data-leave="">
        <h2 className="card-label">{t("To")}</h2>
        <span className="to-tools">
          <button type="button" className="tool" aria-label={t("Paste an address")} data-testid="paste" onClick={() => void paste()}>
            <Icon name="paste" size={18} />
          </button>
          {canScan() && (
            <button
              type="button"
              className="tool"
              aria-label={t("Scan a QR code")}
              data-testid="scan"
              onClick={() =>
                scan(t("Point at the address"), (text) => {
                  take(text);
                  return true;
                })
              }
            >
              <Icon name="scan" size={18} />
            </button>
          )}
        </span>
      </div>
      <div data-enter="fade" data-leave="">
        {isTyping || !address ? (
          <textarea
            ref={field}
            className="to-field"
            rows={address.length > 30 ? 2 : 1}
            aria-label={t("Address")}
            placeholder={t("Paste or type an address")}
            value={address}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            data-testid="address"
            onChange={(event) => send.readAddress(event.target.value)}
            onFocus={() => setTyping(true)}
            onBlur={() => address && glide(() => setTyping(false))}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
          />
        ) : (
          <button
            type="button"
            className="to-address"
            aria-label={t("Address {address}. Edit it", { address })}
            onClick={() => {
              setTyping(true);
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            <Address text={address} id="to-address" />
          </button>
        )}
      </div>
      {trouble ? (
        <p key="wrong" className="to-note wrong" role="alert" data-enter="fade" data-leave="quick" data-testid="address-trouble">
          {trouble}
        </p>
      ) : choices.length === 1 || (choices.length > 1 && network) ? (
        <p key="found" className="to-note found" data-enter="fade" data-leave="quick" data-testid="network-found">
          {network && <NetworkMark network={network} />}
          <span>{choices.length === 1 ? t("{network} network found", { network: network?.name ?? "" }) : t("{network} network", { network: network?.name ?? "" })}</span>
          {choices.length > 1 && (
            <button type="button" className="to-change" onClick={() => glide(() => send.askNetwork())}>
              {t("Change")}
            </button>
          )}
        </p>
      ) : (
        choices.length > 1 && <Networks question={t("Which network do they use?")} networks={choices} choose={(next) => glide(() => send.pickNetwork(next))} />
      )}
    </section>
  );
}

function AmountCard({ send, coin, known }: { send: SendModel; coin: Coin; known: Known }) {
  const { text, pay, unread: pasted, problem } = useStore(send, (s) => s);
  const last = useWallet((s) => s.snapshot);
  const value = worth(coin, pay);
  const isOver = known === "some" && compare(pay, coin.balance) > 0;
  const keeps = known === "some" && !isOver && compare(pay, coin.spendable) > 0;
  const isWrong = isOver || keeps || isAboutAmount(problem) || (pasted !== null && known === "some");
  const note =
    known === "none"
      ? t("You have no {coin} yet", { coin: coin.symbol })
      : known === "unread"
        ? unread(last)
        : pasted
          ? unreadNote(pasted)
          : isOver
          ? t("You only have {amount}", { amount: amountOf(coin, coin.balance) })
          : keeps || problem?.kind === "needsFee"
            ? t("You can send {amount}", { amount: amountOf(coin, coin.spendable) })
            : problem?.kind === "belowMinimum"
              ? problem.minimum
                ? t("The smallest is {amount}", { amount: amountOf(coin, problem.minimum) })
                : t("Too small to send")
              : t("You have {amount}", { amount: amountOf(coin, coin.balance) });
  return (
    <section className="card" data-enter="fade" data-enter-wait={120} data-leave="">
      <span className="ground" />
      <div className="card-line">
        <h2 className="card-label">{t("Amount")}</h2>
        <span className={isWrong ? "card-note wrong" : "card-note"} role={isWrong ? "alert" : undefined} data-testid="amount-note">
          {note}
        </span>
      </div>
      <div className="card-line">
        <span className="amount-room" data-glide="send-amount" data-glide-as="source">
          <AmountInput text={text} label={t("Amount of {coin} to send", { coin: coin.symbol })} isWrong={isWrong} onType={(raw) => send.type(raw)} />
        </span>
        <button type="button" className="max" data-testid="max" disabled={isZero(coin.spendable)} aria-label={t("Max, {amount}", { amount: amountOf(coin, coin.spendable) })} onClick={() => send.max()}>
          {t("Max")}
        </button>
      </div>
      <p className="card-worth">{value === null ? t("No price") : dollars(value)}</p>
    </section>
  );
}

function CommentCard({ send }: { send: SendModel }) {
  const comment = useStore(send, (s) => s.comment);
  return (
    <section className="card" data-enter="rise" data-leave="">
      <span className="ground" />
      <label className="comment">
        <span className="card-label">{t("Comment, if they asked for one")}</span>
        <input value={comment} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done" placeholder={t("None")} maxLength={120} data-testid="comment" onChange={(event) => send.write(event.target.value)} />
      </label>
      <p className="comment-note">{t("Exchanges often need one. Without it they may not know the money is yours.")}</p>
    </section>
  );
}
