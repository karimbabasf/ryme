import { memo, useRef, useState } from "react";
import type { Activity } from "../../wallet";
import { useApp, useWallet } from "../context";
import { glide } from "../glide";
import { Unread } from "../home/Unread";
import { Button } from "../kit/Button";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import { Segments } from "../kit/Segments";
import { MoveRow } from "./MoveRow";
import { t } from "../i18n";
import { days, type Filter, filterName, filters, lets, matches } from "./moves";

/** Everything that moved money, day by day. One line each, and the rest on a tap. */
export function ActivityPage() {
  const { model } = useApp();
  const history = useWallet((s) => s.history);
  const isRead = useWallet((s) => s.snapshot !== null);
  const isStale = useWallet((s) => s.isStale);
  const [filter, setFilter] = useState<Filter>("All");
  /** Null while nobody searches. */
  const [search, setSearch] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  /** The search is one round button until somebody wants it, and then it takes the place of the title. */
  const look = (starts: boolean, then?: () => void) => {
    if (!starts) model.set({ isTyping: false });
    glide(() => {
      setSearch(starts ? "" : null);
      then?.();
    });
    // In the same tap, or the phone does not bring its keyboard.
    if (starts) field.current?.focus({ preventScroll: true });
  };
  const found = (history ?? []).filter((move) => lets(filter, move) && matches(move, search ?? "", model.find));

  return (
    <>
      <header className="tab-head">
        {search === null ? (
          <h1 className="tab-title" data-enter="fade" data-enter-wait={0} data-leave="">
            {t("Activity")}
          </h1>
        ) : (
          <label className="past-search" data-enter="fade" data-enter-wait={0} data-leave="">
            <Icon name="search" size={18} />
            <input
              ref={field} className="past-search-input" aria-label={t("Search")} placeholder={t("A coin or an address")} value={search} data-testid="activity-search"
              autoCapitalize="none" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done"
              onChange={(event) => setSearch(event.target.value)} onFocus={() => model.set({ isTyping: true })} onBlur={() => model.set({ isTyping: false })}
              onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            />
          </label>
        )}
        {!!history?.length && (
          <button type="button" className="round" aria-label={search === null ? t("Search") : t("Close the search")} data-testid="activity-look" onClick={() => look(search === null)}>
            <Icon name={search === null ? "search" : "close"} size={20} />
          </button>
        )}
      </header>
      {history && isRead ? (
        history.length === 0 ? (
          <Empty />
        ) : (
          <>
            <Segments label={t("Show")} options={filters} value={filter} show={filterName} onPick={setFilter} className="filters" />
            {found.length === 0 ? (
              <div className="nothing-found">
                <p role="status">{t("Nothing like that yet.")}</p>
                <Button look="grey" id="show-all" onClick={() => look(false, () => setFilter("All"))}>
                  {t("Show everything")}
                </Button>
              </div>
            ) : (
              <List moves={found} onScroll={() => field.current?.blur()} />
            )}
          </>
        )
      ) : !isRead && isStale ? (
        <div className="scroller past">
          <Unread text={t("This phone can't reach the network, so there is nothing to show yet.")} />
        </div>
      ) : (
        <div className="part-none" role="status" aria-label={t("Reading your activity")}>
          <Cubes size={44} isWorking />
        </div>
      )}
    </>
  );
}

/** More than a screen of them. Rows further down are in their place at once, and measuring them would cost a frame. */
const gliding = 14;

function List({ moves, onScroll }: { moves: Activity[]; onScroll: () => void }) {
  const [isScrolled, setScrolled] = useState(false);
  let place = 0;
  return (
    <div className="past-room">
      <div className="scroller past" onTouchMove={onScroll} onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}>
        {days(moves).map(({ name, moves }, i) => (
          <section key={name}>
            <h2 className="past-day" data-first={i === 0 || undefined} data-glide={place < gliding ? `day-${name}` : undefined} data-enter="fade" data-leave="">
              {name}
            </h2>
            <ul>
              {moves.map((move) => (
                <Item key={move.id} move={move} glides={place++ < gliding} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="past-top" data-on={isScrolled || undefined} />
    </div>
  );
}

const Item = memo(function Item({ move, glides }: { move: Activity; glides: boolean }) {
  return (
    <li className="past-item" data-glide={glides ? `past-${move.id}` : undefined} data-enter="fade" data-leave="">
      <MoveRow move={move} />
    </li>
  );
});

function Empty() {
  const { model } = useApp();
  return (
    <div className="past-none">
      <h2 className="nothing-title">{t("Nothing here yet")}</h2>
      <p>{t("What you receive, send and swap shows up here.")}</p>
      <Button id="activity-receive" onClick={() => model.go({ at: "receive", coin: null })}>
        <Icon name="down" /> {t("button|Receive")}
      </Button>
    </div>
  );
}
