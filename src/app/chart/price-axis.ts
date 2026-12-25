/** The smallest of 1, 2 or 5 times a power of ten that gives at most `maxTicks` steps. */
export function niceStep(range: number, maxTicks: number): number {
  const rough = range / Math.max(1, maxTicks);
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

/** The largest of 1, 2 or 5 times a power of ten that is not above `value`. */
export function niceFloor(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const fraction = value / power;
  return (fraction >= 5 ? 5 : fraction >= 2 ? 2 : 1) * power;
}

export interface PriceTicks {
  readonly values: readonly number[];
  /** Decimals needed to tell the ticks apart. */
  readonly decimals: number;
}

export function priceTicks(low: number, high: number, maxTicks: number): PriceTicks {
  if (!(high > low)) return { values: [], decimals: 0 };
  const step = niceStep(high - low, maxTicks);
  const values: number[] = [];
  // Multiples of an integer, because adding up 0.1 drifts.
  for (let i = Math.ceil(low / step); i * step <= high; i++) values.push(i * step);
  return { values, decimals: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}
