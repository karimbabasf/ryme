import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useApp, useHasSnapshot } from "../context";
import { dollars } from "../format";
import { t } from "../i18n";
import { Button } from "../kit/Button";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import { Scroller } from "../kit/Scroller";
import { held } from "../model";
import { tap, useBack } from "../shell";
import { useStore } from "../store";
import { ChatList } from "./ChatList";
import { type ChatThread, shownText } from "./chat";
import { AmountBar, Composer } from "./Composer";
import { Consent } from "./Consent";
import { ideasFor } from "./ideas";
import type { AgentModel } from "./model";
import { Transcript } from "./Transcript";
import { useAgent, useLimits } from "./useAgent";
import "../styles/agent.css";

/** The chat, with the list of chats under its left side. A pull to the right shows the list, and follows the finger. */
export function AgentPage() {
  const { agent, hasFailed, retry } = useAgent();
  if (agent) return <Chats agent={agent} />;
  if (hasFailed) {
    return (
      <div className="part-none" role="alert" data-testid="agent-failed">
        <p>{t("Agent did not load. Check that you are online.")}</p>
        <Button look="grey" onClick={retry}>{t("Try again")}</Button>
      </div>
    );
  }
  return (
    <div className="part-none late" role="status" aria-label={t("Opening Agent")}>
      <Cubes size={44} isWorking />
    </div>
  );
}

/** The chat page. Whether a field has the keyboard lives on the model and in the foot, so a keyboard draws neither this page nor Home again. */
function Chats({ agent }: { agent: AgentModel }) {
  const showsChats = useStore(agent.seat, (s) => s.showsChats);
  const chat = useStore(agent, (s) => s.open);
  const focusCalls = useStore(agent.draft, (s) => s.focusCalls);
  const field = useRef<HTMLTextAreaElement>(null), called = useRef(focusCalls);
  const pane = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);

  const show = (shows: boolean) => {
    if (shows) (document.activeElement as HTMLElement | null)?.blur();
    if (shows !== showsChats) tap();
    agent.show(shows);
  };
  const { model } = useApp();
  // To the left with the list closed is the next page, as on the others.
  const pull = usePull(pane, list, showsChats, (shows, by) => {
    if (by < 0 && !showsChats && !model.state.isTyping) return void model.turn("activity");
    show(shows);
  });
  useBack(showsChats ? () => show(false) : null);

  useEffect(() => agent.warmUp(), [agent]);
  useLayoutEffect(() => {
    if (called.current !== focusCalls) field.current?.focus();
    called.current = focusCalls;
  }, [focusCalls]);
  useEffect(
    () => () => {
      model.set({ isTyping: false });
      agent.show(false);
      if (agent.state.editing) agent.set({ editing: null });
    },
    [agent, model],
  );

  return (
    <div className="agent" {...pull}>
      <div ref={list} className="agent-list" data-shows={showsChats || undefined} inert={!showsChats}>
        <ChatList agent={agent} isShown={showsChats} close={() => show(false)} />
      </div>
      <div ref={pane} className="agent-pane" data-shows={showsChats || undefined}>
        <div className="agent-chat" inert={showsChats}>
          <Bar agent={agent} chat={chat} show={() => show(true)} focus={() => field.current?.focus()} />
          <Room key={chat?.id ?? "new"} agent={agent} chat={chat} />
          <Foot agent={agent} hasChat={chat !== null} field={field} />
        </div>
        {showsChats && <button type="button" className="agent-away" aria-label={t("Back to the chat")} data-testid="chats-away" onClick={() => show(false)} />}
      </div>
    </div>
  );
}

/** The message field, or the quick amounts while a card's field has the keyboard. */
function Foot({ agent, hasChat, field }: { agent: AgentModel; hasChat: boolean; field: RefObject<HTMLTextAreaElement | null> }) {
  const { model } = useApp();
  const editing = useStore(agent, (s) => s.editing), needsYes = useStore(agent, (s) => s.needsYes);
  const [isFocused, setFocused] = useState(false), isTyping = isFocused || editing !== null;
  useEffect(() => model.set({ isTyping }), [model, isTyping]);
  return (
    <div className="agent-foot" data-typing={isTyping || undefined}>
      {needsYes ? (
        // An old chat can still be read. The question is on the page of a new one, and its yes is where the field will be, as tall as that. So the page above
        // keeps its height when the field comes, and moves once and not twice.
        hasChat ? <button type="button" className="agent-turn-on" data-testid="agent-turn-on" onClick={() => agent.start()}>{t("Turn the agent on")}</button> : <div className="agent-field-room" data-testid="field-room"><Button isSmall onClick={() => agent.agree(true)} id="agent-agree">{t("Agree and start")}</Button></div>
      ) : editing ? (
        <AmountBar agent={agent} editing={editing} />
      ) : (
        <Composer agent={agent} field={field} onFocus={setFocused} />
      )}
    </div>
  );
}

const isEmpty = (chat: ChatThread | null) => chat === null || chat.state.turns.length === 0;

/** The words of a chat, or what stands there before the first one. */
function Room({ agent, chat }: { agent: AgentModel; chat: ChatThread | null }) {
  useStore(chat ?? nobody, (s) => s);
  return chat && !isEmpty(chat) ? <Transcript agent={agent} chat={chat} /> : <NewChat agent={agent} />;
}
/** A hook has to look at something, also where there is no chat. */
const nobody = { state: {}, subscribe: () => () => {} } as unknown as ChatThread;

function Bar({ agent, chat, show, focus }: { agent: AgentModel; chat: ChatThread | null; show: () => void; focus: () => void }) {
  const { model } = useApp();
  const title = useStore(chat ?? nobody, (s) => s.title) ?? t("Agent"), isNew = useStore(chat ?? nobody, () => isEmpty(chat));
  return (
    <header className="bar agent-bar">
      <span className="agent-bar-side">
        <button type="button" className="round" aria-label={t("Chats")} data-testid="chats" onClick={show}>
          <Icon name="chats" size={20} />
        </button>
      </span>
      <h1 key={title} className="agent-title" data-testid="chat-title">{shownText(title)}</h1>
      <span className="agent-bar-side">
        <button
          type="button" className="round agent-new-chat" aria-label={t("New chat")} disabled={isNew} data-testid="new-chat" data-keeps-keyboard=""
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            tap();
            flushSync(() => agent.start());
            focus();
          }}
        >
          <Icon name="newChat" size={20} />
        </button>
        {/* Settings, opened right at the agent's part, as on iPhone. */}
        <button type="button" className="round" aria-label={t("Agent settings")} data-testid="agent-settings" onClick={() => (tap(), model.go({ at: "agent" }))}>
          <Icon name="settings" size={20} />
        </button>
      </span>
    </header>
  );
}

/** Before the first word: what it is for, and three things to tap. Before the first of all, what goes where. */
function NewChat({ agent }: { agent: AgentModel }) {
  const { model } = useApp(), needsYes = useStore(agent, (s) => s.needsYes), limits = useLimits(agent), most = limits.mostPerMove;
  // The ideas follow the first numbers, and never a price under a finger.
  useHasSnapshot();
  const read = model.read;
  return (
    <Scroller className="agent-scroller agent-new-room">
      <div className="agent-new">
        <div className="agent-hello">
          <Cubes size={64} className="landing" />
          <h2 className="agent-hello-title">{t("What's the plan?")}</h2>
          <p className="agent-hello-text">{t("It always asks before money moves.")}{most !== null && ` ${t("A move is {amount} at most, until you change that in Settings.", { amount: dollars(most) })}`}</p>
        </div>
        {needsYes ? (
          <Consent />
        ) : (
          // Nothing until somebody knows what is in the wallet, or the ideas for an empty one would change under a finger.
          <div key={`${read !== null}`} className="trade agent-ideas">
            {read && ideasFor(held(read).filter((coin) => coin.isOffered), limits).map(({ icon, text }, i) => (
              <button key={i} type="button" className="agent-idea" data-testid={`idea-${i}`} onClick={() => agent.send(text)}>
                <Icon name={icon} size={18} />
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
    </Scroller>
  );
}

/** As on iPhone: it goes after 90 points, or after 24 when it was thrown, at 600 points a second. */
const enough = 90, thrown = { by: 24, speed: 0.6 };
/** The sides of the screen belong to the phone: Android goes back from there. */
const edge = 24;

function usePull(pane: RefObject<HTMLElement | null>, list: RefObject<HTMLElement | null>, isOut: boolean, leave: (shows: boolean, by: number) => void) {
  const drag = useRef<{ x: number; y: number; by: number; speed: number; at: number; width: number; isOn: boolean } | null>(null);
  const wasDragged = useRef(false);
  const place = (shift: number | null, width = 1) => {
    const share = shift === null ? 0 : shift / width;
    for (const part of [pane.current!, list.current!]) part.toggleAttribute("data-pulled", shift !== null);
    pane.current!.style.transform = shift === null ? "" : `translate3d(${shift}px, 0, 0)`;
    Object.assign(list.current!.style, shift === null ? { transform: "", opacity: "" } : { transform: `translate3d(${(share - 1) * 60}px, 0, 0)`, opacity: String(0.4 + share * 0.6) });
  };
  const end = (leaves: (by: number, speed: number) => boolean) => {
    const now = drag.current;
    drag.current = null;
    if (!now?.isOn) return;
    if (leaves(now.by, now.speed)) flushSync(() => leave(now.by > 0, now.by));
    // Gone along with the page, when that was the next one.
    if (pane.current) place(null);
  };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      wasDragged.current = false;
      const { target, clientX: x, clientY: y, timeStamp: at } = event, sideways = (target as Element).closest("[data-sideways]");
      // A chart and a piece of code have a drag of their own.
      if ((target as Element).closest("[data-pulls]")) return;
      // A mouse marks words. A wide table moves by itself.
      if (!event.isPrimary || event.pointerType === "mouse" || x < edge || x > innerWidth - edge || (sideways && sideways.scrollWidth > sideways.clientWidth)) return;
      drag.current = { x, y, by: 0, speed: 0, at, width: list.current!.offsetWidth, isOn: false };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const now = drag.current;
      if (!now) return;
      const by = event.clientX - now.x;
      if (!now.isOn) {
        if (Math.abs(by) < 10 || Math.abs(by) < Math.abs(event.clientY - now.y) * 1.2) return;
        now.isOn = wasDragged.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      now.speed = (by - now.by) / Math.max(1, event.timeStamp - now.at);
      now.at = event.timeStamp;
      now.by = by;
      place(Math.min(now.width, Math.max(0, (isOut ? now.width : 0) + by)), now.width);
    },
    onPointerUp: () => end((by, speed) => Math.abs(by) > enough || (Math.abs(by) > thrown.by && Math.abs(speed) > thrown.speed && Math.sign(speed) === Math.sign(by))),
    onPointerCancel: () => end(() => false),
    onClickCapture: (event: MouseEvent) => {
      if (wasDragged.current && event.detail > 0) event.stopPropagation();
    },
  };
}
