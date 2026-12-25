/**
 * Price history in columns, oldest bar first.
 *
 * Columns rather than an array of objects because the chart walks this data on
 * every frame: typed arrays keep the numbers contiguous and allocate nothing.
 */
export interface Bars {
  /**
   * Start of each bar as exchange wall-clock seconds. A 9:30 open in New York is
   * stored as 9:30 UTC, so the browser never does time zone maths: read it with
   * the UTC getters of `Date`.
   */
  readonly time: Float64Array;
  readonly open: Float64Array;
  readonly high: Float64Array;
  readonly low: Float64Array;
  readonly close: Float64Array;
  readonly volume: Float64Array;
}

/**
 * `Bars` as sent over the wire: integers, stored as small differences.
 *
 * A daily history of 46 years is about 130 kB compressed in this form, against 270 kB
 * for the usual array of objects, and it is still plain JSON.
 */
export interface EncodedBars {
  /** Seconds per unit of `t`. */
  readonly step: number;
  /** Price integers per unit of currency, e.g. 100 for cents. */
  readonly scale: number;
  /** Time since the previous bar (the first is absolute). */
  readonly t: readonly number[];
  /** Open minus the previous close (the first is absolute). */
  readonly o: readonly number[];
  /** High above the body of the bar. */
  readonly h: readonly number[];
  /** Low below the body of the bar. */
  readonly l: readonly number[];
  /** Close minus open. */
  readonly c: readonly number[];
  readonly v: readonly number[];
}

export function createBars(length: number): Bars {
  return {
    time: new Float64Array(length),
    open: new Float64Array(length),
    high: new Float64Array(length),
    low: new Float64Array(length),
    close: new Float64Array(length),
    volume: new Float64Array(length),
  };
}

export function encodeBars(bars: Bars, step: number, scale: number): EncodedBars {
  const n = bars.time.length;
  const t = new Array<number>(n);
  const o = new Array<number>(n);
  const h = new Array<number>(n);
  const l = new Array<number>(n);
  const c = new Array<number>(n);
  const v = new Array<number>(n);

  let previousTime = 0;
  let previousClose = 0;
  for (let i = 0; i < n; i++) {
    const time = Math.round(bars.time[i] / step);
    const open = Math.round(bars.open[i] * scale);
    const close = Math.round(bars.close[i] * scale);
    t[i] = time - previousTime;
    o[i] = open - previousClose;
    c[i] = close - open;
    // Providers sometimes report a high below the close, or a low above it.
    h[i] = Math.max(0, Math.round(bars.high[i] * scale) - Math.max(open, close));
    l[i] = Math.max(0, Math.min(open, close) - Math.round(bars.low[i] * scale));
    v[i] = Math.round(bars.volume[i]);
    previousTime = time;
    previousClose = close;
  }
  return { step, scale, t, o, h, l, c, v };
}

export function decodeBars(encoded: EncodedBars): Bars {
  const { step, scale, t, o, h, l, c, v } = encoded;
  const n = t.length;
  const bars = createBars(n);

  let time = 0;
  let close = 0;
  for (let i = 0; i < n; i++) {
    time += t[i];
    const open = close + o[i];
    close = open + c[i];
    bars.time[i] = time * step;
    bars.open[i] = open / scale;
    bars.close[i] = close / scale;
    bars.high[i] = (Math.max(open, close) + h[i]) / scale;
    bars.low[i] = (Math.min(open, close) - l[i]) / scale;
    bars.volume[i] = v[i];
  }
  return bars;
}

/**
 * Seconds between the clock of an exchange and UTC, each with the first bar it counts for.
 * There is more than one only when the clocks were changed in between.
 */
export type ClockOffsets = readonly (readonly [bar: number, seconds: number])[];

/** The times of `Bars` in UTC, to put bars from different time zones next to each other. */
export function toRealTime(time: Float64Array, offsets: ClockOffsets | undefined): Float64Array {
  if (!offsets) return time;
  const real = time.slice();
  offsets.forEach(([first, seconds], i) => {
    const end = offsets[i + 1]?.[0] ?? time.length;
    for (let bar = first; bar < end; bar++) real[bar] -= seconds;
  });
  return real;
}

/** Index of the first bar at or after `time`; the bar count when there is none. */
export function firstBarAt(times: Float64Array, time: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (times[middle] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Puts a recent, fresher slice at the end of a longer history, replacing the
 * part of the history that it covers.
 */
export function appendBars(history: Bars, recent: Bars): Bars {
  if (recent.time.length === 0) return history;
  const keep = firstBarAt(history.time, recent.time[0]);
  const merged = createBars(keep + recent.time.length);
  for (const column of Object.keys(merged) as (keyof Bars)[]) {
    merged[column].set(history[column].subarray(0, keep));
    merged[column].set(recent[column], keep);
  }
  return merged;
}
