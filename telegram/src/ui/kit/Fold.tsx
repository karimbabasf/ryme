import type { ReactNode } from "react";
import { glide } from "../glide";
import { pick } from "../shell";
import { Icon } from "./Icon";

/** One line that opens to the rest of it. The card grows on the one spring and its edge uncovers what is in it. */
export function Fold({ title, isOpen, turn, id, children }: { title: string; isOpen: boolean; turn: (isOpen: boolean) => void; id: string; children: ReactNode }) {
  return (
    <div className="fold">
      <span className="ground" data-glide={id} data-glide-as="box" />
      <button type="button" className="fold-head" aria-expanded={isOpen} data-open={isOpen || undefined} data-testid={id} onClick={() => (pick(), glide(() => turn(!isOpen)))}>
        {title} <Icon name="chevronDown" size={18} />
      </button>
      {isOpen && (
        <div className="fold-rest" data-enter="fade" data-enter-wait={60} data-leave="" data-within={id}>
          {children}
        </div>
      )}
    </div>
  );
}
