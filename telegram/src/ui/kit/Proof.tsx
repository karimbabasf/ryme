import { shortHash } from "../format";
import { t } from "../i18n";
import { Icon } from "./Icon";
import { useCopied } from "./useCopied";

/** One line to copy with a tap. Long things are shortened to look at and whole when copied. */
export function Proof({ name, text, isWhole = false, id = "proof" }: { name: string; text: string; isWhole?: boolean; id?: string }) {
  const [isCopied, copy] = useCopied();
  return (
    <button type="button" className="proof" data-testid={id} aria-label={t("{name}: {text}. Copy it", { name, text })} onClick={() => copy(text)}>
      <span>
        <span className="proof-name">{name}</span>
        <span className="proof-text">{isWhole ? text : shortHash(text)}</span>
      </span>
      <span className="proof-copy">
        <Icon name={isCopied ? "check" : "copy"} size={16} />
      </span>
    </button>
  );
}
