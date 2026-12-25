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

/** A round number on the axis. */
export interface Tick {
  readonly value: number;
  /** As many as it takes to tell it from its neighbours. */
  readonly decimals: number;
}

/** Round numbers in equal steps. */
export function priceTicks(low: number, high: number, maxTicks: number): Tick[] {
  if (!(high > low)) return [];
  const step = niceStep(high - low, maxTicks);
  const decimals = decimalsOf(step);
  const first = Math.ceil(low / step);
  // Multiples of an integer, because adding up 0.1 drifts.
  return Array.from({ length: Math.floor(high / step) - first + 1 }, (_, i) => ({
    value: (first + i) * step,
    decimals,
  }));
}

/**
 * Round numbers for a logarithmic axis. There, the same step is a long way for a low price and a
 * short one for a high price. So the steps grow together with the numbers.
 *
 * @param floor The number that such an axis never reaches: a price of 0, or a loss of 100%.
 */
export function logTicks(low: number, high: number, maxTicks: number, floor: number): Tick[] {
  if (!(low > floor && high > low)) return [];
  // Every number is at least this many times as far from the floor as the one before.
  const ratio = ((high - floor) / (low - floor)) ** (1 / Math.max(1, maxTicks));
  // Large enough to keep that distance, but no larger than the way from the floor.
  const stepAt = (value: number) =>
    Math.min(niceStep((value - floor) * (ratio - 1), 1), niceFloor(value - floor));

  const ticks: Tick[] = [];
  const climb = (from: number, to: number) => {
    let value = from;
    while (value <= to && ticks.length <= maxTicks) {
      // Rounding up can lead to where an even larger step is needed.
      for (let step = 0; stepAt(value) > step; ) {
        step = stepAt(value);
        value = Math.ceil(value / step - 1e-9) * step;
      }
      if (value > to) return;
      // Next to each other, all have the same decimals. Far apart, each has its own.
      ticks.push({ value, decimals: decimalsOf(ratio < 1.2 ? stepAt(value) : value) });
      value = floor + (value - floor) * ratio;
    }
  };

  if (floor === 0) {
    climb(low, high);
  } else {
    // With two decimals, everything below -99.99% would be -100%.
    climb(Math.max(low, floor * 0.9999), floor - floor / ratio);
    // Percentages have a zero, whatever happens above and below it.
    ticks.push({ value: 0, decimals: 0 });
    climb(floor - floor * ratio, high);
  }
  return ticks;
}

function decimalsOf(value: number): number {
  let decimals = 0;
  // 0.07 * 100 is 7.000000000000001, but 0.07 does not need more than two.
  const rest = () => {
    const whole = Math.abs(value) * 10 ** decimals;
    return Math.abs(whole - Math.round(whole)) / whole;
  };
  while (rest() > 1e-6) decimals++;
  return decimals;
}
