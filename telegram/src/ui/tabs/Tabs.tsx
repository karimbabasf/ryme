import { type ReactNode, useEffect } from "react";
import { useApp, useWallet } from "../context";
import { Stage } from "../home/Stage";
import type { Tab } from "../model";
import { useBack } from "../shell";
import { useStore } from "../store";
import { ActivityPart, AgentPart, fetchParts, PointsPart } from "./Part";
import { besideOf, useSideSwipe } from "./swipe";
import { TabBar } from "./TabBar";

/** The four pages and the bar that floats over them. Home stays alive under the others, so it is as it was left. A keyboard draws only the bar again. */
export function Tabs() {
  const { model } = useApp();
  const tab = useWallet((s) => s.tab);
  const page = useWallet((s) => s.page);
  const isSwapping = useWallet((s) => s.swap !== null);
  const showsChats = useStore(model.agent, (s) => s.showsChats);
  useStore(model.points, (s) => s);
  const isRead = useWallet((s) => s.snapshot !== null);
  useEffect(() => {
    if (isRead) void fetchParts();
  }, [isRead]);
  // A page that goes takes its keyboard along.
  useEffect(() => () => model.set({ isTyping: false }), [model, tab]);
  useBack(tab === "wallet" ? null : () => model.turn("wallet"));
  return (
    <>
      <Stage isAway={tab !== "wallet"} hasBar={!(tab === "wallet" && isSwapping) && !(tab === "agent" && showsChats)} />
      {tab !== "wallet" && (
        <TabRoom key={tab} tab={tab} isCovered={page !== null}>
          {tab === "activity" ? <ActivityPart /> : tab === "agent" ? <AgentPart /> : <PointsPart />}
        </TabRoom>
      )}
      <Bottom tab={tab} isCovered={page !== null} isSwapping={isSwapping} showsChats={showsChats} />
    </>
  );
}

/** The agent and the points leave room for the bar by themselves, and the points bring their own main. The page itself is not drawn again for a keyboard. */
function TabRoom({ tab, isCovered, children }: { tab: Exclude<Tab, "wallet">; isCovered: boolean; children: ReactNode }) {
  const isTyping = useWallet((s) => s.isTyping);
  const Room = tab === "points" ? "div" : "main";
  return (
    <Room className="tab-page" data-tab={tab} data-bar={(!isTyping && tab === "activity") || undefined} inert={isCovered}>
      {children}
    </Room>
  );
}

/** The bar, the fade over the page under it, and the swipe to the page beside. */
function Bottom({ tab, isCovered, isSwapping, showsChats }: { tab: Tab; isCovered: boolean; isSwapping: boolean; showsChats: boolean }) {
  const { model } = useApp();
  const isTyping = useWallet((s) => s.isTyping);
  const isList = useWallet((s) => s.stage.at === "list");
  // A swipe to the side goes to the page beside. What is under the finger comes first: a chart pans, a card slides, and the chat list opens to the right.
  useSideSwipe(!isTyping && !isSwapping && isList && !isCovered, (side) => {
    const next = besideOf(tab, side, showsChats);
    if (next) model.turn(next);
  });
  // A swap has its own button down there, and the list of chats its own way out.
  const hasBar = !isTyping && !(tab === "wallet" && isSwapping) && !(tab === "agent" && showsChats);
  return (
    <>
      {/* The chat ends above the bar by itself, and its text field must not fade. The points are black there, and have a fade of their own. */}
      <div className="tab-fade" data-off={!hasBar || tab === "agent" || tab === "points" || undefined} />
      <TabBar tab={tab} hasNews={model.points.hasNews} isOff={!hasBar} isCovered={isCovered} onPick={(next) => model.turn(next)} />
    </>
  );
}
