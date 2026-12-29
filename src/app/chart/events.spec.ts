import * as fc from 'fast-check';
import type { StockEvents } from '../../../shared/api';
import { at, tradingMinutes, weekdays } from '../../testing/sample-bars';
import {
  describeEvent,
  mergeEvents,
  nextEvent,
  placeEvents,
  splitFactor,
  usualSpacing,
} from './events';

const DAY = 86_400;
const day = (date: string) => at(date) / DAY;
const events = (dividends: [string, number][], splits: [string, string][] = []): StockEvents => ({
  dividends: dividends.map(([date, amount]) => [day(date), amount]),
  splits: splits.map(([date, ratio]) => [day(date), ratio]),
});

describe('placeEvents', () => {
  const week = Float64Array.from(weekdays('2026-12-14', '2026-12-18'));

  it('finds the bar of each day', () => {
    const placed = placeEvents(events([['2026-12-15', 0.26]], [['2026-12-17', '4:1']]), week);
    expect(placed).toEqual([
      { index: 1, dividend: 0.26, split: null },
      { index: 3, dividend: null, split: '4:1' },
    ]);
  });

  it('takes the first bar of a day when there are many', () => {
    const minutes = tradingMinutes(['2026-12-15', '2026-12-16'], 5);
    const placed = placeEvents(events([['2026-12-16', 0.26]]), Float64Array.from(minutes));
    expect(placed.map(({ index }) => index)).toEqual([78]);
  });

  it('moves on to the next bar when nobody traded on that day', () => {
    // Two companies split their stock on September 12, 2001, when the exchanges stayed closed.
    const time = Float64Array.from([at('2001-09-10'), at('2001-09-17'), at('2001-09-18')]);
    const placed = placeEvents(events([], [['2001-09-12', '2:1']]), time);
    expect(placed).toEqual([{ index: 1, dividend: null, split: '2:1' }]);
  });

  it('has one entry for a day, even with several events', () => {
    const several = events([['2026-12-16', 24]], [['2026-12-16', '5:1']]);
    expect(placeEvents(several, week)).toEqual([{ index: 2, dividend: 24, split: '5:1' }]);
    const time = Float64Array.from([at('2026-12-14'), at('2026-12-21')]);
    const crowded = events([['2026-12-16', 0.1], ['2026-12-18', 0.2]], [['2026-12-15', '2:1'], ['2026-12-17', '3:2']]);
    // Computers are not good at adding up a tenth and two tenths.
    expect(placeEvents(crowded, time)).toEqual([{ index: 1, dividend: 0.3, split: '2:1, 3:2' }]);
  });

  it('leaves out what is not in the chart', () => {
    const others = events([['2026-12-11', 0.25], ['2026-12-21', 0.26]], [['1999-01-04', '2:1']]);
    expect(placeEvents(others, week)).toEqual([]);
    expect(placeEvents(events([['2026-12-15', 0.26]]), new Float64Array())).toEqual([]);
    expect(placeEvents(undefined, week)).toEqual([]);
  });

  it('is always in order, with every event at a bar of its day or the next one', async () => {
    const days = fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 200 });
    const amounts = fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { maxLength: 100 });
    await fc.assert(
      fc.property(days, amounts, (tradingDays, paidOn) => {
        const time = Float64Array.from(tradingDays.sort((a, b) => a - b), (day) => day * DAY);
        const dividends = paidOn.sort((a, b) => a - b).map((day): [number, number] => [day, 1]);
        const placed = placeEvents({ dividends, splits: [] }, time);
        const [first, last] = [time[0] / DAY, time[time.length - 1] / DAY];
        const inside = dividends.filter(([day]) => day >= first && day <= last);
        // Nothing gets lost, and nothing is counted twice.
        expect(placed.reduce((sum, { dividend }) => sum + dividend!, 0)).toBe(inside.length);
        placed.forEach(({ index, dividend }, i) => {
          if (i > 0) expect(index).toBeGreaterThan(placed[i - 1].index);
          const since = index === 0 ? first - 1 : time[index - 1] / DAY;
          const here = inside.filter(([day]) => day > since && day <= time[index] / DAY);
          expect(here).toHaveLength(dividend!);
        });
      }),
    );
  });
});

describe('mergeEvents', () => {
  const history = events([['2025-11-10', 0.25], ['2026-02-09', 0.99]], [['2020-08-31', '4:1']]);

  it('takes the last year from the newer answer, and everything before from the history', () => {
    const recent = events([['2026-02-09', 0.26], ['2026-05-11', 0.27]]);
    expect(mergeEvents(history, recent, at('2025-12-23'))).toEqual(
      events([['2025-11-10', 0.25], ['2026-02-09', 0.26], ['2026-05-11', 0.27]], [['2020-08-31', '4:1']]),
    );
  });

  it('counts a dividend only once when it was paid on the day where the two meet', () => {
    const both = events([['2026-02-09', 0.26]], [['2026-02-09', '2:1']]);
    expect(mergeEvents(both, both, at('2026-02-09'))).toEqual(both);
  });

  it('works when one of them has none, or both', () => {
    const recent = events([['2026-02-09', 0.26]]);
    expect(mergeEvents(undefined, recent, at('2025-12-23'))).toEqual(recent);
    expect(mergeEvents(history, undefined, at('2027-01-01'))).toEqual(history);
    expect(placeEvents(mergeEvents(undefined, undefined, 0), Float64Array.from([0]))).toEqual([]);
  });
});

describe('describeEvent', () => {
  const inDollars = { currency: 'USD', decimals: 2 };

  it.each([
    [0.26, 'Dividend 0.26 USD'],
    [0.2, 'Dividend 0.20 USD'],
    [0.205, 'Dividend 0.205 USD'],
    [0.000536, 'Dividend 0.000536 USD'],
    [1234.5, 'Dividend 1,234.50 USD'],
  ])('says what was paid: %d', (dividend, text) => {
    expect(describeEvent({ dividend, split: null }, inDollars)).toBe(text);
  });

  it('says how a stock was split, and puts that first', () => {
    expect(describeEvent({ dividend: null, split: '4:1' }, inDollars)).toBe('Split 4:1');
    const both = { dividend: 24, split: '5:1' };
    expect(describeEvent(both, { currency: 'JPY', decimals: 0 })).toBe('Split 5:1, dividend 24 JPY');
  });
});

describe('splitFactor', () => {
  it.each([
    ['4:1', 4],
    ['3:2', 1.5],
    ['1:20', 0.05],
    ['1.281:1', 1.281],
    ['2:1, 3:2', 3],
  ])('is how many new shares there were for an old one: %s', (split, factor) => {
    expect(splitFactor(split)).toBe(factor);
  });
});

describe('nextEvent', () => {
  const time = Float64Array.from(weekdays('2026-12-14', '2026-12-31'));
  const placed = placeEvents(events([['2026-12-15', 1], ['2026-12-22', 1], ['2026-12-28', 1]]), time);
  const from = (index: number, direction: 1 | -1) => nextEvent(placed, index, direction)?.index;

  it('goes from one to the next in both directions', () => {
    expect([from(0, 1), from(1, 1), from(6, 1), from(10, 1)]).toEqual([1, 6, 10, undefined]);
    expect([from(13, -1), from(10, -1), from(7, -1), from(1, -1)]).toEqual([10, 6, 6, undefined]);
  });
});

describe('usualSpacing', () => {
  it('is that of most events, whatever happens in between', () => {
    const quarters = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ index: from + 63 * i, dividend: 1, split: null }));
    expect(usualSpacing(quarters(0, 5))).toBe(63);
    // Apple paid nothing from 1995 to 2012, and some pay a little extra in between.
    const extra = { index: 5_005, dividend: 1, split: null };
    expect(usualSpacing([...quarters(0, 30), ...quarters(5_000, 1), extra, ...quarters(5_063, 30)])).toBe(63);
  });

  it('is endless with one event or none', () => {
    expect(usualSpacing([])).toBe(Infinity);
    expect(usualSpacing([{ index: 5, dividend: 1, split: null }])).toBe(Infinity);
  });
});

