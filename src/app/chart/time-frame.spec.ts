import { DATASETS } from '../../../shared/api';
import { at, weekdays } from '../../testing/sample-bars';
import { TIME_FRAMES, datasetFor, parseTimeFrame, viewportFor } from './time-frame';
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
