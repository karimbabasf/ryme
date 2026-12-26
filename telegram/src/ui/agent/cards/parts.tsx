import { createContext, type CSSProperties, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { type Amount, compare, exactText, floorTo, isZero } from "../../../amount";
import type { AgentCard } from "../../../agent/contract";
import type { Coin, Network } from "../../../wallet";
import { useApp } from "../../context";
import { amountOf, coins, digits, dollars, fieldShown, worth } from "../../format";
import { glide } from "../../glide";
import { intl, t, tp } from "../../i18n";
import { Button } from "../../kit/Button";
import { CoinIcon } from "../../kit/CoinIcon";
import { Icon } from "../../kit/Icon";
import { NetworkMark } from "../../kit/NetworkMark";
import { RollingNumber } from "../../kit/Rolling";
import { useCopied } from "../../kit/useCopied";
import { revealing } from "../../motion";
import { useStore } from "../../store";
import type { AgentModel } from "../model";

/** The card a part belongs to, so that what folds open in it stays inside while its edges travel. */
const Within = createContext("");

/** The box every card lives in. */
export function CardBox({ id, card, gap = 10, children }: { id?: string; card: string; gap?: number; children: ReactNode }) {
  return (
    <section className="talk-card" style={{ "--gap": `${gap}px` } as CSSProperties} data-testid={id} data-card={card}>
      <span className="ground" data-glide={`card-${card}`} data-glide-as="box" />
      <Within value={`card-${card}`}>{children}</Within>
    </section>
  );
}

/** What is in a card at one moment. The next of it comes once the edges are on their way. */
export function Stage({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div key={name} className="talk-stage" data-enter="fade" data-enter-wait={120} data-leave="quick" data-within={useContext(Within)}>
      {children}
    </div>
  );
}

/** A quiet line that opens to the rest. Inside a card a thin rule parts it from what stands above. */
export function Fold({ title, id = "card-fold", isOpen, setOpen, isInCard = true, children }: { title: string; id?: string; isOpen: boolean; setOpen: (isOpen: boolean) => void; isInCard?: boolean; children: ReactNode }) {
  const within = useContext(Within);
  return (
    <div className={isInCard ? "talk-fold ruled" : "talk-fold solid"}>
      <button type="button" className="talk-fold-line" aria-expanded={isOpen} data-testid={id} onClick={() => glide(() => setOpen(!isOpen))}>
        <span key={title} className="trade">{title}</span>
        <Icon name="chevronDown" size={isInCard ? 16 : 18} />
      </button>
      {isOpen && (
        <div className="talk-fold-room" data-enter="fade" data-enter-wait={revealing} data-leave="quick" data-within={within || undefined}>
          {children}
        </div>
      )}
    </div>
  );
}

/** One short line under the numbers. */
export function CardNote({ children, look, id, isAlert = false }: { children: ReactNode; look?: "ink" | "bad"; id?: string; isAlert?: boolean }) {
  return (
    <p className="talk-note" data-look={look} data-testid={id} role={isAlert ? "alert" : undefined}>
      {children}
    </p>
  );
}

/** Grey shapes in the size of what is coming. */
export const Bone = ({ width, height = 14, isRound = false }: { width?: number; height?: number; isRound?: boolean }) => <span className="talk-bone" style={{ width, height, borderRadius: isRound ? height / 2 : 5 }} />;
export function CoinBones() {
  return (
    <div className="talk-bones" aria-hidden="true">
      <Bone width={32} height={32} isRound />
      <Bone width={120} height={18} />
      <span className="talk-space" />
      <Bone width={56} />
    </div>
  );
}

/** Lines of facts, as in the swap's details and in the chat's size. Beside each other while there is room. */
export const CardFact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="talk-fact">
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** A long address or hash: short to look at, whole when copied. */
export function CopyLine({ name, text, shown = text }: { name: string; text: string; shown?: string }) {
  const [isCopied, copy] = useCopied();
  return (
    <button type="button" className="talk-copy" aria-label={t("{name}, {text}. Copy", { name, text })} onClick={() => copy(text)}>
      <span className="talk-copy-words">
        <span className="talk-caption">{name}</span>
        <span className="talk-mono">{shown}</span>
      </span>
      <span className="talk-dot">
        <Icon name={isCopied ? "check" : "copy"} size={15} />
      </span>
    </button>
  );
}

export const shortened = (text: string): string => (text.length > 22 ? `${text.slice(0, 10)}\u2026${text.slice(-8)}` : text);

const cent: Amount = { units: 1n, scale: 2 };
/** For a card. Dollars are said to the cent, rounded down like everything else. */
export function said(coin: Coin, value: Amount): string {
  if (isZero(value)) return `0 ${coin.symbol}`;
  if (!coin.isDollar || compare(value, cent) < 0) return amountOf(coin, value);
  const [whole, part = ""] = exactText(floorTo(value, 2)).split(".");
  return `${digits(`${whole}.${part.padEnd(2, "0")}`)} ${coin.symbol}`;
}

/** The decimal mark of the language of now, to read a said amount back as a number. */
const points = new Map<string, string>();
const point = (): string => {
  let found = points.get(intl());
  if (found === undefined) points.set(intl(), (found = new Intl.NumberFormat(intl()).formatToParts(1.5).find((one) => one.type === "decimal")?.value ?? "."));
  return found;
};

/** Letters a number and its coin need, for a size that fits them: a cut number reads as another number. */
const letters = (count: number): CSSProperties => ({ "--letters": Math.max(4, count) }) as CSSProperties;
/** The amount on a card, one step under the chat's 20 at a time as it gets longer, like the swap page's 40, 32 and 24. */
const step = (length: number): number => (length < 12 ? 20 : length < 15 ? 17 : length < 17 ? 15 : 13);

/** What comes in or is there: the number rolls to the next one. */
export function SaidAmount({ coin, value, look, id }: { coin: Coin; value: Amount; look?: "off" | "dim"; id?: string }) {
  const text = said(coin, value), number = text.slice(0, text.lastIndexOf(" ")), [whole = "", fraction = ""] = number.split(point()), part = fraction.length, shown = Number(`${whole.replace(/[^\d-]/g, "")}.${fraction || "0"}`);
  return (
    <span className="talk-amount-room" style={letters(text.length)}>
      <span className="talk-amount" data-look={look} data-testid={id} data-said={text}>
        {part <= 8 && text.length < 22 ? <RollingNumber value={shown} places={part} least={coin.isDollar && !isZero(value) ? Math.min(part, 2) : 0} /> : number} {coin.symbol}
      </span>
    </span>
  );
}

/** The amount is the field. White, like every control on a card. */
export function AmountRow({ card, agent, coin, text, pay, isOver, type, take, isPicking = false, change }: {
  card: string; agent: AgentModel; coin: Coin; text: string; pay: Amount; isOver: boolean; type: (raw: string) => void; take: (percent: number) => void; isPicking?: boolean; change?: () => void;
}) {
  const field = useRef<HTMLInputElement>(null), value = worth(coin, pay), written = fieldShown(text), shown = written || "0";
  useEditing(agent, card, field, { take, hasSome: !isZero(coin.spendable) });
  return (
    <div className="talk-row">
      <span className="talk-coin"><CoinIcon coin={coin} /></span>
      <span className="talk-room" data-size={step(shown.length)} style={letters(shown.length + coin.symbol.length + 1 + (change ? 2 : 0))}>
        <label className="talk-field">
          <span className="talk-amount talk-typed">
            <span aria-hidden="true">{shown}</span>
            <input
              ref={field} inputMode="decimal" enterKeyHint="done" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="0" value={written} aria-label={t("Amount of {coin}", { coin: coin.name })}
              aria-invalid={isOver || undefined} data-wrong={isOver || undefined} data-testid="amount" onChange={(event) => type(event.target.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            />
          </span>
          {change ? (
            <button type="button" className="talk-amount talk-symbol" aria-label={t("{coin}. Pick another coin", { coin: coin.symbol })} aria-expanded={isPicking} data-testid="card-coin" onClick={change}>
              {coin.symbol}
              <Icon name="chevronDown" size={14} />
            </button>
          ) : (
            <span className="talk-amount">{coin.symbol}</span>
          )}
        </label>
      </span>
      <span className="talk-worth-room">{value !== null && <span className="talk-worth">{dollars(value)}</span>}</span>
    </div>
  );
}

/** While a field on a card has the keyboard, its way out stands where the message field was, with the quick shares if it is the amount. */
export function useEditing(agent: AgentModel, card: string, field: { current: HTMLElement | null }, amount: { take: (percent: number) => void; hasSome: boolean } | null): void {
  const editing = useStore(agent, (s) => s.editing), [isFocused, setFocused] = useState(false), latest = useRef(amount);
  latest.current = amount;
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    const on = () => {
      setFocused(true);
      agent.set({ editing: { card, take: latest.current && ((percent) => latest.current?.take(percent)), hasSome: latest.current?.hasSome ?? false } });
    };
    const off = () => {
      setFocused(false);
      // The next field may have it already.
      setTimeout(() => {
        const next = document.activeElement?.closest("[data-card]");
        if (agent.state.editing?.card === card && !(next?.getAttribute("data-card") === card && document.activeElement instanceof HTMLInputElement)) agent.set({ editing: null });
      }, 0);
    };
    element.addEventListener("focus", on);
    element.addEventListener("blur", off);
    return () => {
      element.removeEventListener("focus", on);
      element.removeEventListener("blur", off);
      if (agent.state.editing?.card === card) queueMicrotask(() => agent.state.editing?.card === card && !document.activeElement?.closest("[data-card]") && agent.set({ editing: null }));
    };
  }, [agent, card, field]);
  useLayoutEffect(() => {
    if (isFocused && editing === null) field.current?.blur();
  }, [editing]);
}

/** No on the left, yes on the right and wider. */
export function CardActions({ canDecline = true, decline, children }: { canDecline?: boolean; decline: () => void; children: ReactNode }) {
  return (
    <div className="talk-actions">
      <div className="talk-no">
        <Button look="white" isSmall isDisabled={!canDecline} onClick={decline} id="card-no">{t("Not now")}</Button>
      </div>
      <div className="talk-yes">{children}</div>
    </div>
  );
}

/** One line to tap in a card's list: an address, a network or a coin. */
export function CardChoice({ title, note, isMono = false, isPicked = false, id, symbol, pick }: { title: string; note?: ReactNode; isMono?: boolean; isPicked?: boolean; id: string; symbol?: ReactNode; pick: () => void }) {
  return (
    <button type="button" className="talk-choice" aria-pressed={isPicked || undefined} data-testid={id} onClick={pick}>
      {symbol}
      <span className="talk-choice-words">
        <span className={isMono ? "talk-mono" : undefined}>{title}</span>
        {note && <span className="talk-caption">{note}</span>}
      </span>
      {isPicked && <Icon name="check" size={16} />}
    </button>
  );
}

const most = 4;
/** Coins to tap, the biggest ones first. The rest of them is one tap away, so the card stays a card. */
export function CoinChoices({ prompt, coins: all, picked = null, pick }: { prompt: string; coins: readonly Coin[]; picked?: string | null; pick: (id: string) => void }) {
  const [showsAll, setShowsAll] = useState(false), within = useContext(Within);
  return (
    <div className="talk-choices" data-testid="card-coins" data-enter="fade" data-enter-wait={revealing} data-leave="quick" data-within={within}>
      <CardNote look="ink">{prompt}</CardNote>
      {(showsAll ? all : all.slice(0, most)).map((coin) => (
        <CardChoice key={coin.id} title={coin.symbol} note={isZero(coin.balance) ? coin.name : `${coins(coin.balance)} ${coin.symbol}`} isPicked={coin.id === picked} id={`card-coin-${coin.id}`} pick={() => pick(coin.id)} symbol={<span className="talk-coin"><CoinIcon coin={coin} /></span>} />
      ))}
      {!showsAll && all.length > most && (
        <button type="button" className="talk-more" data-testid="card-more-coins" onClick={() => glide(() => setShowsAll(true))}>
          {tp(all.length - most, { one: "{count} more", other: "{count} more" })}
        </button>
      )}
    </div>
  );
}

export const NetworkName = ({ network }: { network: Network }) => (
  <span className="talk-network">
    <NetworkMark network={network} />
    {network.name}
  </span>
);

/** The coin, and what happens to it. A swap shows both of its coins, and one that nobody picked is a blank one. */
export function MovePicture({ what, size = 32 }: { what: { kind: "swap"; from: string | null; to: string | null } | { kind: "sent" | "received"; coin: string | null }; size?: number }) {
  const { model } = useApp();
  const mark = (id: string | null) => (id === null ? <span className="talk-blank" /> : <CoinIcon coin={model.coin(id) ?? { symbol: "?" }} />);
  return (
    <span className="talk-move" style={{ width: size, height: size }} aria-hidden="true">
      {what.kind === "swap" ? (
        <>
          <span className="talk-move-from">{mark(what.from)}</span>
          <span className="talk-move-to">{mark(what.to)}</span>
        </>
      ) : (
        <>
          {mark(what.coin)}
          <span className="talk-move-badge">
            <Icon name={what.kind === "sent" ? "up" : "down"} size={size * 0.28} stroke={2.6} />
          </span>
        </>
      )}
    </span>
  );
}

/** Said no to, or replaced. It stays in the chat, small. */
export function Closed({ card, text = t("Okay, left as it is."), id = "card-declined" }: { card: AgentCard; text?: string; id?: string }) {
  return (
    <div className="talk-closed" data-testid={id}>
      {card.kind === "swap" && <MovePicture what={{ kind: "swap", from: card.draft.from, to: card.draft.to }} />}
      {card.kind === "send" && <MovePicture what={{ kind: "sent", coin: card.draft.coin }} />}
      <p>{text}</p>
    </div>
  );
}
