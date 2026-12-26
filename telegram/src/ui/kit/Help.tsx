import { support } from "../../support";
import type { Activity } from "../../wallet";
import { t, tn } from "../i18n";
import { Proof } from "./Proof";
import { useTrail } from "./useTrail";

/** A link opens the phone's mail app where Telegram lets it. The line under it copies the address everywhere. */
export const Mail = ({ about = [] }: { about?: readonly string[] }) => (
  <a className="mail" href={`mailto:${support}${about.length > 0 ? `?subject=${encodeURIComponent("Ryme support")}&body=${encodeURIComponent(`\n\n${about.join("\n")}`)}` : ""}`} data-testid="mail">
    {support}
  </a>
);

/** Under a move that got stuck: who to write to, and what they need to find it. The swap service knows a move by the address it was paid to. */
export function Help({ move }: { move: Activity }) {
  const references = useTrail(move)?.references ?? [];
  return (
    <section className="help" data-enter="fade" data-enter-wait={200} data-leave="" data-testid="help">
      <p className="help-text">
        {references.length > 0 ? tn("Write to {email} and add the reference below. Never send your seed phrase.", { email: <Mail about={references} /> }) : tn("Write to {email}. Never send your seed phrase.", { email: <Mail /> })}
      </p>
      {references.map((one) => (
        <Proof key={one} name={t("Reference for support")} text={one} isWhole id="help-reference" />
      ))}
      <Proof name={t("Email")} text={support} isWhole id="help-email" />
    </section>
  );
}
