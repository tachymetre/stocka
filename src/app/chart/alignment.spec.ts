import * as fc from 'fast-check';
import { at, barsAt, tradingMinutes, weekdays } from '../../testing/sample-bars';
import { pricesAt } from './alignment';

const DAY = 86_400;

describe('pricesAt', () => {
  it('gives back the prices of a stock that trades at the same times', () => {
    const { time, close } = barsAt(weekdays('2026-12-01', '2026-12-23'));
    expect([...pricesAt(time, DAY, time, close)]).toEqual([...close]);
  });

  it('keeps the last price while the other exchange is closed', () => {
    const days = weekdays('2026-12-21', '2026-12-25');
    // Closed on Wednesday and Thursday.
    const other = barsAt([days[0], days[1], days[4]]);
    expect([...pricesAt(Float64Array.from(days), DAY, other.time, other.close)]).toEqual([100, 101, 101, 101, 102]);
  });

  it('has no price before the first trade', () => {
    const days = weekdays('2026-12-21', '2026-12-25');
    const other = barsAt(days.slice(3));
    expect([...pricesAt(Float64Array.from(days), DAY, other.time, other.close)]).toEqual([NaN, NaN, NaN, 100, 101]);
  });

  it('does not take the weekend of a cryptocurrency for its Friday', () => {
    const everyDay = barsAt(Array.from({ length: 8 }, (_, i) => at('2026-12-17') + i * DAY));
    const friday = at('2026-12-18');
    const monday = at('2026-12-21');
    const prices = pricesAt(Float64Array.of(friday, monday), DAY, everyDay.time, everyDay.close);
    expect([...prices]).toEqual([101, 104]);
  });

  it('ends a day with the last of its bars', () => {
    const { time, close } = barsAt(tradingMinutes(['2026-12-22', '2026-12-23'], 30));
    const days = Float64Array.of(at('2026-12-22'), at('2026-12-23'));
    expect([...pricesAt(days, DAY, time, close)]).toEqual([112, 125]);
  });

  it('always is the latest price known at the end of a bar', async () => {
    const times = fc
      .uniqueArray(fc.integer({ min: 0, max: 300 }), { maxLength: 60 })
      .map((list) => Float64Array.from(list.sort((a, b) => a - b)));
    await fc.assert(
      fc.property(times, times, fc.integer({ min: 1, max: 50 }), (slots, other, reach) => {
        const close = other.map((time) => time * 2 + 1);
        const expected = Array.from(slots, (slot) => {
          const latest = other.findLast((time) => time < slot + reach);
          return latest === undefined ? NaN : latest * 2 + 1;
        });
        expect([...pricesAt(slots, reach, other, close)]).toEqual(expected);
      }),
    );
  });
});
