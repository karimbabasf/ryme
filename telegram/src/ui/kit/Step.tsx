import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

export function Step({ state, children }: { state: "done" | "now" | "next"; children: ReactNode }) {
  return (
    <li className="step" data-state={state} aria-current={state === "now" ? "step" : undefined}>
      <span className="step-mark">{state === "done" ? <Icon name="check" size={14} stroke={2.6} /> : state === "now" ? <Spinner size={24} /> : null}</span>
      {children}
    </li>
  );
}
