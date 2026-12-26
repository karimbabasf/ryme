import { useEffect, useState } from "react";
import { t } from "../i18n";
import { say, succeeded } from "../shell";

/** Copies, and says so for two seconds. Where a web view refuses the clipboard, an invisible field does it. */
export function useCopied(): [boolean, (text: string) => void] {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (!copyByHand(text)) return;
    }
    succeeded();
    say(t("Copied"));
    setCopied(true);
  };
  return [isCopied, (text) => void copy(text)];
}

function copyByHand(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.className = "spoken";
  document.body.append(field);
  field.select();
  const done = document.execCommand("copy");
  field.remove();
  return done;
}
