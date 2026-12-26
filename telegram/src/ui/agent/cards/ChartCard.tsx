import { useState } from "react";
import type { CandleChart } from "../../chart/candles";
import { ChartFull, ChartHeader, ChartView, DrawingReasons, SpanPicker } from "../../chart/ChartView";
import { useWallet } from "../../context";
import { glide } from "../../glide";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { CardBox, Fold } from "./parts";
import { Expand } from "./Shown";

/** Candles to play with, in the chat. Full screen shows the same chart, bigger. */
export function ChartCard({ chart, id }: { chart: CandleChart; id: string }) {
  const today = useWallet((s) => s.snapshot?.coins.find((coin) => coin.id === chart.ask.coin)?.dayChange ?? null);
  const hasDrawings = useStore(chart, (s) => s.drawings.length > 0);
  const [showsWhy, setShowsWhy] = useState(false), [isFull, setFull] = useState(false);
  return (
    <CardBox card={id} id="chart-card" gap={4}>
      <ChartHeader chart={chart} today={today}>
        <Expand label={t("Full screen")} open={() => setFull(true)} />
      </ChartHeader>
      <div className="chart-room">{!isFull && <ChartView chart={chart} />}</div>
      <SpanPicker chart={chart} />
      {hasDrawings && (
        <Fold title={t("Why")} isOpen={showsWhy} setOpen={setShowsWhy}>
          <DrawingReasons chart={chart} />
        </Fold>
      )}
      {isFull && <ChartFull chart={chart} today={today} close={() => glide(() => setFull(false))} />}
    </CardBox>
  );
}
