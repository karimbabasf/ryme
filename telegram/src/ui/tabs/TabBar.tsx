import { useLayoutEffect, useRef } from "react";
import { reducedMotion } from "../glide";
import { t } from "../i18n";
import { Icon, type IconName } from "../kit/Icon";
import type { Tab } from "../model";
import { circle, type Edge, inset, offsetAt, puckPath, speedAt, springs } from "./puck";

const tabs: Record<Tab, { title: () => string; icon: IconName }> = {
  wallet: { title: () => t("tab|Wallet"), icon: "wallet" },
  agent: { title: () => t("tab|Agent"), icon: "bot" },
  activity: { title: () => t("tab|Activity"), icon: "activity" },
  points: { title: () => t("tab|Points"), icon: "boxes" },
};

interface Props {
  tab: Tab;
  /** Points wait to be claimed. */
  hasNews: boolean;
  isOff: boolean;
  /** A page lies over it. */
  isCovered: boolean;
  onPick: (tab: Tab) => void;
}

/**
 * Two white pills from margin to margin: home with its name, and the three other places as icons. Nothing in it changes
 * place, only the yellow puck travels.
 */
export function TabBar({ tab, hasNews, isOff, isCovered, onPick }: Props) {
  const bar = useRef<HTMLElement>(null);
  const puck = usePuck(bar, tab);
  const button = (item: Tab) => (
    <button key={item} type="button" className={item === "wallet" ? "tab tab-home" : "tab"} aria-label={tabs[item].title()} aria-current={item === tab ? "page" : undefined} data-testid={`tab-${item}`} onClick={() => onPick(item)}>
      <span className="tab-circle" data-place={item}>
        <span className="tab-sign">
          <Icon name={tabs[item].icon} size={22} />
          {item === "points" && <span className="tab-news" data-on={hasNews || undefined} />}
        </span>
      </span>
      {item === "wallet" && <span className="tab-name">{tabs[item].title()}</span>}
    </button>
  );
  return (
    <nav ref={bar} className="tab-bar" aria-label={t("Pages")} data-off={isOff || undefined} inert={isOff || isCovered} data-enter="fade" data-leave="" data-testid="tab-bar">
      <span ref={puck} className="tab-puck" />
      {button("wallet")}
      <div className="tab-pill" data-guide="pages">{(["agent", "activity", "points"] as const).map(button)}</div>
    </nav>
  );
}

/** The edge in front gets there first and the one behind catches up. A new tap turns them around from wherever they are. */
function usePuck(bar: React.RefObject<HTMLElement | null>, tab: Tab) {
  const puck = useRef<HTMLSpanElement>(null);
  const way = useRef<{ start: number; left: Edge; right: Edge; at: number; animation: Animation | null }>(null);
  const places = () => {
    const from = bar.current!.getBoundingClientRect().left;
    return new Map([...bar.current!.querySelectorAll<HTMLElement>("[data-place]")].map((one) => [one.dataset.place as Tab, one.getBoundingClientRect().left - from]));
  };
  const go = (isStill: boolean) => {
    const all = places(), start = all.get(tab)!, last = way.current;
    const ends: [number, number] = [Math.min(...all.values()), Math.max(...all.values()) + circle];
    last?.animation?.cancel();
    const still: Edge = { from: 0, speed: 0, pull: springs.front };
    let left = still, right = still, animation: Animation | null = null;
    if (!isStill && last && last.start !== start) {
      const t = (performance.now() - last.at) / 1000, isRight = start > last.start, by = last.start - start;
      const turned = (edge: Edge, pull: number): Edge => ({ from: by + offsetAt(edge, t), speed: speedAt(edge, t), pull });
      left = turned(last.left, isRight ? springs.back : springs.front);
      right = turned(last.right, isRight ? springs.front : springs.back);
      const { keyframes, duration } = puckPath(start, left, right, ends);
      animation = puck.current!.animate(keyframes, { duration });
    }
    puck.current!.style.transform = `translate3d(${start}px, ${inset}px, 0)`;
    way.current = { start, left, right, at: performance.now(), animation };
  };
  const latest = useRef(go);
  latest.current = go;
  useLayoutEffect(() => latest.current(reducedMotion()), [tab]);
  // Another width, or the font has come: it lies where its circle lies now.
  useLayoutEffect(() => {
    let sizes = "";
    const watch = new ResizeObserver(() => {
      const now = [...places().values()].join();
      if (sizes && sizes !== now) latest.current(true);
      sizes = now;
    });
    for (const part of [bar.current!, ...bar.current!.children]) if (part !== puck.current) watch.observe(part);
    return () => watch.disconnect();
  }, []);
  return puck;
}
