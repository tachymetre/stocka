import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Quote } from '../shared/api.ts';
import { createBars, encodeBars } from '../shared/bars.ts';
import { toOverview } from './overview.ts';

const QUOTE = {
  symbol: 'ACME',
  name: 'Acme Corporation',
  currency: 'EUR',
  decimals: 2,
  price: 12.5,
  previousClose: 12.25,
  session: { start: 1_000, end: 2_000 },
} as Quote;

/** The tiny chart for these closing prices, one per day. */
function trendOf(closes: readonly number[]): readonly number[] {
  const bars = createBars(closes.length);
  for (const column of [bars.open, bars.high, bars.low, bars.close]) column.set(closes);
  bars.time.set(closes.map((_, day) => day * 86_400));
  return toOverview('ACME', { quote: QUOTE, bars: encodeBars(bars, 86_400, 100) }).trend;
}

describe('toOverview', () => {
  it('has everything that one line of a list needs, and nothing else', () => {
    const bars = encodeBars(createBars(0), 86_400, 100);
    expect(toOverview('acme.alias', { quote: QUOTE, bars })).toEqual({
      // The name it was asked for, so that the answer finds its line.
      symbol: 'acme.alias',
      currency: 'EUR',
      decimals: 2,
      price: 12.5,
      previousClose: 12.25,
      session: { start: 1_000, end: 2_000 },
      trend: [],
    });
  });

  it('draws the year between its lowest and its highest price', () => {
    expect(trendOf([10, 15, 30, 25])).toEqual([0, 25, 100, 75]);
  });

  it('draws a price that never moved in the middle', () => {
    expect(trendOf([1, 1, 1])).toEqual([50, 50, 50]);
    expect(trendOf([7])).toEqual([50]);
  });

  it('leaves out what is older than a year', () => {
    const year = Array.from({ length: 366 }, (_, day) => 100 + day);
    const before = Array.from({ length: 14 }, () => 1_000);
    expect(trendOf([...before, ...year])).toEqual(trendOf(year));
  });

  it('is short, stays in its frame and ends with the latest price, however long the year is', async () => {
    const price = fc.integer({ min: 1, max: 1_000_000 }).map((cents) => cents / 100);
    await fc.assert(
      fc.property(fc.array(price, { minLength: 2, maxLength: 400 }), (closes) => {
        const last = closes.length - 1;
        // The latest price is the highest one, so the line has to end at the top.
        const trend = trendOf(closes.with(last, 20_000));
        expect(trend.length).toBeGreaterThan(1);
        expect(trend.length).toBeLessThanOrEqual(60);
        expect(trend.at(-1)).toBe(100);
        expect(Math.min(...trend)).toBe(0);
        expect(trend.every((value) => Number.isInteger(value) && value <= 100)).toBe(true);
      }),
    );
  });
});
