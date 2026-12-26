import { useEffect, useLayoutEffect, useRef } from "react";
import { useApp, useWallet } from "../context";
import { Brand } from "../kit/Brand";
import { Cubes } from "../kit/Cubes";
import { Icon } from "../kit/Icon";
import type { Stage as StageShape } from "../model";
import { t } from "../i18n";
import { useBack } from "../shell";
import { Picker } from "../swap/Picker";
import { SwapForm } from "../swap/SwapForm";
import { Home } from "./Home";
import { usePull } from "./pull";

/** The wallet. One column whose parts grow, shrink and trade places: nothing is pushed. */
export function Stage({ isAway, hasBar }: { isAway: boolean; hasBar: boolean }) {
  const { model } = useApp();
  const stage = useWallet((s) => s.stage);
  const swap = useWallet((s) => s.swap);
  const page = useWallet((s) => s.page);
  const scroller = useRef<HTMLDivElement>(null);
  const isReading = useWallet((s) => s.snapshot === null && !s.isStale);
  const mark = useRef<HTMLDivElement>(null);
  const isPulled = usePull(scroller, mark, stage.at === "list" && !isAway && page === null, () => model.refresh());
  useScrollWithStage(scroller, stage);

  const back = () => {
    if (stage.at === "coin") return stage.shows === "activity" ? model.show({ ...stage, shows: "chart" }) : model.show({ at: "list" });
    if (stage.at !== "swap" || !swap) return;
    if (stage.picking) return model.show({ at: "swap", picking: false });
    if (swap.state.tracked) return model.show({ at: "list" });
    model.show({ at: "coin", id: swap.opened, shows: "chart" });
  };
  useBack(stage.at === "list" ? null : back);

  return (
    <div className="stage" data-away={isAway || undefined} data-bar={hasBar || undefined} inert={page !== null || isAway}>
      {stage.at === "swap" && swap ? (
        stage.picking ? <Picker swap={swap} /> : <SwapForm swap={swap} />
      ) : (
        <>
          <header className="bar">
            <h1 className="brand">
              <Brand size={28} isWorking={isReading} />
            </h1>
            <button type="button" className="round" aria-label={t("Settings")} data-enter="fade" data-leave="" data-guide="settings" data-testid="settings" onClick={() => model.go({ at: "settings" })}>
              <Icon name="settings" size={20} />
            </button>
          </header>
          <div className="scroller" ref={scroller}>
            {stage.at === "list" && (
              <div className="pull" ref={mark} data-testid="pull" style={{ "--p": 0 } as React.CSSProperties}>
                <Cubes size={40} isWorking={isPulled} isPulled />
              </div>
            )}
            <Home stage={stage as Exclude<StageShape, { at: "swap" }>} />
          </div>
        </>
      )}
    </div>
  );
}

/** An open coin keeps the one above it in view, so it stays clear that this is still the list. Closing goes back to where you were. */
function useScrollWithStage(scroller: React.RefObject<HTMLDivElement | null>, stage: StageShape): void {
  const home = useRef(0);
  const last = useRef<StageShape>(stage);
  const id = stage.at === "coin" ? stage.id : null;
  const shows = stage.at === "coin" ? stage.shows : null;
  // Before the glide measures the new shape, and in the same frame.
  useLayoutEffect(() => {
    const view = scroller.current;
    const from = last.current;
    last.current = stage;
    if (!view) return;
    if (id === null) {
      if (from.at !== "list") view.scrollTop = home.current;
      return;
    }
    const card = view.querySelector<HTMLElement>(`[data-coin="${CSS.escape(id)}"]`);
    if (!card) return;
    const topOf = (part: HTMLElement) => offsetIn(view, part);
    if (from.at === "coin" && from.id === id) {
      // Turning a long activity list back into the chart shows its price again.
      if (view.scrollTop > topOf(card)) view.scrollTop = topOf(card);
      return;
    }
    const above = card.previousElementSibling as HTMLElement | null;
    const fits = above !== null && card.offsetHeight + above.offsetHeight <= view.clientHeight - parseFloat(getComputedStyle(view).paddingBottom);
    const first = fits ? above : card;
    view.scrollTop = first.previousElementSibling ? topOf(first) : 0;
  }, [id, shows, stage.at]);
  useEffect(() => {
    const view = scroller.current;
    if (!view || stage.at !== "list") return;
    const note = () => (home.current = view.scrollTop);
    view.addEventListener("scroll", note, { passive: true });
    return () => view.removeEventListener("scroll", note);
  }, [stage.at]);
}

/** Where a part sits in the scroller's content, whichever of its parents is positioned. Transforms of a glide on the way do not count. */
function offsetIn(view: HTMLElement, part: HTMLElement): number {
  let top = 0;
  let at: HTMLElement | null = part;
  while (at && at !== view && view.contains(at)) {
    top += at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return at === view ? top : top - view.offsetTop;
}
