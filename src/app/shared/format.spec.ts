import { at } from '../../testing/sample-bars';
import {
  changeArrow, formatCompact, formatDate, formatDateTime, formatPercent, formatPrice, formatTime, formatWhole,
} from './format';

describe('format', () => {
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
});
