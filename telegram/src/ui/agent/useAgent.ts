import { useEffect, useState, useSyncExternalStore } from "react";
import type { AgentLimits } from "../../agent/contract";
import { useApp } from "../context";
import { type AgentModel, agentOf } from "./model";

/** The chats of this wallet. Null until whoever answers has been fetched, which is a file of its own. */
export function useAgent(): { agent: AgentModel | null; hasFailed: boolean; retry: () => void } {
  const { agent: seat } = useApp().model;
  const [agent, setAgent] = useState(seat.model), [attempt, setAttempt] = useState(0), [failed, setFailed] = useState(-1);
  useEffect(() => {
    if (agent) return;
    let isWanted = true;
    agentOf(seat).then((found) => isWanted && setAgent(found), () => isWanted && setFailed(attempt));
    return () => void (isWanted = false);
  }, [seat, agent, attempt]);
  return { agent, hasFailed: failed === attempt, retry: () => setAttempt(attempt + 1) };
}

const open: AgentLimits = { isAgreed: true, maySwap: true, maySend: true, mostPerMove: null, onlyKnownPeople: false };
const never = () => () => {};
/** What they allowed it, as it is now. */
export const useLimits = ({ settings }: AgentModel): AgentLimits => useSyncExternalStore(settings?.subscribe ?? never, () => settings?.now ?? open);
