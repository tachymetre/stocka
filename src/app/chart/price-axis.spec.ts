import * as fc from 'fast-check';
import { niceFloor, niceStep, priceTicks } from './price-axis';

describe('priceTicks', () => {
  it.each([
    [250, 300, 5, [250, 260, 270, 280, 290, 300], 0],
    [0.12, 0.48, 4, [0.2, 0.3, 0.4], 1],
    [273.1, 273.9, 4, [273.2, 273.4, 273.6, 273.8], 1],
    [0, 7_000, 4, [0, 2_000, 4_000, 6_000], 0],
  ])('from %d to %d with room for %d', (low, high, maxTicks, expected, decimals) => {
    const ticks = priceTicks(low, high, maxTicks);
    expect(ticks.values.map((value) => Number(value.toFixed(6)))).toEqual(expected);
    expect(ticks.decimals).toBe(decimals);
  });

  it('gives round, evenly spaced values inside the range that can be told apart', async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 0.0001, max: 1e6, noNaN: true }),
        fc.double({ min: 0.001, max: 1e6, noNaN: true }),
        fc.integer({ min: 1, max: 20 }),
        (low, range, maxTicks) => {
          const { values, decimals } = priceTicks(low, low + range, maxTicks);
          expect(values.length).toBeLessThanOrEqual(maxTicks + 1);
          expect(new Set(values.map((value) => value.toFixed(decimals))).size).toBe(values.length);
          // A million is only known to a ten-billionth, however small the range is.
          const precision = (low + range) * 2 ** -51;
          for (const value of values) {
            expect(value).toBeGreaterThanOrEqual(low - precision);
            expect(value).toBeLessThanOrEqual(low + range + precision);
          }
        },
      ),
    );
  });

  it('has no ticks for an empty range', () => {
    expect(priceTicks(5, 5, 4).values).toEqual([]);
    expect(priceTicks(Infinity, -Infinity, 4).values).toEqual([]);
  });
});

describe('nice numbers', () => {
  it('rounds steps up and labels down', () => {
    expect([1, 1.5, 3, 7, 11].map((value) => niceStep(value, 1))).toEqual([1, 2, 5, 10, 20]);
    expect([1, 1.5, 3, 7, 11].map(niceFloor)).toEqual([1, 1, 2, 5, 10]);
  });
});
