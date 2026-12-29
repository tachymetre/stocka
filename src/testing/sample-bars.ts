import type { ChartData, ComparedLine } from '../app/chart/chart-data';
import { createBars } from '../../shared/bars';
import type { Bars } from '../../shared/bars';

const DAY = 86_400;

/** Wall-clock seconds of `YYYY-MM-DD` or `YYYY-MM-DD HH:MM`. */
export function at(text: string): number {
  return Date.parse(`${text.replace(' ', 'T')}${text.includes(' ') ? ':00' : ''}Z`) / 1000;
}

export interface SampleBar {
  readonly open?: number;
  readonly high?: number;
  readonly low?: number;
  readonly close: number;
  readonly volume?: number;
}

/** Bars at the given times. The price is the index plus 100 unless `bar` says otherwise. */
export function barsAt(
  times: readonly number[],
  bar: (index: number) => SampleBar = (i) => ({ close: 100 + i, volume: 1_000 }),
): Bars {
  const bars = createBars(times.length);
  times.forEach((time, i) => {
    const { close, open = close, volume = 0 } = bar(i);
    const { high = Math.max(open, close), low = Math.min(open, close) } = bar(i);
    bars.time[i] = time;
    bars.open[i] = open;
    bars.high[i] = high;
    bars.low[i] = low;
    bars.close[i] = close;
    bars.volume[i] = volume;
  });
  return bars;
}

/** Midnight of every weekday from `first` to `last`, both included. */
export function weekdays(first: string, last: string): number[] {
  const days: number[] = [];
  for (let day = at(first); day <= at(last); day += DAY) {
    const weekday = new Date(day * 1000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.push(day);
  }
  return days;
}

/** Times within regular US trading hours, 9:30 to 16:00, on the given days. */
export function tradingMinutes(days: readonly string[], everyMinutes: number): number[] {
  return days.flatMap((day) =>
    Array.from({ length: 390 / everyMinutes }, (_, i) => at(`${day} 09:30`) + i * everyMinutes * 60),
  );
}

export function chartData(bars: Bars, options: Partial<ChartData> = {}): ChartData {
  return {
    symbol: 'AAPL',
    bars,
    time: bars.time,
    intraday: false,
    anchor: 0,
    currency: 'USD',
    decimals: 2,
    reference: null,
    yearStart: null,
    previousClose: null,
    events: [],
    canHaveEvents: false,
    compared: [],
    averages: [],
    strength: null,
    ...options,
  };
}

/** Another stock in the chart, with one price per bar. */
export function comparedLine(
  symbol: string,
  close: readonly number[] | Float64Array | null,
  options: Partial<ComparedLine> = {},
): ComparedLine {
  return {
    symbol,
    color: 1,
    close: close && Float64Array.from(close),
    reference: null,
    problem: null,
    ...options,
  };
}
