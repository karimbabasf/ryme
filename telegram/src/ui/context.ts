import { createContext, useContext } from "react";
import type { Phone } from "../telegram/phone";
import type { Coin, CoinId } from "../wallet";
import type { WalletModel, WalletState } from "./model";
import { useStore } from "./store";

export interface AppContext {
  model: WalletModel;
  face: Phone["face"]["name"];
}

export const App = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const app = useContext(App);
  if (!app) throw new Error("No app");
  return app;
}

export const useWallet = <Picked>(pick: (state: WalletState) => Picked): Picked => useStore(useApp().model, pick);

/** Is there anything yet: changes once when the first numbers come and once when they go, and never with a price. */
export const useHasSnapshot = (): boolean => useWallet((s) => s.snapshot !== null);

/** One coin as it is now. Drawn again when what it shows changes, its price or what is held, and not with every read of the others. */
export function useCoin(id: CoinId | null | undefined): Coin | undefined {
  const { model } = useApp();
  useWallet((s) => {
    const coin = id ? s.snapshot?.coins.find((one) => one.id === id) : undefined;
    return coin && `${coin.price} ${coin.dayChange} ${coin.balance.units}/${coin.balance.scale} ${coin.spendable.units}/${coin.spendable.scale}`;
  });
  return id ? model.coin(id) : undefined;
}
