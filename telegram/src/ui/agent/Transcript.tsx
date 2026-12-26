import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../context";
import { t } from "../i18n";
import { Icon } from "../kit/Icon";
import { useCopied } from "../kit/useCopied";
import { tap } from "../shell";
import { useStore } from "../store";
import { AnswerView, Arrives } from "./AnswerView";
import { type ChatThread, shownText, type Turn } from "./chat";
import { useMenu } from "./Menu";
import type { AgentModel } from "./model";
import { Reading } from "./reading";

/** Over the first line, and under the last one. */
const top = 8, bottom = 16;

/**
 * The turns of one chat. A question that was just asked goes to the top, and the answer fills the page under it, so nothing scrolls while somebody reads.
 * "To the latest" goes to the end and stays with it until a finger lands.
 */
export function Transcript({ agent, chat }: { agent: AgentModel; chat: ChatThread }) {
  const { model } = useApp();
  const { turns, asked } = useStore(chat, (s) => s), [reading] = useState(() => new Reading());
  const view = useRef<HTMLDivElement>(null), page = useRef<HTMLUListElement>(null), last = turns.at(-1);
  const [room, setRoom] = useState(0), [isScrolled, setScrolled] = useState(false);
  /** How much of a chat fits between the title and the message field, without the keyboard. */
  const fill = Math.max(0, room - top - bottom), fills = last !== undefined && last.id === asked?.turn;
  const isOpen = useRef(false);

  useLayoutEffect(() => reading.attach(view.current!, page.current!), [reading]);
  useLayoutEffect(() => {
    agent.reading = reading;
    return () => {
      if (agent.reading === reading) agent.reading = null;
    };
  }, [agent, reading]);
  useLayoutEffect(() => {
    const element = view.current!;
    const look = () => {
      if (!model.state.isTyping && !document.documentElement.hasAttribute("data-keyboard")) setRoom(element.clientHeight);
      // What is being typed in stays over the keyboard.
      const card = element.contains(document.activeElement) ? document.activeElement!.closest("[data-card]") : null;
      if (card) {
        const here = card.getBoundingClientRect(), page = element.getBoundingClientRect(), over = here.bottom + 8 - page.bottom;
        if (over > 0) element.scrollTop += Math.min(over, Math.max(0, here.top - page.top - 8));
      }
      reading.look();
    };
    const watch = new ResizeObserver(look);
    watch.observe(element);
    look();
    return () => watch.disconnect();
  }, [reading, model]);

  // The question goes to the top. Back from another tab it is there at once, and a chat that is opened to read opens at its end.
  useLayoutEffect(() => {
    const element = view.current!, isFirst = !isOpen.current;
    if (room === 0) return;
    isOpen.current = true;
    reading.letGo();
    const question = asked && page.current!.querySelector<HTMLElement>(`[data-turn="${asked.turn}"]`);
    if (question) reading.go(question.offsetTop, isFirst);
    else if (isFirst) reading.go(element.scrollHeight, true);
  }, [reading, asked, room === 0]);

  return (
    <div className="agent-talk">
      <div
        ref={view} className="scroller agent-scroller" data-testid="talk"
        onScroll={({ currentTarget: { scrollTop } }) => {
          setScrolled(scrollTop > 2);
          reading.look();
        }}
        onPointerDown={() => reading.letGo()}
        onWheel={() => reading.letGo()}
        onTouchMove={({ target }) => target !== document.activeElement && (document.activeElement as HTMLElement | null)?.blur()}
      >
        <ul ref={page} className="agent-turns">
          {turns.map((turn) => (
            <TurnView key={turn.id} turn={turn} chat={chat} agent={agent} isLast={turn === last} isAsked={turn.id === asked?.turn} page={turn === last && fills ? fill : 0} reading={reading} />
          ))}
        </ul>
      </div>
      <div className="agent-fade" data-on={isScrolled || undefined} />
      <div className="agent-fade end" />
      <ToTheLatest reading={reading} />
    </div>
  );
}

function ToTheLatest({ reading }: { reading: Reading }) {
  const isBehind = useStore(reading, (s) => s.isBehind);
  return (
    <button type="button" className="agent-latest" data-on={isBehind || undefined} aria-label={t("To the latest")} aria-hidden={!isBehind || undefined} tabIndex={isBehind ? undefined : -1} data-testid="to-latest" onClick={() => (tap(), reading.follow())}>
      <Icon name="arrowDown" size={18} />
    </button>
  );
}

/** One question with its answer. `page` is the room for the last answer, there from the start: it is blank, and the words take it. */
const TurnView = memo(function TurnView({ turn, chat, agent, isLast, isAsked, page, reading }: { turn: Turn; chat: ChatThread; agent: AgentModel; isLast: boolean; isAsked: boolean; page: number; reading: Reading }) {
  const { question, answer } = useStore(turn, (s) => s), inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isLast) return;
    const element = inner.current!, watch = new ResizeObserver(() => reading.grew(element.offsetHeight, page));
    watch.observe(element);
    return () => watch.disconnect();
  }, [isLast, page, reading]);
  return (
    <li className="agent-turn" data-turn={turn.id} data-glide={turn.id} data-last={isLast || undefined} style={page > 0 ? { minHeight: page + top } : undefined}>
      <div ref={inner} className="agent-turn-in">
        <Arrives isNew={isAsked && answer.isWorking} from={24}>
          <Mine turn={turn} question={question} chat={chat} agent={agent} />
        </Arrives>
        <AnswerView key={answer.id} answer={answer} agent={agent} isLast={isLast} />
      </div>
    </li>
  );
});

function Mine({ turn, question, chat, agent }: { turn: Turn; question: string; chat: ChatThread; agent: AgentModel }) {
  const [, copy] = useCopied();
  const { hold, more, menu } = useMenu(t("Copy or edit your message"), () => [
    { name: t("Copy"), icon: "copy", run: () => copy(turn.state.question) },
    // What was approved stays in the chat, so there is no going back to before it.
    ...(chat.canDrop(turn) && !agent.state.needsYes ? [{ name: t("Edit"), icon: "rename" as const, run: () => agent.revise(turn) }] : []),
  ], true);
  return (
    <div className="agent-mine">
      <p className="agent-bubble" data-testid="my-message" {...hold}>{shownText(question)}</p>
      {more}
      {menu}
    </div>
  );
}
