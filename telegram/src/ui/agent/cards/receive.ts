import type { Activity, CoinId, Deposit, Network, WalletProblem } from "../../../wallet";
import { glide } from "../../glide";
import type { WalletModel } from "../../model";
import { isCalledOff, problemOf } from "../../problems";
import { succeeded } from "../../shell";
import { Store } from "../../store";
import { isOver } from "../../words";

/** `resting` is one from an earlier day: the address it had is gone, and a new one only comes when it is asked for. */
type Load = { kind: "resting" } | { kind: "waiting" } | { kind: "ready"; deposit: Deposit } | { kind: "failed"; problem: WalletProblem };

/** An address to pay to, and whoever watches it. It keeps the address while the page comes and goes, so a chat that is opened again never shows another one than the one that was shared. */
export class ReceiveCardModel extends Store<{ network: Network | null; load: Load; arrival: Activity | null }> {
  readonly coin: CoinId;
  private wallet: WalletModel | null = null;
  private work: AbortController | null = null;
  private unwatch: (() => void) | null = null;

  constructor(coin: CoinId, network: Network | null, isResting = false) {
    super({ network, load: { kind: isResting ? "resting" : "waiting" }, arrival: null });
    this.coin = coin;
  }

  /** The address under its own coin and network only. */
  get deposit(): Deposit | null {
    const { load, network } = this.state;
    return load.kind === "ready" && load.deposit.coin === this.coin && load.deposit.network.id === network?.id ? load.deposit : null;
  }

  see(wallet: WalletModel): void {
    this.wallet = wallet;
    void this.run();
  }
  leave(): void {
    this.work?.abort();
    this.unwatch?.();
    this.work = this.unwatch = null;
  }

  pick(next: Network): void {
    const isOther = this.state.network?.id !== next.id;
    glide(() => this.set({ network: next, ...(isOther && { load: { kind: "waiting" as const }, arrival: null }) }));
    void this.run();
  }
  renew(): void {
    glide(() => this.set({ load: { kind: "waiting" }, arrival: null }));
    void this.run();
  }

  private async run(): Promise<void> {
    this.leave();
    const { wallet } = this, found = wallet?.coin(this.coin);
    if (!wallet || !found || this.state.load.kind === "resting") return;
    const said = this.state.network ?? (found.networks.length === 1 ? found.networks[0]! : null), network = found.networks.find(({ id }) => id === said?.id) ?? null;
    if (network?.id !== this.state.network?.id) this.set({ network });
    if (!network) return;
    const { signal } = (this.work = new AbortController());
    if (!this.deposit) {
      if (this.state.load.kind !== "waiting") this.set({ load: { kind: "waiting" } });
      try {
        const deposit = await wallet.service.deposit(this.coin, network, signal);
        if (signal.aborted) return;
        glide(() => this.set({ load: { kind: "ready", deposit } }));
      } catch (error) {
        if (!signal.aborted && !isCalledOff(error)) glide(() => this.set({ load: { kind: "failed", problem: problemOf(error) } }));
        return;
      }
    }
    const { deposit } = this, { arrival } = this.state;
    if (!deposit || deposit.life.kind !== "once" || deposit.life.until.getTime() <= Date.now() || (arrival && isOver(arrival))) return;
    this.unwatch = wallet.service.arrivals(deposit, (next) => {
      if (signal.aborted) return;
      glide(() => this.set({ arrival: next }));
      if (next.status.kind !== "done") return;
      succeeded();
      void wallet.refresh();
    });
  }
}
