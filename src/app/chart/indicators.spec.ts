import * as fc from 'fast-check';
import { barsAt, chartData, comparedLine, weekdays } from '../../testing/sample-bars';
import { movingAverage, relativeStrength, withIndicators } from './indicators';

const prices = (options: fc.ArrayConstraints = { maxLength: 120 }) =>
  fc
    .array(fc.integer({ min: 1, max: 1_000_000 }), options)
    .map((cents) => Float64Array.from(cents, (price) => price / 100));

describe('movingAverage', () => {
  it('is the mean of the last prices, and nothing as long as there are too few', () => {
    expect([...movingAverage(Float64Array.of(1, 2, 3, 4, 8), 3)]).toEqual([NaN, NaN, 2, 3, 5]);
    expect([...movingAverage(Float64Array.of(1, 2), 3)]).toEqual([NaN, NaN]);
    expect([...movingAverage(Float64Array.of(), 3)]).toEqual([]);
  });

  it('agrees with the plain definition', async () => {
    await fc.assert(
      fc.property(prices(), fc.integer({ min: 1, max: 60 }), (close, length) => {
        const average = movingAverage(close, length);
        for (let i = 0; i < close.length; i++) {
          if (i < length - 1) {
            expect(average[i]).toBeNaN();
            continue;
          }
          const last = close.slice(i - length + 1, i + 1);
          expect(average[i]).toBeCloseTo(last.reduce((sum, price) => sum + price, 0) / length, 6);
        }
      }),
    );
  });

  it('does not drift away over a hundred years', () => {
    const close = Float64Array.from({ length: 25_000 }, (_, i) => 0.05 + (i % 7) * 1_000.1);
    close.fill(0.1, 24_000);
    expect(movingAverage(close, 200).at(-1)).toBeCloseTo(0.1, 9);
  });
});

describe('withIndicators', () => {
  const year = chartData(barsAt(weekdays('2025-12-23', '2026-12-23')));

  it('adds what was chosen, and nothing else', () => {
    const { averages, strength, ...rest } = withIndicators(year, new Set(['ma200', 'rsi']));
    expect(averages.map(({ symbol, color }) => [symbol, color])).toEqual([['MA 200', 4]]);
    // The sample price rises by one every day.
    expect(averages[0].close.at(-1)).toBe(year.bars.close.at(-1)! - 99.5);
    expect(strength!.at(-1)).toBe(100);
    expect(rest).toEqual({ ...year, averages: undefined, strength: undefined });
  });

  it('leaves a chart alone that needs nothing', () => {
    expect(withIndicators(year, new Set())).toBe(year);
    const together = chartData(year.bars, { compared: [comparedLine('MSFT', year.bars.close)] });
    expect(withIndicators(together, new Set(['ma50', 'rsi']))).toBe(together);
  });
});

describe('relativeStrength', () => {
  it('gives the numbers of the example that every textbook uses', () => {
    const close = Float64Array.of(
      44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931,
      46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439, 46.2122, 46.2521,
      45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314,
    );
    const expected = [
      70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46,
      41.87, 45.46, 37.3, 33.08, 37.77,
    ];
    const strength = [...relativeStrength(close, 14)];
    expect(strength.slice(0, 14).every(Number.isNaN)).toBe(true);
    expect(strength.slice(14).map((value) => Number(value.toFixed(2)))).toEqual(expected);
  });

  it.each([
    ['only rises', (i: number) => 100 + i, 100],
    ['only falls', (i: number) => 100 - i, 0],
    ['never moves', () => 100, 50],
  ])('knows what to say about a price that %s', (_, priceAt, expected) => {
    const close = Float64Array.from({ length: 40 }, (_, i) => priceAt(i));
    expect(relativeStrength(close, 14).at(-1)).toBe(expected);
  });

  it('stays between 0 and 100, and turns around when the prices do', async () => {
    await fc.assert(
      fc.property(prices({ minLength: 20, maxLength: 120 }), (close) => {
        const strength = relativeStrength(close, 14);
        const mirrored = relativeStrength(close.map((price) => 20_000 - price), 14);
        for (let i = 14; i < close.length; i++) {
          expect(strength[i]).toBeGreaterThanOrEqual(0);
          expect(strength[i]).toBeLessThanOrEqual(100);
          // Every gain is a loss in the mirror.
          expect(strength[i] + mirrored[i]).toBeCloseTo(100, 6);
        }
      }),
    );
  });
});
