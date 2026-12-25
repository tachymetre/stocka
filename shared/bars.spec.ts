import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  appendBars,
  createBars,
  decodeBars,
  encodeBars,
  firstBarAt,
  toRealTime,
} from './bars.ts';
import type { Bars } from './bars.ts';

type Row = [time: number, open: number, high: number, low: number, close: number, volume: number];

function barsOf(rows: Row[]): Bars {
  const bars = createBars(rows.length);
  rows.forEach(([time, open, high, low, close, volume], i) => {
    bars.time[i] = time;
    bars.open[i] = open;
    bars.high[i] = high;
    bars.low[i] = low;
    bars.close[i] = close;
    bars.volume[i] = volume;
  });
  return bars;
}

/** Days numbered from 1, all prices equal to the day number unless given. */
const days = (from: number, to: number, price?: number) =>
  barsOf(
    Array.from({ length: to - from + 1 }, (_, i): Row => {
      const p = price ?? from + i;
      return [(from + i) * 86_400, p, p, p, p, 1000];
    }),
  );

describe('encodeBars and decodeBars', () => {
  it('gives back what went in', () => {
    const bars = barsOf([
      [345_600, 10.05, 10.5, 9.9, 10.25, 1_200],
      [432_000, 10.3, 10.31, 10.1, 10.12, 900],
      [691_200, 9.75, 10, 9.5, 9.99, 0],
    ]);
    expect(decodeBars(encodeBars(bars, 86_400, 100))).toEqual(bars);
  });

  it('survives JSON and any valid history', async () => {
    const cents = fc.integer({ min: 1, max: 50_000_000 });
    const row = fc.record({
      gap: fc.integer({ min: 1, max: 5_000 }),
      prices: fc.tuple(cents, cents, cents, cents),
      volume: fc.integer({ min: 0, max: 1e12 }),
    });
    await fc.assert(
      fc.property(fc.array(row, { maxLength: 60 }), fc.integer({ min: -30_000, max: 30_000 }), (rows, start) => {
        let time = start;
        const bars = barsOf(
          rows.map(({ gap, prices, volume }): Row => {
            time += gap;
            const [low, a, b, high] = [...prices].sort((x, y) => x - y).map((price) => price / 100);
            // The body may go up or down.
            const [open, close] = gap % 2 ? [a, b] : [b, a];
            return [time * 60, open, high, low, close, volume];
          }),
        );
        const received = JSON.parse(JSON.stringify(encodeBars(bars, 60, 100)));
        expect(decodeBars(received)).toEqual(bars);
      }),
    );
  });

  it('does not accumulate rounding errors over a long history', () => {
    const n = 12_000;
    const bars = createBars(n);
    for (let i = 0; i < n; i++) {
      const price = 100 + Math.sin(i / 7) * 50 + i / 1000;
      bars.time[i] = i * 86_400;
      bars.open[i] = bars.high[i] = bars.low[i] = bars.close[i] = price;
    }
    const decoded = decodeBars(encodeBars(bars, 86_400, 100));
    for (let i = 0; i < n; i++) {
      expect(Math.abs(decoded.close[i] - bars.close[i])).toBeLessThanOrEqual(0.005 + 1e-9);
    }
  });

  it('keeps the high and low around the body when the source has them wrong', () => {
    const [bars] = [barsOf([[0, 10, 9, 11, 10.5, 1]])];
    const decoded = decodeBars(encodeBars(bars, 60, 100));
    expect(decoded.high[0]).toBe(10.5);
    expect(decoded.low[0]).toBe(10);
  });

  it('handles an empty history', () => {
    expect(decodeBars(encodeBars(createBars(0), 60, 100)).time).toHaveLength(0);
  });
});

describe('firstBarAt', () => {
  const bars = days(10, 20);

  it.each([
    ['before the first bar', 1, 0],
    ['exactly on a bar', 12, 2],
    ['on the last bar', 20, 10],
    ['after the last bar', 21, 11],
  ])('finds the position %s', (_, day, expected) => {
    expect(firstBarAt(bars.time, day * 86_400)).toBe(expected);
  });

  it('returns the next bar when the time falls in a gap', () => {
    const gappy = barsOf([
      [100, 1, 1, 1, 1, 1],
      [200, 1, 1, 1, 1, 1],
    ]);
    expect(firstBarAt(gappy.time, 101)).toBe(1);
  });
});

describe('toRealTime', () => {
  it('leaves the clock of the exchange behind, also when that was changed', () => {
    const wallClock = Float64Array.of(1_000, 2_000, 3_000);
    expect([...toRealTime(wallClock, [[0, -100], [2, 50]])]).toEqual([1_100, 2_100, 2_950]);
  });

  it('keeps dates as they are', () => {
    const days = Float64Array.of(86_400, 172_800);
    expect(toRealTime(days, undefined)).toBe(days);
  });
});

describe('appendBars', () => {
  it('replaces the overlap with the recent bars and keeps the rest', () => {
    const merged = appendBars(days(1, 10, 5), days(8, 12, 7));
    expect([...merged.time].map((time) => time / 86_400)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect([...merged.close]).toEqual([5, 5, 5, 5, 5, 5, 5, 7, 7, 7, 7, 7]);
  });

  it('returns the history when there is nothing to add', () => {
    const history = days(1, 3);
    expect(appendBars(history, createBars(0))).toBe(history);
  });

  it('uses only the recent bars when they cover everything', () => {
    expect([...appendBars(days(5, 6), days(1, 8)).time]).toHaveLength(8);
  });
});
