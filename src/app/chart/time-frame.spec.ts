import { DATASETS } from '../../../shared/api';
import { at, tradingMinutes, weekdays } from '../../testing/sample-bars';
import {
  TIME_FRAMES,
  datasetFor,
  firstBarOfYear,
  isDaily,
  parseTimeFrame,
  viewportFor,
  withNextDays,
  withRestOfDay,
} from './time-frame';
import type { TimeFrame } from './time-frame';

const times = Float64Array.from(weekdays('2016-01-04', '2026-12-23'));

function firstDay(frame: TimeFrame, time = times): string {
  return new Date(time[viewportFor(frame, time).from] * 1000).toISOString().slice(0, 10);
}

describe('time frames', () => {
  it.each<[TimeFrame, string]>([
    ['6m', '2026-06-23'],
    ['ytd', '2026-01-01'],
    ['1y', '2025-12-23'],
    ['5y', '2021-12-23'],
    ['max', '2016-01-04'],
  ])('%s starts at %s', (frame, expected) => {
    expect(firstDay(frame)).toBe(expected);
    expect(viewportFor(frame, times).to).toBe(times.length);
  });

  it('starts at the next trading day when the exact date was a weekend', () => {
    const until = Float64Array.from(weekdays('2020-01-01', '2026-11-09'));
    // 9 May 2026 was a Saturday.
    expect(firstDay('6m', until)).toBe('2026-05-11');
  });

  it('goes back to the last day of a shorter month', () => {
    const until = Float64Array.from([at('2026-02-27'), at('2026-02-28'), at('2026-03-02'), at('2026-08-31')]);
    // There is no 31 February; without clamping this would become 3 March. The window
    // is widened to the minimum afterwards, so look at a history long enough for that.
    const long = Float64Array.from(weekdays('2024-01-01', '2026-08-31'));
    expect(firstDay('6m', long)).toBe('2026-03-02');
    expect(viewportFor('6m', until)).toEqual({ from: 0, to: 4 });
  });

  it('shows the whole history of a stock that is younger than the time frame', () => {
    const young = Float64Array.from(weekdays('2026-12-10', '2026-12-23'));
    expect(viewportFor('5y', young)).toEqual({ from: 0, to: 10 });
  });

  it('copes with an empty history', () => {
    expect(viewportFor('1y', new Float64Array(0))).toEqual({ from: 0, to: 0 });
  });

  it.each(['1d', '5d', '1m'] as const)('%s shows all of its own bars', (frame) => {
    expect(viewportFor(frame, times)).toEqual({ from: 0, to: times.length });
  });

  it('uses the same bars for every view from six months to a year', () => {
    expect(new Set(['6m', 'ytd', '1y'].map((frame) => datasetFor(frame as TimeFrame)))).toEqual(new Set(['1y']));
  });

  it('knows which views are windows on the daily bars', () => {
    const daily = TIME_FRAMES.filter(({ id }) => isDaily(id)).map(({ id }) => id);
    expect(daily).toEqual(['6m', 'ytd', '1y', '5y', 'max']);
  });

  it('only asks for datasets that the server knows', () => {
    for (const { id } of TIME_FRAMES) expect(DATASETS).toContain(datasetFor(id));
  });

  it.each([
    ['5y', '5y'],
    ['MAX', 'max'],
    ['2w', '1y'],
    ['', '1y'],
    [null, '1y'],
  ])('reads %j from the address bar as %s', (value, expected) => {
    expect(parseTimeFrame(value)).toBe(expected);
  });
});

describe('withNextDays', () => {
  const daysOf = (time: Float64Array) =>
    [...time].map((day) => new Date(day * 1000).toISOString().slice(0, 10));
  /** What the year to date shows on a day, with every slot along the axis. */
  const shownOn = (days: readonly number[]) => {
    const bars = Float64Array.from(days);
    const time = withNextDays(bars, firstBarOfYear(bars));
    const { from, to } = viewportFor('ytd', time);
    return daysOf(time.slice(from, to));
  };

  it('leaves room for the next trading days when a year has just begun', () => {
    expect(shownOn(weekdays('2026-01-05', '2027-01-04'))).toEqual([
      '2027-01-01',
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-07',
      '2027-01-08',
      '2027-01-11',
      '2027-01-12',
    ]);
  });

  it('knows that some markets are open on weekends', () => {
    const days = Array.from({ length: 12 }, (_, i) => at('2026-12-22') + i * 86_400);
    expect(shownOn(days)).toHaveLength(8);
    expect(shownOn(days).slice(0, 4)).toEqual(['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']);
  });

  it('changes nothing later in the year, or without older days to hide', () => {
    expect(withNextDays(times, firstBarOfYear(times))).toBe(times);
    const young = Float64Array.from(weekdays('2026-12-21', '2026-12-23'));
    expect(withNextDays(young, 0)).toBe(young);
    const none = new Float64Array(0);
    expect(withNextDays(none, firstBarOfYear(none))).toBe(none);
  });
});

describe('withRestOfDay', () => {
  // 9:30 to 16:00 in New York, in real UTC seconds.
  const session = { start: at('2026-12-23 14:30'), end: at('2026-12-23 21:00') };
  const morning = Float64Array.from(tradingMinutes(['2026-12-23'], 1).slice(0, 60));

  it('reserves the minutes until the market closes', () => {
    const day = withRestOfDay(morning, session, session.start + 3_600);
    expect(day).toHaveLength(390);
    expect(day.slice(0, 60)).toEqual(morning);
    expect(day[60] - day[59]).toBe(60);
    expect(day.at(-1)).toBe(at('2026-12-23 15:59'));
  });

  it.each([
    ['after the close', session.end],
    ['before the opening, when the bars are from the day before', session.start - 1],
  ])('changes nothing %s', (_, now) => {
    expect(withRestOfDay(morning, session, now)).toBe(morning);
  });

  it('changes nothing without a session, without bars, or in the last minute', () => {
    const full = Float64Array.from(tradingMinutes(['2026-12-23'], 1));
    const none = new Float64Array();
    expect(withRestOfDay(morning, null, session.start)).toBe(morning);
    expect(withRestOfDay(none, session, session.start)).toBe(none);
    expect(withRestOfDay(full, session, session.end - 1)).toBe(full);
  });
});
