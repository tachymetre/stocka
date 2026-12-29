import type { ChartData, ComparedLine } from './chart-data';
import { visibleBars } from './viewport';
import type { Viewport } from './viewport';

export interface RangeSummary {
  readonly from: number;
  readonly to: number;
  readonly high: number;
  readonly low: number;
  /** Price change over the visible bars, as a fraction. */
  readonly change: number | null;
}

/** Change as a fraction; null when it would be one of nothing, or of less. */
export function relativeChange(value: number, base: number | null | undefined): number | null {
  return base && base > 0 ? value / base - 1 : null;
}

/**
 * What a change is compared with: the first price on screen, or at the start of a day the
 * close of the day before, like in the headline, and at the start of a year the last close
 * of the year before. Null when there is no price on screen.
 */
export function startingPrice(
  close: Float64Array,
  view: Viewport,
  reference: number | null,
  yearStart: number | null,
): number | null {
  const { first, end } = visibleBars(view, close.length);
  let start = first;
  while (start < end && Number.isNaN(close[start])) start++;
  if (start === end) return null;
  if (first === 0 && reference !== null) return reference;
  // A stock that is younger than the year has no close before it.
  const isYear = first === yearStart && first > 0 && !Number.isNaN(close[first - 1]);
  return close[isYear ? first - 1 : start];
}

/** Change from the left edge of the chart to a bar, as a fraction; null without a price. */
export function changeUntil(
  index: number,
  { close, reference }: { readonly close: Float64Array; readonly reference: number | null },
  view: Viewport,
  yearStart: number | null,
): number | null {
  const price = close[index];
  if (Number.isNaN(price)) return null;
  return relativeChange(price, startingPrice(close, view, reference, yearStart));
}

/** For those who listen to the chart: `, compared with MSFT, GOOG`. */
export function describeOthers(compared: readonly ComparedLine[]): string {
  const names = compared.map(({ symbol, problem }) => (problem ? `${symbol} (${problem})` : symbol));
  return names.length > 0 ? `, compared with ${names.join(', ')}` : '';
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
  const last = end - 1;
  const start = startingPrice(close, view, data.reference, data.yearStart);
  return {
    from: time[first],
    to: time[last],
    high: highest,
    low: lowest,
    change: relativeChange(close[last], start),
  };
}

/** Change of a bar against the one before, as a fraction; null for the first one. */
export function changeAt({ bars, previousClose }: ChartData, index: number): number | null {
  const { close } = bars;
  const base = index === close.length - 1 ? previousClose : null;
  return relativeChange(close[index], base ?? close[index - 1]);
}
