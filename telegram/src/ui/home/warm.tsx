import { createRoot } from "react-dom/client";
import type { Coin } from "../../wallet";
import { App, type AppContext } from "../context";
import { OpenCoin } from "./OpenCoin";

let isWarm = false;

/**
 * Lays out and draws one open coin beyond the edge while nobody is waiting, and drops it. Styles, layout and the big
 * digits are then ready: without this, the first tap loses a frame on a slow phone.
 */
export function warmUp(app: AppContext, coin: Coin): void {
  if (isWarm) return;
  isWarm = true;
  const idle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 400));
  idle(() => {
    const host = document.createElement("div");
    host.className = "warm";
    host.inert = true;
    host.setAttribute("aria-hidden", "true");
    document.body.append(host);
    const root = createRoot(host);
    root.render(
      <App value={app}>
        <OpenCoin coin={coin} shows="chart" scrub={null} onScrub={() => {}} />
      </App>,
    );
    setTimeout(() => {
      root.unmount();
      host.remove();
    }, 500);
  });
}
