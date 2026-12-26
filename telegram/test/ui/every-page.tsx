import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { zero } from "../../src/amount";
import { sampleWallet } from "../../src/sample/wallet";
import { App } from "../../src/ui/App";
import { App as Context } from "../../src/ui/context";
import { WalletModel, type WalletState } from "../../src/ui/model";
import { Review } from "../../src/ui/send/Review";
import { SendModel } from "../../src/ui/send/model";
import { fetchParts } from "../../src/ui/tabs/Part";
import type { WalletSnapshot } from "../../src/wallet";

function freshRoot() {
  document.getElementById("root")?.remove();
  const host = Object.assign(document.createElement("div"), { id: "root" });
  document.body.prepend(host);
  return { host, root: createRoot(host) };
}

/** Opens Send, Receive and Swap from every coin, and from none, over everything that can be known about the balances. Runs in the page. */
export async function everyPage(): Promise<{ seen: number; bare: string[] }> {
  const bare: string[] = [], stay = new Promise<never>(() => {});
  let seen = 0;
  await fetchParts();
  for (const state of ["full", "empty", "coming", "stranger", "unpriced", "gram"] as const) {
    const service = sampleWallet(state, true), read = await service.snapshot();
    const known: Record<string, [Pick<WalletState, "snapshot" | "isStale">, WalletSnapshot | null]> = {
      "just read": [{ snapshot: read, isStale: false }, read],
      "read before the network went": [{ snapshot: read, isStale: true }, read],
      "being read, and known from before": [{ snapshot: null, isStale: false }, read],
      "being read for the first time": [{ snapshot: null, isStale: false }, null],
      "never read, and no network": [{ snapshot: null, isStale: true }, null],
    };
    for (const [name, [now, last]] of Object.entries(known)) {
      const { host, root } = freshRoot();
      for (const coin of [...read.coins.map(({ id }) => id), null]) {
        for (const door of ["send", "receive", "swap"] as const) {
          // No row of it is on screen, so nothing of it can be tapped.
          if (door === "swap" && (coin === null || !last)) continue;
          const model = new WalletModel({ ...service, lastSnapshot: () => last, snapshot: () => stay });
          model.set({ ...now, door: "open" });
          flushSync(() => root.render(<App key={`${coin} ${door}`} model={model} face="Face ID" />));
          if (door === "swap") model.startSwap(coin!);
          else model.go({ at: door, coin });
          const page = host.querySelector(door === "swap" ? ".stage" : ".page"), title = page?.querySelector(".page-title")?.textContent;
          const body = [...(page?.querySelectorAll(".scroller, .foot") ?? [])].map((part) => part.textContent!.trim() + (part.querySelector(".bone") ? "bones" : "")).join("");
          if (title?.toLowerCase() !== door || body.length < 5) bare.push(`${state}, ${name}: ${door} ${coin ?? "from home"}`);
          seen += 1;
        }
      }
      root.unmount();
    }
  }
  return { seen, bare };
}

/** All of a coin is approved and gone, the answer is still out, and a read finds none of it left. What the last button says then, for a swap and a send. */
export async function whileItGoes(): Promise<string[]> {
  const never = async (...all: unknown[]) => {
    await Promise.resolve();
    (all[3] as () => void)();
    return new Promise<never>(() => {});
  };
  const said: string[] = [];
  for (const kind of ["swap", "send"] as const) {
    const service = sampleWallet("full", true), model = new WalletModel({ ...service, swap: never, send: never }), { host, root } = freshRoot();
    model.set({ door: "open", hasFace: true, snapshot: await service.snapshot() });
    const until = async (isSo: () => boolean) => { for (let turn = 0; turn < 100 && !isSo(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 20)); };
    if (kind === "swap") {
      root.render(<App model={model} face="Face ID" />);
      model.startSwap("eth");
      model.state.swap!.take(100);
      await until(() => model.state.swap!.isReady);
    } else {
      const send = new SendModel(model, "usdc");
      send.readAddress("0x52908400098527886E0F7030069857D2E4169EE7");
      send.pickNetwork(send.choices()[0]!);
      send.max();
      await send.review();
      root.render(<Context value={{ model, face: "Face ID" }}><Review send={send} /></Context>);
    }
    const button = () => host.querySelector<HTMLButtonElement>(".foot button");
    await until(() => button()?.disabled === false);
    button()!.click();
    await until(() => /ing$/.test(button()!.textContent!));
    const { snapshot } = model.state;
    flushSync(() => model.set({ snapshot: { ...snapshot!, coins: snapshot!.coins.map((coin) => ({ ...coin, balance: zero, spendable: zero })) } }));
    said.push(button()!.textContent!);
    root.unmount();
  }
  return said;
}
