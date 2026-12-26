import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { glide } from "../glide";
import { t } from "../i18n";
import { Icon } from "../kit/Icon";
import { tap } from "../shell";
import { useStore } from "../store";
import { type ChatThread, shownText } from "./chat";
import { useMenu } from "./Menu";
import type { AgentModel } from "./model";

/** What the list moves for. A word that comes in is none of it. */
const usePlaces = (chats: readonly ChatThread[]): string =>
  useSyncExternalStore(
    (heard) => {
      const stops = chats.map((chat) => chat.subscribe(heard));
      return () => stops.forEach((stop) => stop());
    },
    () => chats.map(({ id, state }) => `${id} ${state.date} ${state.isPinned} ${state.title}`).join("\n"),
  );

/** Every chat, newest first, pinned ones on top. Press and hold one to pin, rename or delete it. */
export function ChatList({ agent, isShown, close }: { agent: AgentModel; isShown: boolean; close: () => void }) {
  const chats = useStore(agent, (s) => s.chats), open = useStore(agent, (s) => s.open);
  const [search, setSearch] = useState(""), [renaming, setRenaming] = useState<string | null>(null);
  usePlaces(chats);
  useEffect(() => {
    if (isShown) return;
    setSearch("");
    setRenaming(null);
  }, [isShown]);
  const groups = groupsOf(agent.found(search));
  // Hidden it changes at once. Nobody sees it, and what leaves would fade over the chat.
  const leave = isShown ? "" : undefined;
  return (
    <>
      <header className="agent-list-bar">
        <h1 className="agent-list-title">{t("Chats")}</h1>
        <button type="button" className="round agent-round-white" aria-label={t("New chat")} data-testid="list-new-chat" onClick={() => (agent.start(), close())}>
          <Icon name="newChat" size={20} />
        </button>
      </header>
      <label className="agent-search">
        <Icon name="search" size={18} />
        <input
          className="agent-search-field" type="text" value={search} placeholder={t("Search")} aria-label={t("Search")} enterKeyHint="done" autoCorrect="off" autoCapitalize="none" autoComplete="off" spellCheck={false} data-testid="chat-search"
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
        {search && (
          <button type="button" className="agent-search-clear" aria-label={t("Clear the search")} onClick={() => setSearch("")}>
            <Icon name="close" size={16} />
          </button>
        )}
      </label>
      <div className="scroller agent-scroller agent-rows" data-holds="" onTouchMove={() => (document.activeElement as HTMLElement | null)?.blur()}>
        {groups.map((group) => (
          <section key={group.name} aria-label={shownGroup(group.name)}>
            <h2 className="agent-group" data-glide={`group-${group.name}`} data-enter="fade" data-leave={leave}>{shownGroup(group.name)}</h2>
            <ul>
              {group.chats.map((chat) => (
                <li key={chat.id} data-glide={chat.id} data-enter="fade" data-leave={leave}>
                  {renaming === chat.id ? <Naming agent={agent} chat={chat} done={() => setRenaming(null)} /> : <Row agent={agent} chat={chat} isOpen={chat === open} rename={() => setRenaming(chat.id)} close={close} />}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 && <p className="agent-none">{search ? t("No chat with that in it.") : t("Your chats will be here.")}</p>}
      </div>
      <Undo agent={agent} isShown={isShown} />
    </>
  );
}

function Row({ agent, chat, isOpen, rename, close }: { agent: AgentModel; chat: ChatThread; isOpen: boolean; rename: () => void; close: () => void }) {
  const { title, isPinned } = chat.state;
  const { hold, more, menu } = useMenu(t("Pin, rename or delete {chat}", { chat: shownText(title) }), () => [
    { name: isPinned ? t("Unpin") : t("Pin"), icon: "pin", run: () => glide(() => agent.pin(chat)) },
    // At once, or a phone does not bring up the keyboard.
    { name: t("Rename"), icon: "rename", run: () => flushSync(rename) },
    { name: t("Delete"), icon: "delete", isRed: true, run: () => (tap(), glide(() => agent.delete(chat))) },
  ]);
  return (
    <div className="agent-row-room">
      <button
        type="button" className="agent-row" data-on={isOpen || undefined} aria-current={isOpen || undefined} data-testid="chat-row" {...hold}
        onClick={() => {
          agent.open(chat);
          close();
        }}
      >
        {shownText(title)}
      </button>
      {more}
      {menu}
    </div>
  );
}

function Naming({ agent, chat, done }: { agent: AgentModel; chat: ChatThread; done: () => void }) {
  const [name, setName] = useState(chat.state.title), field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const { current } = field;
    current?.focus();
    current?.setSelectionRange(current.value.length, current.value.length);
  }, []);
  return (
    <input
      ref={field} className="agent-row agent-naming" type="text" value={name} aria-label={t("Name")} enterKeyHint="done" data-testid="chat-name"
      onChange={(event) => setName(event.target.value)}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      onBlur={() => {
        agent.rename(chat, name);
        done();
      }}
    />
  );
}

/** Instead of a question before: one tap brings it back. */
function Undo({ agent, isShown }: { agent: AgentModel; isShown: boolean }) {
  const gone = useStore(agent, (s) => s.deleted);
  useEffect(() => {
    if (!gone) return;
    const timer = setTimeout(() => glide(() => agent.letGo(gone)), 6_000);
    return () => clearTimeout(timer);
  }, [agent, gone]);
  if (!gone) return null;
  return (
    <div className="agent-undo" role="status" data-enter="rise" data-enter-wait={0} data-leave={isShown ? "down" : undefined}>
      {t("Chat deleted")}
      <button type="button" className="agent-undo-button" data-testid="undo-delete" onClick={() => glide(() => agent.bringBack())}>{t("Undo")}</button>
    </div>
  );
}

/** The group's name stays English for its keys; this is what is shown. */
const shownGroup = (name: string): string => (name === "Pinned" ? t("Pinned") : name === "Today" ? t("Today") : name === "Yesterday" ? t("Yesterday") : t("Earlier"));

function groupsOf(chats: readonly ChatThread[]): { name: string; chats: ChatThread[] }[] {
  const now = new Date(), today = now.toDateString(), yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  const groupOf = ({ state: { isPinned, date } }: ChatThread) => {
    const day = new Date(date).toDateString();
    return isPinned ? "Pinned" : day === today ? "Today" : day === yesterday ? "Yesterday" : "Earlier";
  };
  const sorted = [...chats].sort((a, b) => b.state.date - a.state.date);
  return ["Pinned", "Today", "Yesterday", "Earlier"].map((name) => ({ name, chats: sorted.filter((chat) => groupOf(chat) === name) })).filter((group) => group.chats.length > 0);
}
