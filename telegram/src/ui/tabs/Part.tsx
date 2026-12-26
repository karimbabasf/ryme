import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import { useApp } from "../context";
import { t } from "../i18n";
import { Button } from "../kit/Button";
import { Cubes } from "../kit/Cubes";
import { PageTitle } from "../kit/PageFrame";
import { useBack } from "../shell";

const loads: (() => Promise<unknown>)[] = [];
/** Once the wallet is on screen, so that a tab opens at once. One that fails is asked for again by its tap. */
export const fetchParts = () => Promise.all(loads.map((load) => load().catch(() => undefined)));

/** The guide through the app. */
export const fetchGuide = () => import("../guide/Guide").then((m) => m.Guide);
loads.push(fetchGuide);

/** One that lies over the others has no bar under it, so it needs its title and a way back before it is here too. */
function Over({ title, children }: { title: string; children: ReactNode }) {
  const { model } = useApp();
  useBack(() => model.go(null));
  return (
    <>
      <PageTitle text={title} />
      {children}
    </>
  );
}

/** A page that is fetched when it is wanted, so that the first load stays small. Once it is here it stays. `name` is its title in the language of now. */
function part<Props extends object>(name: () => string, fetch: () => Promise<ComponentType<Props>>, isOver = false) {
  let Page: ComponentType<Props> | null = null;
  const load = async () => (Page ??= await fetch());
  loads.push(load);
  function Part(props: Props) {
    const [state, setState] = useState<"waiting" | "here" | "failed">(Page ? "here" : "waiting");
    useEffect(() => {
      if (state !== "waiting") return;
      let isWanted = true;
      load().then(() => isWanted && setState("here"), () => isWanted && setState("failed"));
      return () => void (isWanted = false);
    }, [state]);
    if (state === "here" && Page) return <Page {...props} />;
    const none =
      state === "failed" ? (
        <div className="part-none" role="alert" data-testid="part-failed">
          <p>{t("{name} did not load. Check that you are online.", { name: name() })}</p>
          <Button look="grey" onClick={() => setState("waiting")} id="part-again">
            {t("Try again")}
          </Button>
        </div>
      ) : (
        <div className="part-none late" role="status" aria-label={t("Opening {name}", { name: name() })}>
          <Cubes size={44} isWorking />
        </div>
      );
    return isOver ? <Over title={name()}>{none}</Over> : none;
  }
  return Part;
}

export const ActivityPart = part(() => t("Activity"), () => import("../activity/ActivityPage").then((m) => m.ActivityPage));
export const AgentPart = part(() => t("Agent"), () => import("../agent/AgentPage").then((m) => m.AgentPage));
export const AgentSettingsPart = part(() => t("Agent"), () => import("../settings/AgentPage").then((m) => m.AgentSettingsPage));
// The cubes' program is made as soon as the page is here, before anybody opens it.
export const PointsPart = part(() => t("Points"), () => import("../points/PointsPage").then((m) => (m.prepareCubes(), m.PointsPage)));
export const ReceivePart = part(() => t("Receive"), () => import("../receive/ReceivePage").then((m) => m.ReceivePage), true);
export const TermsPart = part(() => t("Terms"), () => import("../settings/Terms").then((m) => m.Terms));
