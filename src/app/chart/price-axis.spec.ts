import * as fc from 'fast-check';
import { logTicks, niceFloor, niceStep, priceTicks } from './price-axis';
import type { Tick } from './price-axis';

const labels = (ticks: readonly Tick[]) =>
  ticks.map(({ value, decimals }) => value.toFixed(decimals)).join(' ');

/** Every label has to be exactly the number at its place, and different from the others. */
function expectExact(ticks: readonly Tick[]): void {
  for (const { value, decimals } of ticks) {
    expect(Math.abs(Number(value.toFixed(decimals)) - value)).toBeLessThanOrEqual(1e-6 * Math.abs(value));
  }
  expect(new Set(ticks.map(({ value, decimals }) => value.toFixed(decimals))).size).toBe(ticks.length);
}

describe('priceTicks', () => {
  it.each([
    [250, 300, 5, '250 260 270 280 290 300'],
    [0.12, 0.48, 4, '0.2 0.3 0.4'],
    [273.1, 273.9, 4, '273.2 273.4 273.6 273.8'],
    [272.72, 273.5, 4, '272.8 273.0 273.2 273.4'],
    [0, 7_000, 4, '0 2000 4000 6000'],
  ])('from %d to %d with room for %d', (low, high, maxTicks, expected) => {
    expect(labels(priceTicks(low, high, maxTicks))).toBe(expected);
  });

  it('gives round, evenly spaced values inside the range that can be told apart', async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 0.0001, max: 1e6, noNaN: true }),
        fc.double({ min: 0.001, max: 1e6, noNaN: true }),
        fc.integer({ min: 1, max: 20 }),
        (low, range, maxTicks) => {
          const ticks = priceTicks(low, low + range, maxTicks);
          expect(ticks.length).toBeLessThanOrEqual(maxTicks + 1);
          expectExact(ticks);
          // A million is only known to a ten-billionth, however small the range is.
          const precision = (low + range) * 2 ** -51;
          for (const { value } of ticks) {
            expect(value).toBeGreaterThanOrEqual(low - precision);
            expect(value).toBeLessThanOrEqual(low + range + precision);
          }
        },
      ),
    );
  });

  it('has no ticks for an empty range, and an end for the smallest one', () => {
    expect(priceTicks(5, 5, 4)).toEqual([]);
    expect(priceTicks(Infinity, -Infinity, 4)).toEqual([]);
    expect(priceTicks(12.339999999999996, 12.34, 8).length).toBeLessThan(10);
  });
});

describe('logTicks', () => {
  it.each([
    ['Apple since 1980', 0.03, 480, 8, '0.04 0.2 1 4 20 100 400'],
    ['the S&P 500 since 1927', 2.8, 10_800, 8, '4 20 100 400 2000 10000'],
    ['five good years', 9.2, 280, 8, '10 20 40 100 200'],
    // There is room for 350 above 300, but not below 400.
    ['five calm years', 200, 600, 8, '200 250 300 400 500 600'],
    // Within a day, there is hardly a difference to a linear scale.
    ['one day', 342, 346.3, 8, '342 343 344 345 346'],
    ['a currency', 1.135, 1.204, 8, '1.14 1.15 1.16 1.17 1.18 1.19 1.20'],
    ['a coin', 0.0000048, 0.00011, 8, '0.00001 0.00002 0.00004 0.0001'],
  ])('has steps that grow with the price: %s', (_, low, high, maxTicks, expected) => {
    expect(labels(logTicks(low, high, maxTicks, 0))).toBe(expected);
  });

  it.each([
    ['the whole history', -60, 700_000, 10, '0 200 1000 4000 20000 100000 400000'],
    ['five years', -62, 430, 10, '-60 -40 0 50 100 200 400'],
    ['one year', -39, 33, 10, '-30 -20 -10 0 10 20'],
    ['one day', -0.8, 3.8, 10, '-0.5 0 0.5 1.0 1.5 2.0 2.5 3.0 3.5'],
    ['a crash', -99.75, 12, 10, '-99.6 -99 -98 -96 -90 -80 -60 0'],
    // Funds that bet on fear lose this much over the years. All labels below would say -100%.
    ['a loss of almost everything', -99.9999999, 7_000, 10, '-99.99 -99.8 -96 0 2000'],
  ])('measures percentages from a loss of everything, and always has a zero: %s', (_, low, high, maxTicks, expected) => {
    expect(labels(logTicks(low, high, maxTicks, -100))).toBe(expected);
  });

  it('keeps every distance, and leaves no large holes', async () => {
    const ranges = fc.oneof(
      // Prices from a thousandth of a cent up, and up to fifteen million times as much.
      fc.record({
        floor: fc.constant(0),
        low: fc.double({ min: -7, max: 5, noNaN: true }).map((power) => 10 ** power),
        growth: fc.double({ min: 1e-4, max: 16.5, noNaN: true }),
      }),
      fc.record({
        floor: fc.constant(-100),
        low: fc.double({ min: -99.99, max: -0.001, noNaN: true }),
        growth: fc.double({ min: 1e-4, max: 16.5, noNaN: true }),
      }),
    );
    await fc.assert(
      fc.property(ranges, fc.double({ min: 2, max: 12, noNaN: true }), ({ floor, low, growth }, maxTicks) => {
        // With percentages, zero is always part of the range.
        const high = Math.max(floor + (low - floor) * Math.exp(growth), floor && 0.001);
        const ticks = logTicks(low, high, maxTicks, floor);
        expectExact(ticks);
        const room = Math.log((high - floor) / (low - floor)) / maxTicks;
        const heights = ticks.map(({ value }) => Math.log(value - floor) / room);
        for (let i = 1; i < heights.length; i++) {
          expect(heights[i] - heights[i - 1]).toBeGreaterThan(1 - 1e-6);
          expect(heights[i] - heights[i - 1]).toBeLessThan(3.2);
        }
        for (const { value } of ticks) {
          expect(value - floor).toBeGreaterThan((low - floor) * (1 - 1e-9));
          expect(value - floor).toBeLessThan((high - floor) * (1 + 1e-9));
        }
        if (floor) expect(ticks.map(({ value }) => value)).toContain(0);
      }),
      { numRuns: 1_000 },
    );
  });

  it('has no ticks where there is no logarithm, and an end for the smallest range', () => {
    expect(logTicks(5, 5, 4, 0)).toEqual([]);
    expect(logTicks(0, 5, 4, 0)).toEqual([]);
    expect(logTicks(-100, 5, 4, -100)).toEqual([]);
    expect(logTicks(Infinity, -Infinity, 4, 0)).toEqual([]);
    expect(logTicks(12.339999999999996, 12.34, 8, 0).length).toBeLessThan(10);
    expect(logTicks(1, Infinity, 8, 0).length).toBeLessThan(10);
  });
});

describe('nice numbers', () => {
  it('rounds steps up and labels down', () => {
    expect([1, 1.5, 3, 7, 11].map((value) => niceStep(value, 1))).toEqual([1, 2, 5, 10, 20]);
    expect([1, 1.5, 3, 7, 11].map(niceFloor)).toEqual([1, 1, 2, 5, 10]);
  });
});
