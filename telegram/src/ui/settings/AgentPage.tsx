import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { summary } from "../agent/Consent";
import type { AgentModel } from "../agent/model";
import { useAgent, useLimits } from "../agent/useAgent";
import { useApp } from "../context";
import { isMac } from "../device";
import { glide } from "../glide";
import { intl, t, tp } from "../i18n";
import { Button } from "../kit/Button";
import { Icon, type IconName } from "../kit/Icon";
import { PageTitle } from "../kit/PageFrame";
import { Segments } from "../kit/Segments";
import { revealing } from "../motion";
import { pick, tap, useBack } from "../shell";
import { useStore } from "../store";
import "../styles/agent.css";

/** What the agent may do, what it remembers, and the ways to be rid of it. */
export function AgentSettingsPage() {
  const { model } = useApp(), { agent, hasFailed, retry } = useAgent();
  useBack(() => model.go({ at: "settings" }));
  return (
    <>
      <PageTitle text={t("Agent")} glide="title-agent" />
      <div className="scroller form settings agent-set">
        {agent?.settings ? <Panel agent={agent} /> : (
          <section className="card solid" role="status">
            <p className="agent-set-text">{agent ? t("The agent isn't switched on yet.") : hasFailed ? t("This page did not load. Check that you are online.") : t("One moment")}</p>
            {hasFailed && <Button look="white" onClick={retry}>{t("Try again")}</Button>}
          </section>
        )}
      </div>
    </>
  );
}

const most = ["none", 10, 100, 1000] as const;
const whole = new Map<string, Intl.NumberFormat>();
/** "$1,000": a limit is whole dollars. */
const wholeDollars = (value: number): string => {
  let format = whole.get(intl());
  if (!format) whole.set(intl(), (format = new Intl.NumberFormat(intl(), { style: "currency", currency: "USD", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 })));
  return format.format(value);
};

function Panel({ agent }: { agent: AgentModel }) {
  const { isAgreed, maySwap, maySend, mostPerMove, onlyKnownPeople } = useLimits(agent), { settings } = agent;
  const facts = useStore(agent, (s) => s.facts), count = useStore(agent, (s) => s.chats.length);
  return (
    <>
      <section className="card solid" data-glide="set-on">
        <Switch icon="bot" title={t("Agent")} isOn={isAgreed} turn={(isOn) => glide(() => agent.agree(isOn))} id="agent-on" />
        <p key={`${isAgreed}`} className="agent-set-text trade">{isAgreed ? summary() : isMac() ? t("Off. Nothing is sent, and your chats stay on this Mac.") : t("Off. Nothing is sent, and your chats stay on this phone.")}</p>
      </section>
      {isAgreed && (
        <>
          <section className="card solid" data-glide="set-may" data-enter="fade" data-enter-wait={revealing} data-leave="quick">
            <Switch icon="swap" title={t("Swaps")} isOn={maySwap} turn={(isOn) => settings!.change({ maySwap: isOn })} id="agent-swaps" />
            <Switch icon="up" title={t("Sends")} isOn={maySend} turn={(isOn) => settings!.change({ maySend: isOn })} id="agent-sends" />
            <p className="agent-set-text">{t("It only gets them ready. Nothing moves until you approve it.")}</p>
          </section>
          <Folded title={t("Limits")} id="agent-limits">
            <p className="agent-set-text">{t("Most per move")}</p>
            <Segments
              className="spans agent-most" label={t("Most per move")} options={most} value={mostPerMove ?? "none"} show={(one) => (one === "none" ? t("No limit") : wholeDollars(one))} spoken={(one) => (one === "none" ? t("No limit") : t("{amount} at most", { amount: wholeDollars(one) }))}
              onPick={(one) => settings!.change({ mostPerMove: one === "none" ? null : one })}
            />
            <Switch title={t("Send only to people I've paid")} isOn={onlyKnownPeople} turn={(isOn) => settings!.change({ onlyKnownPeople: isOn })} id="agent-paid-before" />
          </Folded>
        </>
      )}
      <Folded title={t("What it remembers")} id="agent-facts">
        {facts.length === 0 ? (
          <p className="agent-set-text" data-testid="agent-no-facts">{t("Nothing yet. Tell it something like “remember that I buy ETH on Fridays”.")}</p>
        ) : (
          <ul>
            {facts.map((fact) => (
              <li key={fact} className="agent-fact" data-glide={`fact-${fact}`} data-leave="">
                <span className="talk-stranger" data-testid="agent-fact">{fact}</span>
                <button type="button" className="round talk-round" aria-label={t("Forget: {fact}", { fact })} data-testid="agent-forget" onClick={() => (tap(), glide(() => agent.forgetFact(fact)))}>
                  <Icon name="delete" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Folded>
      <Folded title={t("Delete all chats")} id="agent-delete">
        <p className="agent-set-text" data-testid="agent-delete-note">{count === 0
            ? isMac() ? t("There are no chats on this Mac.") : t("There are no chats on this phone.")
            : isMac() ? t("They are only on this Mac, so nobody can bring them back. What it remembers stays.") : t("They are only on this phone, so nobody can bring them back. What it remembers stays.")}</p>
        {count > 0 && (
          <button type="button" className="button white agent-set-delete" data-testid="agent-delete-sure" onClick={() => (tap(), glide(() => agent.deleteChats()))}>
            {tp(count, { one: "Delete {count} chat", other: "Delete {count} chats" })}
          </button>
        )}
      </Folded>
    </>
  );
}

function Switch({ icon, title, isOn, turn, id }: { icon?: IconName; title: string; isOn: boolean; turn: (isOn: boolean) => void; id: string }) {
  return (
    <label className="agent-switch">
      {icon && <span className="row-mark"><Icon name={icon} size={20} /></span>}
      <span className="agent-switch-name">{title}</span>
      <input type="checkbox" role="switch" checked={isOn} data-testid={id} onChange={(event) => (pick(), turn(event.target.checked))} />
      <span className="agent-switch-track" aria-hidden="true" />
    </label>
  );
}

/** Opens in sight also when it is the last card of a long page. */
function Folded({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  const [isOpen, setOpen] = useState(false), card = useRef<HTMLElement>(null);
  const fold = () =>
    glide(() => {
      flushSync(() => setOpen(!isOpen));
      const scroller = card.current!.closest(".scroller")!, end = parseFloat(getComputedStyle(scroller).paddingBottom), over = card.current!.getBoundingClientRect().bottom + end - scroller.getBoundingClientRect().bottom;
      if (!isOpen && over > 0) scroller.scrollTop += over;
    });
  return (
    <section ref={card} className="card agent-folded" data-glide={`set-${id}`}>
      <span className="ground" data-glide={`ground-${id}`} data-glide-as="box" />
      <button type="button" className="agent-folded-line" aria-expanded={isOpen} data-testid={id} onClick={fold}>
        {title}
        <Icon name="chevronDown" size={18} />
      </button>
      {isOpen && <div className="agent-folded-room" data-enter="fade" data-enter-wait={revealing} data-leave="quick" data-within={`ground-${id}`}>{children}</div>}
    </section>
  );
}
