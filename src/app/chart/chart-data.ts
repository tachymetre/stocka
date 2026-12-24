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
  /** A price to compare with, drawn as a dashed line: yesterday's close on a one-day chart. */
  readonly reference: number | null;
}
