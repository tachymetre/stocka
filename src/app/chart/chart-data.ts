import type { Bars } from '../../../shared/bars';

export type ChartStyle = 'line' | 'candles';

/** One history, ready to draw. A new object means new data. */
export interface ChartData {
  readonly bars: Bars;
  /**
   * Time of every slot along the axis. There are more slots than bars while a
   * trading day is still running, which leaves its remaining hours empty.
   */
  readonly time: Float64Array;
  readonly intraday: boolean;
  /** Decimals to show for prices. */
  readonly decimals: number;
  /** The close before the first bar, drawn as a dashed line to compare with. For one-day charts. */
  readonly reference: number | null;
  /**
   * What the headline compares the last bar with, if that is the day of the current price. The bar
   * before may be another: Yahoo leaves out days for a while, and currencies have other closes.
   */
  readonly previousClose: number | null;
}
