import type { MouseEvent, ReactNode } from "react";
import { Spinner } from "./Spinner";

interface Props {
  look?: "yellow" | "grey" | "plain" | "white";
  isBusy?: boolean;
  isDisabled?: boolean;
  /** 44 tall, for a card in the chat. */
  isSmall?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  id?: string;
  children: ReactNode;
  glide?: string;
}

export function Button({ look = "yellow", isBusy = false, isDisabled = false, isSmall = false, onClick, id, children, glide }: Props) {
  return (
    <button type="button" className={`button ${look}${isSmall ? " small" : ""}`} disabled={isDisabled} aria-busy={isBusy || undefined} data-testid={id} data-glide={glide} onClick={isBusy ? undefined : onClick}>
      {isBusy && <Spinner size={20} />}
      {children}
    </button>
  );
}
