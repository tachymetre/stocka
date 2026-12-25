import * as fc from 'fast-check';
import { at } from '../../testing/sample-bars';
import {
  changeArrow,
  formatBarTime,
  formatChange,
  formatCompact,
  formatDate,
  formatDateTime,
  formatPercent,
  formatPrice,
  formatTime,
  formatWhole,
} from './format';

describe('format', () => {
  it('changes: with a sign for the direction, and a dash when nobody knows', () => {
    const changes = [0.0312, -0.5, 0, null].map(formatChange);
    expect(changes).toEqual(['▲ 3.12%', '▼ 50.00%', '■ 0.00%', '–']);
  });

  it.each([
    [1234.5, 2, '1,234.50'],
    [1.1782, 4, '1.1782'],
    [3321, 0, '3,321'],
    [-4.4, 2, '-4.40'],
  ])('prices: %d with %d decimals', (value, decimals, expected) => {
    expect(formatPrice(value, decimals)).toBe(expected);
  });

  it('numbers', () => {
    expect(formatCompact(4_012_345_000_000)).toBe('4.012T');
    expect(formatCompact(59_554_756)).toBe('59.55M');
    expect(formatWhole(59_554_756)).toBe('59,554,756');
    expect(formatPercent(-0.0158)).toBe('1.58%');
  });

  it.each([
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '1K'],
    [1500, '1.5K'],
    [999_940, '999.9K'],
    [999_960, '1M'],
    [-2_500_000, '-2.5M'],
    [48_210_000_000_000, '48.21T'],
  ])('large numbers: %d', (value, expected) => {
    expect(formatCompact(value)).toBe(expected);
  });

  it('writes prices exactly like Intl, which is too slow to start', async () => {
    const price = fc.record({
      units: fc.integer({ min: -1e12, max: 1e12 }),
      decimals: fc.integer({ min: 0, max: 6 }),
    });
    await fc.assert(
      fc.property(price, ({ units, decimals }) => {
        const intl = new Intl.NumberFormat('en-US', {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
        const value = units / 10 ** decimals;
        expect(formatPrice(value, decimals)).toBe(intl.format(value));
      }),
    );
  });

  it('writes large numbers exactly like Intl', async () => {
    const intl = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 4 });
    // Any number of digits is equally likely, or almost all numbers would be in the trillions.
    const large = fc
      .tuple(fc.integer({ min: 1_000, max: 999_999 }), fc.integer({ min: -3, max: 8 }))
      .map(([digits, power]) => Math.round(digits * 10 ** power));
    await fc.assert(
      fc.property(large, (value) => {
        // Halfway between two results, either of them is right.
        fc.pre(!/^\d{4}50*$/.test(String(value)));
        expect(formatCompact(value)).toBe(intl.format(value));
      }),
      { numRuns: 1_000 },
    );
  });

  it('says rising, falling and unchanged without relying on colour', () => {
    expect([2, -2, 0].map(changeArrow)).toEqual(['▲', '▼', '■']);
  });

  it('shows exchange time as it is, whatever the time zone of the browser', () => {
    const time = at('2026-12-23 16:05');
    expect(formatDate(time)).toBe('Dec 23, 2026');
    expect(formatTime(time)).toBe('4:05 PM');
    expect(formatDateTime(time)).toBe('Dec 23, 2026, 4:05 PM');
    expect(formatTime(at('2026-12-23 00:00'))).toBe('12:00 AM');
    expect(formatTime(at('2026-12-23 12:30'))).toBe('12:30 PM');
  });

  it('names minutes by day and time, and days by their date', () => {
    const time = at('2026-12-23 12:58');
    expect(formatBarTime(time, true)).toBe('Dec 23, 12:58 PM');
    expect(formatBarTime(time, false)).toBe('Dec 23, 2026');
  });
});
