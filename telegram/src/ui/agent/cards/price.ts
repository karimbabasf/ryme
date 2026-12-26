import type { CandleSource } from "../../../agent/contract";
import type { Coin, CoinId, PricePoint, WalletService } from "../../../wallet";
import { CandleChart } from "../../chart/candles";
import { Store } from "../../store";

/** One price with its day, and the same coin as candles, for the full screen and for the day's numbers. */
export class PriceCardModel extends Store<{ points: PricePoint[] | null; hasFailed: boolean; day: { low: number; high: number; traded: number } | null; candles: CandleChart | null }> {
  readonly coin: CoinId;
  private readonly source: CandleSource | null;
  private isLoading = false;

  constructor(coin: CoinId, source: CandleSource | null) {
    super({ points: null, hasFailed: false, day: null, candles: null });
    this.coin = coin;
    this.source = source;
  }

  prepare(coin: Coin, service: WalletService): void {
    if (!this.state.points) void this.load(service);
    if (this.state.candles || !this.source) return;
    const ask = { coin: coin.id, symbol: coin.symbol, name: coin.name, span: "1H", drawings: [] } as const;
    this.set({ candles: new CandleChart(ask, this.source) });
    this.source.candles(ask, "1H", null, 24).then(
      (hours) => {
        if (hours.length === 0) return;
        this.set({ day: { low: Math.min(...hours.map(({ low }) => low)), high: Math.max(...hours.map(({ high }) => high)), traded: hours.reduce((sum, { volume, close }) => sum + volume * close, 0) } });
      },
      () => undefined,
    );
  }

  async load(service: WalletService): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    this.set({ hasFailed: false });
    const points = await service.chart(this.coin, "1D").catch(() => null);
    this.isLoading = false;
    this.set(points && points.length > 1 ? { points } : { hasFailed: true });
  }
}
