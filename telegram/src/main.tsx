import { Fragment, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createWallet } from "./engine";
import type { Phone } from "./telegram/phone";
import { openPhone } from "./telegram/phone";
import { telegram } from "./telegram/webapp";
import { App, Closed, Unreadable } from "./ui/App";
import type { AgentParts } from "./ui/agent/seat";
import { language, startLanguage } from "./ui/i18n";
import { WalletModel } from "./ui/model";
import { startShell } from "./ui/shell";
import { useStore } from "./ui/store";
import type { WalletService } from "./wallet";
import "./ui/styles/index.css";

type Wallet = { service: WalletService; face: Phone["face"]["name"]; opens?: boolean; talks?: (model: WalletModel) => void };

let sample: Wallet | null = null;
// Only `npm run dev` and a build that asks for it by name have this. Any other build has none of it, whatever mode it is in.
if (import.meta.env.VITE_SAMPLE === "1") {
  const { startSample } = await import("./sample");
  sample = await startSample();
}

/** Null where there is no safe place for a key. Rejects when the phone did not answer, which is not the same. */
async function wallet(): Promise<Wallet | null> {
  if (sample) return sample;
  const phone = await openPhone();
  if (!phone) return null;
  const service = createWallet(phone);
  return {
    service, face: phone.face.name, talks: (model) => {
      model.agent.source = agentSource(service, phone);
      model.agent.notes = phone.notes;
    },
  };
}

/** The agent's code, fetched the first time its tab or its page in Settings opens, and then kept. One that failed to come is asked for again next time. */
function agentSource(service: WalletService, phone: Phone): () => Promise<AgentParts> {
  let parts: Promise<AgentParts> | null = null;
  return () => (parts ??= import("./telegram/agent").then(({ agentParts }) => agentParts(service, phone.notes)).catch((error: unknown) => {
    parts = null;
    throw error;
  }));
}

const root = createRoot(document.getElementById("root")!);
startShell();
// Asked for at once, beside the wallet, so a language file costs the first page no extra wait.
const speaking = startLanguage(telegram()?.initDataUnsafe?.user?.language_code);

/** Everything is drawn again in a language picked in Settings. Where the person is lives in the model, so they stay there. */
function Speaking({ children }: { children: ReactNode }) {
  const locale = useStore(language, (s) => s.locale);
  return <Fragment key={locale}>{children}</Fragment>;
}

async function start(): Promise<void> {
  try {
    const [found] = await Promise.all([wallet(), speaking]);
    if (!found) return root.render(<div id="frame"><Closed isOutside={!telegram()} /></div>);
    const model = new WalletModel(found.service);
    found.talks?.(model);
    root.render(<Speaking><App model={model} face={found.face} /></Speaking>);
    await model.open(found.opens);
  } catch {
    await speaking;
    root.render(<div id="frame"><Unreadable retry={start} /></div>);
  }
}
void start();
