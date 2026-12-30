import type { ChartResponse, Overview } from '../shared/api.ts';
import { decodeBars, firstBarAt } from '../shared/bars.ts';

/** A tiny chart is hardly wider than this, in pixels. */
const MAX_POINTS = 60;
const YEAR = 365 * 86_400;

/** Sums up a year of prices in a line of a list. */
export function toOverview(symbol: string, { quote, bars }: ChartResponse): Overview {
  const { currency, decimals, price, previousClose, session } = quote;
  const { time, close: all } = decodeBars(bars);
  // The answer begins some days earlier than a year ago.
  const close = all.subarray(firstBarAt(time, time[time.length - 1] - YEAR));
  const step = Math.ceil(close.length / MAX_POINTS);
  // Counted from the end, so that the latest price is always one of them.
  const points = close.filter((_, i) => (close.length - 1 - i) % step === 0);
  const low = Math.min(...points);
  const high = Math.max(...points);
  // A price that never moved is neither high nor low.
  const trend = Array.from(points, (point) =>
    high > low ? Math.round(((point - low) / (high - low)) * 100) : 50,
  );
  return { symbol, currency, decimals, price, previousClose, session, trend };
}
