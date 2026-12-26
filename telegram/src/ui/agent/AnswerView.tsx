import { memo, type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AgentTrouble } from "../../agent/contract";
import { useWallet } from "../context";
import { isMac } from "../device";
import { time } from "../format";
import { glide } from "../glide";
import { t } from "../i18n";
import { Cubes } from "../kit/Cubes";
import { Icon, type IconName } from "../kit/Icon";
import { Spinner } from "../kit/Spinner";
import { useCopied } from "../kit/useCopied";
import { revealing } from "../motion";
import { useStore } from "../store";
import type { Answer, Steps } from "./answer";
import { ChartCard } from "./cards/ChartCard";
import { PastMove } from "./cards/MoveProgress";
import { ReceiveCard } from "./cards/ReceiveCard";
import { SendCard } from "./cards/SendCard";
import { AccountCard, BalanceCard, NewsCard, PriceCard, StoryCard } from "./cards/Shown";
import type { CardSlot } from "./cards/slot";
import { SwapCard } from "./cards/SwapCard";
import type { AgentModel } from "./model";
import { arrive } from "./slide";
import { when } from "./when";
import { WritingView } from "./WritingView";

/** Its parts, in the order they came. A word changes only the paragraph it lands in. */
export const AnswerView = memo(function AnswerView({ answer, agent, isLast }: { answer: Answer; agent: AgentModel; isLast: boolean }) {
  const { parts, trouble, isThinking, state } = useStore(answer, (s) => s);
  return (
    <div className="agent-answer">
      {parts.map((part) => (
        <div key={part.id} data-glide={part.id}>
          {part.kind === "steps" ? <StepsLine steps={part.steps} /> : part.kind === "words" ? <WritingView writing={part.words} /> : <Arrives isNew={answer.isWorking} from={12}><CardView slot={part.slot} agent={agent} isLast={isLast} /></Arrives>}
        </div>
      ))}
      {isThinking && <Now title={t("Thinking")} />}
      {trouble && <p className="agent-trouble" role="alert" data-testid="trouble">{troubleText(trouble)}</p>}
      {state === "stopped" && <p className="talk-small dim">{t("You stopped this.")}</p>}
      {state !== "working" && isLast && <AnswerButtons answer={answer} agent={agent} />}
    </div>
  );
});

function CardView({ slot, agent, isLast }: { slot: CardSlot; agent: AgentModel; isLast: boolean }) {
  // Approved, and the app was closed before anybody could write that down. The wallet knows it.
  const paid = useWallet((s) => (slot.isSaved && slot.money ? s.history?.find(({ card }) => card === slot.id)?.id : undefined));
  if (slot.past) return <PastMove slot={slot} outcome={slot.past} />;
  if (paid && !slot.money?.wasApproved) return <PastMove slot={slot} outcome={{ kind: "approved", activity: paid }} />;
  const { live, id } = slot;
  switch (live.kind) {
    case "swap": return <SwapCard card={live.card} agent={agent} isLast={isLast} />;
    case "send": return <SendCard card={live.card} agent={agent} isLast={isLast} />;
    case "receive": return <ReceiveCard card={live.card} id={id} isLast={isLast} />;
    case "balance": return <BalanceCard />;
    case "price": return <PriceCard card={live.card} id={id} />;
    case "chart": return <ChartCard chart={live.chart} id={id} />;
    case "story": return <StoryCard story={live.story} id={id} />;
    case "address": return <AccountCard story={live.story} id={id} />;
    case "news": return <NewsCard items={live.items} id={id} />;
  }
}

/** Comes up into its place when it is new, and is just there in an old chat. */
export function Arrives({ isNew, from, children }: { isNew: boolean; from: number; children: ReactNode }) {
  const element = useRef<HTMLDivElement>(null), [came] = useState(isNew);
  useLayoutEffect(() => {
    if (came) arrive(element.current!, from);
  }, []);
  return <div ref={element}>{children}</div>;
}

/** Whether money has moved on one of its cards, whatever came of it since. */
const useMoved = (answer: Answer): boolean =>
  useSyncExternalStore(
    (heard) => {
      const stops = answer.cards.map((card) => card.subscribe(heard));
      return () => stops.forEach((stop) => stop());
    },
    () => answer.hasMovedMoney,
  );

function AnswerButtons({ answer, agent }: { answer: Answer; agent: AgentModel }) {
  const [isCopied, copy] = useCopied(), hasMoved = useMoved(answer), needsYes = useStore(agent, (s) => s.needsYes), { source } = answer;
  return (
    <div className="agent-tools" data-glide={`tools-${answer.id}`}>
      {source && <Small title={t("Copy")} icon={isCopied ? "check" : "copy"} run={() => copy(source)} />}
      {!hasMoved && !needsYes && <Small title={t("Try again")} icon="refund" id="retry" run={() => agent.retry()} />}
    </div>
  );
}
const Small = ({ title, icon, id, run }: { title: string; icon: IconName; id?: string; run: () => void }) => (
  <button type="button" className="agent-tool" aria-label={title} data-testid={id} onClick={run}>
    <Icon name={icon} size={16} />
  </button>
);

const Now = ({ title }: { title: string }) => (
  <span className="agent-now">
    <Cubes size={22} isWorking />
    <span key={title} className="agent-shimmer">{title}</span>
  </span>
);

/** What it did, in one line. The line says the step it is at, and opens to all of them. */
function StepsLine({ steps }: { steps: Steps }) {
  const { all, hasEnded } = useStore(steps, (s) => s), [isOpen, setOpen] = useState(false), { current } = steps;
  return (
    <div>
      <button type="button" className="agent-steps" aria-expanded={isOpen} data-testid="steps-line" onClick={() => glide(() => setOpen(!isOpen))}>
        {current ? <Now title={current.title} /> : <span className="agent-past">{steps.past}</span>}
        <Icon name="chevronDown" size={14} />
      </button>
      {isOpen && (
        <ul className="agent-details" data-enter="fade" data-enter-wait={revealing} data-leave="quick">
          {all.map((step) => (
            <li key={step.id} className="agent-detail">
              <span className="agent-detail-mark">{step.detail !== null || hasEnded ? <Icon name={step.hasMissed ? "close" : "check"} size={13} /> : <Spinner size={13} />}</span>
              {step.detail ?? step.title}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function troubleText(trouble: AgentTrouble): string {
  switch (trouble.kind) {
    case "offline": return t("No answer came, because the network is not there. Try again in a moment.");
    case "busy": return t("Too many people are asking right now. Try again in a moment.");
    case "dailyLimit": return t("That was the last answer for today. You can ask again {when}, from {time}.", { when: when(trouble.until), time: time(new Date(trouble.until)) });
    case "notPrivate":
      return isMac()
        ? t("This Mac could not make sure that nobody else can read along, so your message was not sent. Try again in a moment.")
        : t("This phone could not make sure that nobody else can read along, so your message was not sent. Try again in a moment.");
    case "outOfDate":
      return isMac()
        ? t("This Mac checks the model against a list that is out of date now, so your message was not sent. Try again later.")
        : t("This phone checks the model against a list that is out of date now, so your message was not sent. Try again later.");
    case "openAgain": return t("Telegram says who you are when Ryme opens, and that was too long ago. Close Ryme and open it again, then ask once more.");
  }
}
