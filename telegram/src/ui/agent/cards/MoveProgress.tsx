import { useEffect, useRef, useState } from "react";
import type { CardOutcome } from "../../../agent/contract";
import type { Activity } from "../../../wallet";
import { useApp, useHasSnapshot, useWallet } from "../../context";
import { glide } from "../../glide";
import { t } from "../../i18n";
import { Button } from "../../kit/Button";
import { Cubes } from "../../kit/Cubes";
import { Icon } from "../../kit/Icon";
import { usePast, useSeen } from "../../kit/Outcome";
import { say } from "../../shell";
import { cardName, cardPlace, isBack, isOver, markOf, stand, steps, story, title, wondersAt } from "../../words";
import { CardBox, CardNote, Closed, MovePicture, said } from "./parts";
import type { CardSlot } from "./slot";

/** What was approved, on its way. The same words and the same three steps as on Home, and the same page behind it. */
export function MoveProgress({ move, again, isOld = false }: { move: Activity; again?: () => void; isOld?: boolean }) {
  const { model } = useApp();
  // A coin gets its name with the first read, and a price changes nothing here.
  useHasSnapshot();
  useSeen(move);
  usePast(wondersAt(move));
  const { what, status } = move, { kind } = status, name = nameOf(move, model.find), place = cardPlace(move, model.find), way = kind === "done" ? [] : steps(move, model.find);
  // Of a chat from before only what is new is read out.
  const told = useRef(isOld ? t("{name}. {place}", { name, place }) : "");
  useEffect(() => {
    const now = t("{name}. {place}", { name, place });
    if (told.current !== now) say((told.current = now));
  }, [name, place]);
  const mark = kind === "neverLeft" ? "stayed" : markOf(move);
  return (
    <div className="talk-progress" data-testid="move-progress" data-status={kind}>
      <button type="button" className="talk-progress-line" aria-label={t("{name}. {place}. Shows the details", { name, place })} onClick={() => model.look(move)}>
        <MovePicture what={what} size={36} />
        <span className="talk-progress-words">
          <b key={name} className="trade">{name}</b>
          <span key={place} className="trade">{place}</span>
        </span>
        <span className="talk-glyph">
          {kind === "done" ? <span className="talk-tick"><Icon name="check" size={14} /></span> : mark ? <Icon name={mark} size={18} /> : <Cubes size={24} isWorking />}
        </span>
      </button>
      {way.length > 0 && (
        <span className="move-steps talk-steps" aria-hidden="true">
          {way.map(({ text, state }) => (
            <span key={text} data-state={state} />
          ))}
        </span>
      )}
      {(isBack(move) || kind === "held") && <CardNote look="ink" id="move-story">{story(move, model.find)}</CardNote>}
      {isBack(move) && again && <Button look="white" isSmall onClick={again} id="move-again">{t("Try again")}</Button>}
    </div>
  );
}

/** "4.206 SOL to 785.90 USDC" once it is there. */
function nameOf(move: Activity, find: Parameters<typeof cardName>[1]): string {
  const { what, status } = move;
  if (status.kind === "done" && what.kind === "swap" && what.got.units > 0n) {
    const from = find(what.from), to = find(what.to);
    if (from && to) return t("{paid} to {got}", { paid: said(from, what.paid), got: said(to, what.got) });
  }
  return isBack(move) ? title(move) : cardName(move, find);
}

/** A swap or a send from before the app was closed. What the wallet knows about it comes first, and no button moves money. */
export function PastMove({ slot, outcome }: { slot: CardSlot; outcome: CardOutcome }) {
  const { model } = useApp();
  const known = useWallet((s) => (outcome.kind === "approved" ? s.history?.find(({ id }) => id === outcome.activity) : undefined));
  const [followed, setFollowed] = useState<Activity | null>(null), move = followed ?? known, id = known?.id, isOpen = known !== undefined && !isOver(known);
  useEffect(() => {
    if (!known || !isOpen) return;
    let last = known;
    return model.service.follow(known, (next) => {
      if (stand(next) === stand(last)) setFollowed(next);
      else glide(() => setFollowed(next));
      last = next;
    });
  }, [model, id, isOpen]);
  if (!move) {
    const text = { approved: t("You approved this. Activity says how it went."), declined: t("Okay, left as it is."), failed: t("This one didn't go through. Activity shows where your money is.") }[outcome.kind];
    return <Closed card={slot.card} text={text} id="past-move" />;
  }
  return (
    <CardBox card={slot.id} id="past-move">
      <MoveProgress move={move} isOld />
    </CardBox>
  );
}
