import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { isMac } from "../device";
import { ratePercent } from "../format";
import { t } from "../i18n";
import { Icon } from "../kit/Icon";
import { tap } from "../shell";
import { useStore } from "../store";
import type { AgentModel, CardEditing } from "./model";

/** Grows with the words. The one round button sends, and stops what is being written. */
export function Composer({ agent, field, onFocus }: { agent: AgentModel; field: RefObject<HTMLTextAreaElement | null>; onFocus: (isFocused: boolean) => void }) {
  const text = useStore(agent.draft, (s) => s.text), isWorking = useStore(agent, (s) => s.isWorking);
  const canSend = text.trim() !== "", worked = useRef(isWorking);
  useEffect(() => {
    if (worked.current !== isWorking) tap();
    worked.current = isWorking;
  }, [isWorking]);
  useLayoutEffect(() => {
    const { style } = field.current!;
    style.height = "auto";
    style.height = `${field.current!.scrollHeight}px`;
  }, [text, field]);
  // The keyboard goes in this frame and the question comes in the next: in one frame they made one long stall. Once, however often it is tapped meanwhile.
  const sending = useRef(false);
  const send = () => {
    field.current?.blur();
    if (sending.current) return;
    sending.current = true;
    // A frame's callbacks come before it is drawn, so the second one is the next frame.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      sending.current = false;
      agent.send();
    }));
  };
  return (
    <label className="agent-composer">
      <textarea
        ref={field} className="agent-field" rows={1} value={text} placeholder={t("Ask anything")} aria-label={t("Ask anything")} data-testid="composer"
        onChange={(event) => agent.draft.set({ text: event.target.value })}
        onFocus={() => onFocus(true)}
        onBlur={() => onFocus(false)}
        onKeyDown={(event) => {
          // A Mac has a real keyboard, where Return sends.
          if (!isMac() || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (canSend && !isWorking) send();
        }}
      />
      <button
        type="button" className="agent-send" data-look={isWorking ? "stop" : canSend ? "send" : undefined} disabled={!isWorking && !canSend} aria-label={isWorking ? t("Stop") : t("button|Send")} data-testid="chat-send" data-keeps-keyboard=""
        // Stopping leaves the keyboard where it is.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => (isWorking ? agent.stop() : send())}
      >
        <span className="agent-send-face">
          {isWorking ? <span key="stop" className="agent-stop" /> : <span key="send" className="agent-go"><Icon name="arrowUp" size={18} /></span>}
        </span>
      </button>
    </label>
  );
}

/** In the place of the message field while a field on a card has the keyboard. The one for amounts has no way out of its own. */
export function AmountBar({ agent, editing }: { agent: AgentModel; editing: CardEditing }) {
  const { take, hasSome } = editing;
  return (
    // The field keeps the keyboard while one of these is tapped.
    <div className="agent-amounts" data-keeps-keyboard="" onMouseDown={(event) => event.preventDefault()}>
      {take && [25, 50, 100].map((share) => (
        <button key={share} type="button" className="agent-share" disabled={!hasSome} data-testid={share === 100 ? "amount-max" : `amount-${share}`} onClick={() => (tap(), take(share))}>
          {share === 100 ? t("Max") : ratePercent(share / 100)}
        </button>
      ))}
      <button type="button" className="agent-share done" data-testid="amount-done" onClick={() => agent.set({ editing: null })}>{t("button|Done")}</button>
    </div>
  );
}
