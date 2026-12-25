import * as fc from 'fast-check';
import { at, tradingMinutes, weekdays } from '../../testing/sample-bars';
import { TimeAxis } from './time-axis';

const WIDTH = 900;
const GAP = 64;

function labels(times: number[], intraday: boolean, from = 0, to = times.length, width = WIDTH): string[] {
  const axis = new TimeAxis(Float64Array.from(times), intraday);
  return axis.ticks({ from, to }, width / (to - from), GAP).map(({ label }) => label);
}

describe('TimeAxis', () => {
  it('names the months of a year and shows the year in January', () => {
    expect(labels(weekdays('2025-12-23', '2026-12-23'), false)).toEqual([
      '2026', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ]);
  });

  it('switches to weeks, then to days when zooming in', () => {
    const times = weekdays('2025-12-23', '2026-12-23');
    const last = times.length;
    expect(labels(times, false, last - 40)).toEqual([
      'Nov 2', 'Nov 9', 'Nov 16', 'Nov 23', 'Nov 30', 'Dec 7', 'Dec 14', 'Dec 21',
    ]);
    expect(labels(times, false, last - 8)).toEqual([
      'Dec 14', 'Dec 15', 'Dec 16', 'Dec 17', 'Dec 18', 'Dec 21', 'Dec 22', 'Dec 23',
    ]);
  });

  it('uses years for a long history', () => {
    expect(labels(weekdays('1980-12-12', '2026-12-23'), false)).toEqual([
      '1985', '1990', '1995', '2000', '2005', '2010', '2015', '2020', '2025',
    ]);
  });

  it('shows the hours of a day, and fewer of them on a phone', () => {
    const day = tradingMinutes(['2026-12-23'], 1);
    expect(labels(day, true)).toEqual([
      '10 AM', '10:30', '11 AM', '11:30', '12 PM', '12:30', '1 PM', '1:30', '2 PM', '2:30', '3 PM', '3:30',
    ]);
    expect(labels(day, true, 0, day.length, 320)).toEqual(['10 AM', '12 PM', '2 PM']);
  });

  it('shows minutes when zoomed into a day', () => {
    expect(labels(tradingMinutes(['2026-12-23'], 1), true, 0, 40)).toEqual([
      '9:35', '9:40', '9:45', '9:50', '9:55', '10 AM', '10:05',
    ]);
  });

  it('marks where a new day starts, although the nights take no room', () => {
    const days = ['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'];
    const axis = new TimeAxis(Float64Array.from(tradingMinutes(days, 5)), true);
    const ticks = axis.ticks({ from: 0, to: 390 }, WIDTH / 390, GAP);
    expect(ticks.filter(({ major }) => major)).toEqual([
      { index: 78, label: 'Dec 18', major: true },
      { index: 156, label: 'Dec 21', major: true },
      { index: 234, label: 'Dec 22', major: true },
      { index: 312, label: 'Dec 23', major: true },
    ]);
  });

  it('never puts two labels too close together', async () => {
    const daily = new TimeAxis(Float64Array.from(weekdays('1980-12-12', '2026-12-23')), false);
    const intraday = new TimeAxis(
      Float64Array.from(tradingMinutes(['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'], 5)),
      true,
    );
    await fc.assert(
      fc.property(
        fc.constantFrom({ axis: daily, count: 12_009 }, { axis: intraday, count: 312 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        ({ axis, count }, a, b) => {
          const from = Math.min(a, b) * (count - 8);
          const to = Math.max(Math.max(a, b) * count, from + 8);
          const barWidth = WIDTH / (to - from);
          const ticks = axis.ticks({ from, to }, barWidth, GAP);
          for (let i = 1; i < ticks.length; i++) {
            expect((ticks[i].index - ticks[i - 1].index) * barWidth).toBeGreaterThanOrEqual(GAP * 0.75);
          }
        },
      ),
    );
  });

  it('copes with one bar and with none', () => {
    expect(labels([at('2026-12-23')], false)).toEqual([]);
    expect(new TimeAxis(new Float64Array(0), true).ticks({ from: 0, to: 0 }, 1, GAP)).toEqual([]);
  });
});
