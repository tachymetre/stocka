import type { CalculatedLine, ChartData } from './chart-data';

/** Everything that can be calculated from the prices and shown in the chart. */
export const INDICATORS = [
  { id: 'ma50', name: 'Moving average (50)' },
  { id: 'ma200', name: 'Moving average (200)' },
  { id: 'rsi', name: 'Relative strength (14)' },
] as const;

export type Indicator = (typeof INDICATORS)[number]['id'];

/** Their colours also differ from those of the candles. */
const AVERAGES = [
  { id: 'ma50', symbol: 'MA 50', length: 50, color: 1 },
  { id: 'ma200', symbol: 'MA 200', length: 200, color: 4 },
] as const;
const STRENGTH_LENGTH = 14;
/** What traders call it. */
export const STRENGTH_NAME = `RSI ${STRENGTH_LENGTH}`;

/** Adds what was chosen. Percentages of several stocks have no indicators. */
export function withIndicators(data: ChartData, chosen: ReadonlySet<Indicator>): ChartData {
  if (chosen.size === 0 || data.compared.length > 0) return data;
  const { close } = data.bars;
  const averages: CalculatedLine[] = AVERAGES.filter(({ id }) => chosen.has(id)).map(
    ({ symbol, length, color }) => ({ symbol, color, close: movingAverage(close, length) }),
  );
  const strength = chosen.has('rsi') ? relativeStrength(close, STRENGTH_LENGTH) : null;
  return { ...data, averages, strength };
}

/** The mean of the last `length` prices at every bar, `NaN` while there are not enough. */
export function movingAverage(close: Float64Array, length: number): Float64Array {
  const average = new Float64Array(close.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < close.length; i++) {
    sum += close[i];
    if (i >= length) sum -= close[i - length];
    if (i >= length - 1) average[i] = sum / length;
  }
  return average;
}

/**
 * Wilder's relative strength index: how much of the recent movement went up, from 0 to 100.
 * Above 70, many call a stock overbought, and below 30 oversold.
 */
export function relativeStrength(close: Float64Array, length: number): Float64Array {
  const strength = new Float64Array(close.length).fill(NaN);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < close.length; i++) {
    const change = close[i] - close[i - 1];
    // Starts with a plain mean. After that, older changes fade out instead of dropping out.
    const weight = Math.min(i, length);
    gain += (Math.max(change, 0) - gain) / weight;
    loss += (Math.max(-change, 0) - loss) / weight;
    if (i >= length) strength[i] = gain + loss === 0 ? 50 : (100 * gain) / (gain + loss);
  }
  return strength;
}
