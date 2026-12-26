import { useState } from "react";
import { toNumber } from "../../amount";
import type { Activity, Trail } from "../../wallet";
import { useApp } from "../context";
import { type amountOf, dollars, exactOf, moment, percent } from "../format";
import { intl, t } from "../i18n";
import { glide } from "../glide";
import { Icon } from "../kit/Icon";
import { NetworkMark } from "../kit/NetworkMark";
import { Proof } from "../kit/Proof";
import { useCopied } from "../kit/useCopied";
import { useTrail } from "../kit/useTrail";
import { title } from "../words";

/**
 * Everything about one move, behind one line: what happened first, then what proves it. As on iPhone, without its explorer pages:
 * Telegram lets no Mini App link to a site where coins of other chains are used (terms 7.4).
 */
export function Details({ move }: { move: Activity }) {
  const { model } = useApp();
  const [isOpen, setOpen] = useState(false);
  const trail = useTrail(move);
  const [isCopied, copy] = useCopied();
  const facts = factsOf(move, trail, model.find), proofs = proofsOf(move, trail);
  // A move that got stuck has them in the open, right above (Help.tsx). What is copied has them always.
  const shown = move.status.kind === "held" ? proofs.filter(([, text]) => !trail?.references.includes(text)) : proofs;
  const network = move.what.kind === "sent" ? move.what.network : trail?.network;
  const report = [...facts, ...(network ? [[t("Network"), network.name] as const] : []), ...proofs].map(([name, text]) => `${name}: ${text}`).join("\n");
  return (
    <section className="good trail" data-open={isOpen || undefined} data-enter="fade" data-enter-wait={200} data-leave="">
      <button type="button" className="good-head" aria-expanded={isOpen} data-testid="details" onClick={() => glide(() => setOpen(!isOpen))}>
        {t("Details")} <Icon name={isOpen ? "chevronUp" : "chevronDown"} size={18} />
      </button>
      {isOpen && (
        <div className="trail-lines" data-enter="fade" data-enter-wait={60} data-leave="" data-testid="trail">
          <dl className="facts">
            {facts.map(([name, text]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{text}</dd>
              </div>
            ))}
            {network && (
              <div>
                <dt>{t("Network")}</dt>
                <dd className="with-mark">
                  <NetworkMark network={network} /> {network.name}
                </dd>
              </div>
            )}
          </dl>
          {shown.map(([name, text], i) => (
            <Proof key={text} name={name} text={text} isWhole={i === 0 && move.what.kind === "sent"} />
          ))}
          <button type="button" className="trail-all" data-testid="copy-all" onClick={() => copy(`Ryme\n${report}`)}>
            <Icon name={isCopied ? "check" : "copy"} size={18} /> {isCopied ? t("Copied") : t("Copy everything")}
          </button>
        </div>
      )}
    </section>
  );
}

type Line = readonly [name: string, text: string];

function factsOf(move: Activity, trail: Trail | null, find: (id: string) => Parameters<typeof amountOf>[0] | undefined): Line[] {
  const { what, status, arrived, back } = move, lines: Line[] = [[t("Status"), title(move)], [t("When"), moment(move.date)]];
  const paid = find(what.kind === "swap" ? what.from : what.coin);
  if (what.kind === "swap") {
    const to = find(what.to);
    if (paid && to) {
      lines.push([t("Paid"), exactOf(paid, what.paid)]);
      if (status.kind === "done" && what.got.units > 0n) {
        const price = toNumber(what.paid) / toNumber(what.got);
        lines.push([t("Got"), exactOf(to, what.got)], [t("Price"), `1 ${to.symbol} = ${new Intl.NumberFormat(intl(), { maximumSignificantDigits: 6 }).format(price)} ${paid.symbol}`]);
      }
    }
  } else if (paid && what.kind === "sent") {
    lines.push([t("Left your balance"), exactOf(paid, what.amount)]);
    if (arrived) lines.push([t("Arrived"), exactOf(paid, arrived)]);
  } else if (paid && what.amount) lines.push([t("Came in"), exactOf(paid, what.amount)]);
  if (back && paid) lines.push([t("Came back"), exactOf(paid, back)]);
  if (trail?.worth) {
    lines.push([t("Worth then"), dollars(trail.worth)]);
    if (trail.cost) lines.push([t("Fee"), `${dollars(trail.cost)} (${percent(trail.cost / trail.worth)})`]);
  }
  return lines;
}

const stepName = (step: "came" | "settled" | "paidOut", network: string): string =>
  step === "came" ? t("Payment in on {network}", { network }) : step === "settled" ? t("Transaction on {network}", { network }) : t("Payment out on {network}", { network });

function proofsOf({ what }: Activity, trail: Trail | null): Line[] {
  return [
    ...(what.kind === "sent" ? [[t("To"), what.to] as const] : []),
    ...(trail?.marks ?? []).map(({ step, network, hash }) => [stepName(step, network.name), hash] as const),
    ...(trail?.references ?? []).map((one) => [t("Reference for support"), one] as const),
  ];
}
