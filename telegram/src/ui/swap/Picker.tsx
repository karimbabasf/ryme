import { useApp, useWallet } from "../context";
import { CoinPicker } from "../kit/CoinPicker";
import { offered } from "../model";
import { stopsSwap } from "../outages";
import { useStore } from "../store";
import type { SwapModel } from "./model";
import { t } from "../i18n";

export function Picker({ swap }: { swap: SwapModel }) {
  const { model } = useApp();
  const snapshot = useWallet((s) => s.snapshot);
  const outages = useWallet((s) => s.outages);
  const to = useStore(swap, (s) => s.to);
  return (
    <CoinPicker
      title={t("Swap into")}
      coins={offered(snapshot).filter((coin) => coin.id !== swap.from)}
      chosen={to}
      ground={swap.grounds.get}
      isPaused={(coin) => stopsSwap(outages, model.coin(swap.from), coin) !== null}
      choose={(id) => (id === to ? model.show({ at: "swap", picking: false }) : swap.choose(id))}
    />
  );
}
