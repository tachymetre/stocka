import type { Bars } from '../../../shared/bars';
import type { ChartData } from './chart-data';
import { visibleBars } from './viewport';
import type { Viewport } from './viewport';

export interface RangeSummary {
  readonly from: number;
  readonly to: number;
  readonly high: number;
  readonly low: number;
  /** Price change over the visible bars, as a fraction. */
  readonly change: number;
}

/** What the visible part of a chart shows, or null without bars. */
export function summarizeRange(data: ChartData, view: Viewport): RangeSummary | null {
  const { time, high, low, close } = data.bars;
  const { first, end } = visibleBars(view, close.length);
  if (first === end) return null;

  let highest = -Infinity;
  let lowest = Infinity;
  for (let i = first; i < end; i++) {
    if (high[i] > highest) highest = high[i];
    if (low[i] < lowest) lowest = low[i];
  }
  // A day is compared with the close of the day before, like in the headline.
  const base = first === 0 && data.reference !== null ? data.reference : close[first];
  const last = end - 1;
  return {
    from: time[first],
    to: time[last],
    high: highest,
    low: lowest,
    change: base ? close[last] / base - 1 : 0,
  };
}

/** Change of a bar against the one before, as a fraction; null for the first one. */
export function changeAt(bars: Bars, index: number): number | null {
  const before = bars.close[index - 1];
  return before ? bars.close[index] / before - 1 : null;
}
