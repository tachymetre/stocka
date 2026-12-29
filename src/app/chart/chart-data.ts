import type { Bars } from '../../../shared/bars';
import type { BarEvent } from './events';

export type ChartStyle = 'line' | 'candles';

/** Another stock in the same chart. */
export interface ComparedLine {
  readonly symbol: string;
  /** Position in the list of line colours. A stock keeps it while others come and go. */
  readonly color: number;
  /** Its price at every bar of the main stock, `NaN` before the first. Null while there is none. */
  readonly close: Float64Array | null;
  /** Like `ChartData.reference`. */
  readonly reference: number | null;
  /** Why there are no prices. */
  readonly problem: string | null;
}

/** A line that was calculated from the prices, like a moving average. */
export interface CalculatedLine {
  readonly symbol: string;
  readonly color: number;
  readonly close: Float64Array;
}

/** One history, ready to draw. A new object means new data. */
export interface ChartData {
  readonly symbol: string;
  readonly bars: Bars;
  /**
   * Time of every slot along the axis. There are more slots than bars while a
   * trading day is still running, which leaves its remaining hours empty.
   */
  readonly time: Float64Array;
  readonly intraday: boolean;
  /**
   * Neighbours that are drawn as one are counted from this bar, and not from the first one. So they
   * stay together when older bars arrive, and in every time frame.
   */
  readonly anchor: number;
  readonly currency: string;
  /** Decimals to show for prices. */
  readonly decimals: number;
  /** The close before the first bar, drawn as a dashed line to compare with. For one-day charts. */
  readonly reference: number | null;
  /**
   * The first bar of the year, in a chart of the year to date. A change from there counts from the
   * close before it, also for compared stocks: the first day belongs to the year as well.
   */
  readonly yearStart: number | null;
  /**
   * What the headline compares the last bar with, if that is the day of the current price. The bar
   * before may be another: Yahoo leaves out days for a while, and currencies have other closes.
   */
  readonly previousClose: number | null;
  /** Dividends and splits, oldest first. */
  readonly events: readonly BarEvent[];
  /** Stocks and funds have room for them in the chart, also when there are none yet. */
  readonly canHaveEvents: boolean;
  /** With any of these, the chart shows percentages instead of prices. */
  readonly compared: readonly ComparedLine[];
  /** Drawn over the prices. */
  readonly averages: readonly CalculatedLine[];
  /** From 0 to 100, in a pane of its own. */
  readonly strength: Float64Array | null;
}
