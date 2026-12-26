import { useEffect, useRef, useState } from "react";
import { type Amount, compare, isZero, subtract, zero } from "../../amount";
import type { Activity, Coin, CoinId, Deposit, Network, WalletProblem } from "../../wallet";
import { Approving } from "../approving";
import { useApp, useWallet } from "../context";
import { amountOf, dayAndTime, dollars, exactOf, worth } from "../format";
import { glide } from "../glide";
import { Address } from "../kit/Address";
import { Approve } from "../kit/Approve";
import { BackupLine } from "../kit/BackupLine";
import { Button } from "../kit/Button";
import { CoinIcon } from "../kit/CoinIcon";
import { CoinPicker } from "../kit/CoinPicker";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import { NetworkMark } from "../kit/NetworkMark";
import { Networks } from "../kit/Networks";
import { stopsReceive } from "../outages";
import { Outcome, useSeen } from "../kit/Outcome";
import { Foot, PageTitle } from "../kit/PageFrame";
import { QRCode } from "../kit/QRCode";
import { Scroller } from "../kit/Scroller";
import { Spinner } from "../kit/Spinner";
import { useCopied } from "../kit/useCopied";
import { held, offered } from "../model";
import { isCalledOff, problemOf } from "../problems";
import { pick, succeeded, useBack, warned } from "../shell";
import { isOver, isSlow, noWayIn, reason, story } from "../words";
import { t, tn } from "../i18n";
import { networkHelp, placeOf, shareText, staysHere, swapsOnly } from "./words";

type Load = { kind: "waiting" } | { kind: "ready"; deposit: Deposit } | { kind: "failed"; problem: WalletProblem };

const onlyNetwork = (coin: Coin | undefined): Network | null => (coin?.networks.length === 1 ? coin.networks[0]! : null);

export function ReceivePage({ coin: first }: { coin: CoinId | null }) {
  const { model } = useApp();
  const snapshot = useWallet((s) => s.snapshot) ?? model.read;
  const [id, setId] = useState(first);
  const coin = snapshot?.coins.find((c) => c.id === id);
  const [network, setNetwork] = useState<Network | null>(() => onlyNetwork(coin));
  const [isPicking, setPicking] = useState(first === null);
  const { load, arrival, retry } = useDeposit(coin, network), outages = useWallet((s) => s.outages);
  useBack(() => (isPicking && coin ? glide(() => setPicking(false)) : model.go(null)));

  if (isPicking || !coin) {
    return (
      <CoinPicker
        title={t("Receive")}
        coins={offered(snapshot)}
        note={snapshot && held(snapshot).length === 0 ? t("No coins yet? Buy some on an exchange, then send them here.") : undefined}
        chosen={id}
        choose={(next) => {
          pick();
          glide(() => {
            setPicking(false);
            if (next === id) return;
            setId(next);
            setNetwork(onlyNetwork(snapshot?.coins.find((c) => c.id === next)));
          });
        }}
      />
    );
  }

  const isShort = arrival?.status.kind === "short";
  if (arrival && !isShort) {
    return (
      <Outcome
        activity={arrival}
        leave={() => model.go(null)}
        children={arrival.status.kind === "done" && <BackupLine from={{ at: "receive", coin: coin.id }} text={t("Money is in this wallet now, and only your seed phrase can bring it back if this phone is lost. Write it down.")} />}
        actions={
          <>
            {isOver(arrival) && (
              // That one took its deposit. The next one needs a new address.
              <Button look="grey" onClick={retry} id="new-address">
                {t("Get a new address")}
              </Button>
            )}
            <Button look={arrival.status.kind === "done" ? "yellow" : "grey"} onClick={() => model.go(null)} id="receive-done">
              {t("Back to wallet")}
            </Button>
          </>
        }
      />
    );
  }
  const deposit = load.kind === "ready" ? load.deposit : null;
  return (
    <>
      <PageTitle text={t("Receive")} />
      <Scroller>
        <BackupLine from={{ at: "receive", coin: coin.id }} text={t("Not backed up yet. Only your seed phrase brings this wallet back.")} />
        <div className="pair">
          <button type="button" className="card choice" data-testid="receive-coin" aria-label={t("Coin: {coin}. Pick another", { coin: coin.symbol })} onClick={() => glide(() => setPicking(true))}>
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
              <span className="choice-turn" data-enter="fade" data-leave="">
                <Icon name="chevronDown" size={20} />
              </span>
            </span>
          </button>
          <button
            type="button"
            className="card choice"
            data-testid="receive-network"
            data-enter="fade"
            data-enter-wait={120}
            data-leave=""
            disabled={coin.networks.length < 2}
            aria-label={network ? (coin.networks.length > 1 ? t("Network: {network}. Pick another", { network: network.name }) : t("Network: {network}", { network: network.name })) : t("Pick a network")}
            onClick={() => glide(() => setNetwork(null))}
          >
            <span className="ground" />
            <span className="card-label">{t("Network")}</span>
            <span className="choice-line">
              {network && (
                <span className="choice-mark">
                  <NetworkMark network={network} />
                </span>
              )}
              <span className="choice-name">{network?.name ?? t("Pick one")}</span>
              {coin.networks.length > 1 && (
                <span className="choice-turn">
                  <Icon name="chevronDown" size={20} />
                </span>
              )}
            </span>
          </button>
        </div>
        {!network ? (
          <section className="card">
            <span className="ground" data-glide="deposit" data-glide-as="box" data-enter="fade" data-enter-wait={120} data-leave="" />
            <Networks question={t("Which network is it coming from?")} help={networkHelp()} networks={coin.networks} names isPaused={(one) => stopsReceive(outages, coin, one) !== null} choose={(next) => (pick(), glide(() => setNetwork(next)))} />
          </section>
        ) : (
          <DepositCard key={network.id} load={load} coin={coin} network={network} arrival={arrival} retry={retry} />
        )}
      </Scroller>
      {deposit && <DepositActions deposit={deposit} coin={coin} />}
    </>
  );
}

/** Asks for an address, then watches what comes to it. Everything stops when the coin or the network changes. */
function useDeposit(coin: Coin | undefined, network: Network | null) {
  const { model } = useApp();
  const [attempt, setAttempt] = useState(0);
  const id = coin?.id;
  // What was found belongs to one question. Asked for another coin, the old address is gone in the same frame, not one frame later.
  const question = `${id} ${network?.id} ${attempt}`;
  const [found, setFound] = useState<{ question: string; load: Load; arrival: Activity | null }>({ question, load: { kind: "waiting" }, arrival: null });
  const { load, arrival } = found.question === question ? found : { load: { kind: "waiting" } as Load, arrival: null };
  useEffect(() => {
    if (!id || !network) return;
    const mine = new AbortController();
    let stop = () => {};
    const setLoad = (next: Load) => setFound((was) => ({ question, load: next, arrival: was.question === question ? was.arrival : null }));
    const ask = () => model.service.deposit(id, network, mine.signal);
    const watch = (deposit: Deposit) => {
      if (deposit.life.kind === "permanent") {
        // Coins that land on the wallet's own address show up while this page is open. GRAM is in the balance at once.
        const look = () => (deposit.network.takesComment ? model.refresh() : ask().then((fresh) => !mine.signal.aborted && setLoad({ kind: "ready", deposit: fresh }), () => {}));
        const timer = setInterval(() => void look(), 8_000);
        stop = () => clearInterval(timer);
        return;
      }
      stop = model.service.arrivals(deposit, (next) => {
        if (mine.signal.aborted) return;
        glide(() => setFound((was) => (was.question === question ? { ...was, arrival: next } : was)));
        if (next.status.kind !== "done") return;
        succeeded();
        void model.refresh();
      });
    };
    ask().then(
      (deposit) => {
        if (mine.signal.aborted) return;
        glide(() => setLoad({ kind: "ready", deposit }));
        watch(deposit);
      },
      (error: unknown) => {
        if (mine.signal.aborted || isCalledOff(error)) return;
        glide(() => setLoad({ kind: "failed", problem: problemOf(error) }));
      },
    );
    return () => {
      mine.abort();
      stop();
    };
  }, [model, id, network, question]);
  return { load, arrival, retry: () => glide(() => setAttempt((n) => n + 1)) };
}

function DepositCard({ load, coin, network, arrival, retry }: { load: Load; coin: Coin; network: Network; arrival: Activity | null; retry: () => void }) {
  const { model, face } = useApp();
  const isHere = useWallet((s) => s.isHere), stop = stopsReceive(useWallet((s) => s.outages), coin, network);
  if (load.kind === "failed") {
    const { problem } = load;
    const why = noWayIn(problem, coin, network, stop !== null, face);
    return (
      <section className="card" role="alert" data-testid="deposit-failed">
        <span className="ground" data-glide="deposit" data-glide-as="box" />
        <p className="bring-text" data-enter="fade" data-enter-wait={60}>
          {t("No address yet, so nothing can be sent here. {why}", { why })}
        </p>
        <Button look="white" onClick={retry}>
          {t("Try again")}
        </Button>
      </section>
    );
  }
  if (load.kind === "waiting") return <Getting />;
  const { deposit } = load;
  const bring = deposit.life.kind === "permanent" && !isZero(deposit.life.waiting) && <BringIn deposit={deposit} coin={coin} />;
  // The app was put away, and another copy of it may have logged out since. What was approved stays as it was, only the address waits.
  if (!isHere) {
    return (
      <>
        {bring}
        {isHere === null ? <Getting /> : <NotSaid retry={() => void model.makeSure()} />}
      </>
    );
  }
  return (
    <>
      {bring}
      <section className="card deposit">
        <span className="ground" data-glide="deposit" data-glide-as="box" data-enter="fade" data-enter-wait={0} data-leave="" />
        {/* All of it first, so nobody on a small phone or with large letters copies the address without having seen what loses money. */}
        {stop && (
          <p className="deposit-paused" role="alert" data-testid="deposit-paused">
            {t("{network} is paused on NEAR Intents right now. Send nothing to this address until it is back.", { network: network.name })}
          </p>
        )}
        {deposit.memo && <Memo memo={deposit.memo} />}
        <Rules deposit={deposit} coin={coin} arrival={arrival} />
        <div className="qr-tile" data-enter="fade" data-enter-wait={60} data-leave="">
          <QRCode text={deposit.address} label={t("QR code of your {coin} address on {network}", { coin: coin.symbol, network: network.name })} />
        </div>
        <div data-enter="fade" data-enter-wait={60} data-leave="">
          <Address text={deposit.address} id="deposit-address" />
        </div>
      </section>
      {deposit.life.kind === "permanent" && (
        <p className="deposit-life" data-enter="fade" data-enter-wait={120} data-leave="" data-testid="deposit-life">
          <Icon name="fits" size={20} />
          {t("Your own address. It never changes")}
        </p>
      )}
    </>
  );
}

function Getting() {
  return (
    <section className="card deposit-wait" role="status" data-testid="deposit-wait">
      <span className="ground" data-glide="deposit" data-glide-as="box" data-enter="fade" data-enter-wait={0} data-leave="" />
      <span data-enter="fade" data-enter-wait={300} data-leave="">
        <Cubes size={44} isWorking />
      </span>
      <span data-enter="fade" data-enter-wait={300} data-leave="">
        {t("Getting an address")}
      </span>
    </section>
  );
}

/** No address on a guess: what is sent to a wallet that is not here any more is lost. */
function NotSaid({ retry }: { retry: () => void }) {
  return (
    <section className="card" role="alert" data-testid="deposit-failed">
      <span className="ground" data-glide="deposit" data-glide-as="box" />
      <p className="bring-text" data-enter="fade" data-enter-wait={60}>
        {t("This phone did not say whether your wallet is still on it, so no address is shown.")}
      </p>
      <Button look="white" onClick={retry}>
        {t("Try again")}
      </Button>
    </section>
  );
}

/** Before anybody sends: what is lost, what gets stuck on the way, and that a one-time address takes one payment. After too little came, what is still missing. */
function Rules({ deposit, coin, arrival }: { deposit: Deposit; coin: Coin; arrival: Activity | null }) {
  const { network, life, came, minimum } = deposit, place = { coin: coin.symbol, network: placeOf(network) }, isShort = arrival?.status.kind === "short" || came !== null;
  const value = minimum && worth(coin, minimum);
  const least = minimum && (
    <b data-testid="deposit-minimum">
      {exactOf(coin, minimum)}
      {value !== null && ` (${dollars(value)})`}
    </b>
  );
  return (
    <div className="deposit-rules" data-enter="fade" data-enter-wait={60} data-leave="" data-testid="deposit-rules">
      {staysHere(coin) && <p data-testid="swaps-only">{swapsOnly(coin)}</p>}
      {isShort ? (
        <>
          <p className="deposit-short">
            <Icon name="info" size={20} /> {t("Too little came")}
          </p>
          <p>{arrival ? story(arrival, () => coin) : came && minimum && life.kind === "once" && t("{came} came. Send {more} more here before {until}, or it goes to your balance as it is.", { came: exactOf(coin, came), more: exactOf(coin, minimum), until: dayAndTime(life.until) })}</p>
          <p>{t("Send only {coin} on {network}. Coins sent on another network are lost.", place)}</p>
        </>
      ) : (
        <>
          <p>
            {least
              ? tn("Send only {coin} on {network}, at least {least}. Coins sent on another network are lost.", { ...place, least })
              : t("Send only {coin} on {network}. Coins sent on another network are lost.", place)}
          </p>
          {life.kind === "once" && <p data-testid="deposit-life">{tn("Use this address once, before {until}. Get a new one next time.", { until: <b>{dayAndTime(life.until)}</b> })}</p>}
        </>
      )}
    </div>
  );
}

/** Half of the address on Stellar. The QR code only holds the other half, so it has its own warning and its own copy. */
function Memo({ memo }: { memo: string }) {
  const [isCopied, copy] = useCopied();
  return (
    <div className="memo" data-testid="memo" data-enter="fade" data-enter-wait={60} data-leave="">
      <div className="memo-line">
        <div>
          <h2 className="card-label">{t("Memo")}</h2>
          <p className="memo-value">{memo}</p>
        </div>
        <button type="button" className="memo-copy" aria-label={isCopied ? t("Copied the memo") : t("Copy the memo")} onClick={() => copy(memo)}>
          <Icon name={isCopied ? "check" : "copy"} size={20} />
        </button>
      </div>
      <p className="memo-warning">{t("Put this in too. Without it the money is lost, and the code does not hold it.")}</p>
    </div>
  );
}

/** Says that somebody is looking, and what to expect, so a quiet screen is not a scary one. */
function WatchLine({ deposit, coin }: { deposit: Deposit; coin: Coin }) {
  const { network, life } = deposit;
  const came = useGrowth(coin, life.kind === "permanent" && network.takesComment);
  const what = isSlow(network) ? t("{network} can take half an hour. You can leave.", { network: network.name }) : t("You can leave. Home tells you too.");
  return (
    <div className="watching" role="status" data-testid="watching" data-came={came !== null || undefined}>
      <span className="watching-mark">{came ? <Icon name="check" size={18} /> : <Cubes size={28} isWorking />}</span>
      <span>
        <b>{came ? t("{amount} arrived", { amount: amountOf(coin, came) }) : t("Watching for your {coin}", { coin: coin.symbol })}</b>
        <span>{came ? t("It is in your balance now.") : what}</span>
      </span>
    </div>
  );
}

/** GRAM lands in the balance itself, so what came is what the balance grew by while this page was open. */
function useGrowth(coin: Coin, isOn: boolean): Amount | null {
  const [first] = useState(coin.balance);
  const came = isOn && compare(coin.balance, first) > 0 ? subtract(coin.balance, first) : null;
  const isHere = came !== null;
  useEffect(() => {
    if (isHere) succeeded();
  }, [isHere]);
  return came;
}

function DepositActions({ deposit, coin }: { deposit: Deposit; coin: Coin }) {
  const [isCopied, copy] = useCopied();
  const isHere = useWallet((s) => s.isHere === true), isPaused = stopsReceive(useWallet((s) => s.outages), coin, deposit.network) !== null;
  const canShare = typeof navigator.share === "function";
  return (
    <Foot>
      <WatchLine key={deposit.address} deposit={deposit} coin={coin} />
      <div className="side-by-side">
        <Button look={isPaused ? "grey" : "yellow"} onClick={() => copy(deposit.address)} isDisabled={!isHere} id="copy">
          <Icon name={isCopied ? "check" : "copy"} /> {isCopied ? t("Copied") : deposit.memo ? t("Copy address") : t("Copy")}
        </Button>
        {canShare && (
          <Button look="grey" onClick={() => void navigator.share({ text: shareText(deposit, coin) }).catch(() => {})} isDisabled={!isHere} id="share">
            <Icon name="share" /> {t("Share")}
          </Button>
        )}
      </div>
    </Foot>
  );
}

/** NEAR lands at the wallet's own address first. One approval moves it into the balance. */
function BringIn({ deposit, coin }: { deposit: Deposit; coin: Coin }) {
  const { model, face } = useApp();
  const [approving] = useState(() => new Approving());
  const [last, setLast] = useState<{ move: Activity; waiting: Amount } | null>(null);
  const [problem, setProblem] = useState<WalletProblem | null>(null);
  const unfollow = useRef(() => {});
  const isHere = useRef(true);
  const waiting = deposit.life.kind === "permanent" ? deposit.life.waiting : zero;
  // One that is over speaks for what was here then. What came since is waiting like the first.
  const tracked = last && (!isOver(last.move) || compare(last.waiting, waiting) === 0) ? last.move : null;
  useSeen(tracked);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      approving.callOff();
      unfollow.current();
    };
  }, [approving]);
  const kind = tracked?.status.kind, amount = (tracked?.what.kind === "received" && tracked.what.amount) || waiting;
  const isGoing = kind === "checking" || kind === "moving" || kind === "held";
  const tries = kind === "refunded" || kind === "neverLeft";
  return (
    <section className="card bring" data-testid="bring-in">
      <span className="ground" data-enter="fade" data-enter-wait={60} data-leave="" />
      <h2 className="bring-title">{kind === "done" ? t("{amount} is in your balance", { amount: amountOf(coin, amount) }) : t("{amount} arrived", { amount: amountOf(coin, amount) })}</h2>
      {kind !== "done" && (
        <p className="bring-text" role={problem ? "alert" : undefined}>
          {problem
            ? t("It is still at your own address, and safe. {why}", { why: reason(problem, face) })
            : isGoing
              ? t("It is on its way into your balance.")
              : tries
                ? t("It is still at your own address, and safe. Try again.")
                : t("Bring it in to see it in your balance and use it.")}
        </p>
      )}
      {isGoing ? (
        <Spinner />
      ) : (
        kind !== "done" && (
          <Approve
            approving={approving}
            verb={t("Bring in {amount}", { amount: amountOf(coin, waiting) })}
            going={t("Bringing it in")}
            waitsFor={null}
            purpose={t("Enter your wallet password to bring in {amount}.", { amount: amountOf(coin, waiting) })}
            submit={async (approval) => {
              setProblem(null);
              const answer = await approving.run(approval, (how, signal, onGone) => model.service.bringIn(deposit, how, signal, onGone));
              // Nobody is here to see it any more. Home has it.
              if (!isHere.current) return null;
              if (answer.kind === "calledOff") return null;
              if (answer.kind === "problem") {
                if (!["faceRefused", "wrongPassword", "waitBeforeTrying"].includes(answer.problem.kind)) {
                  warned();
                  setProblem(answer.problem);
                }
                return answer.problem;
              }
              glide(() => setLast({ move: answer.result, waiting }));
              unfollow.current = model.service.follow(answer.result, (next) => {
                glide(() => setLast({ move: next, waiting }));
                if (next.status.kind !== "done") return;
                succeeded();
                void model.refresh();
              });
              return null;
            }}
          />
        )
      )}
    </section>
  );
}
