import type { Dataset } from '../../../shared/api';
import { firstBarAt } from '../../../shared/bars';
import { MIN_VISIBLE_BARS, fitViewport } from './viewport';
import type { Viewport } from './viewport';

export const TIME_FRAMES = [
  { id: '1d', label: '1D', name: '1 day' },
  { id: '5d', label: '5D', name: '5 days' },
  { id: '1m', label: '1M', name: '1 month' },
  { id: '6m', label: '6M', name: '6 months' },
  { id: 'ytd', label: 'YTD', name: 'Year to date' },
  { id: '1y', label: '1Y', name: '1 year' },
  { id: '5y', label: '5Y', name: '5 years' },
  { id: 'max', label: 'Max', name: 'Full history' },
] as const;

export type TimeFrame = (typeof TIME_FRAMES)[number]['id'];

const DAY = 86_400;

export const DEFAULT_TIME_FRAME: TimeFrame = '1y';

export function parseTimeFrame(value: string | null): TimeFrame {
  return TIME_FRAMES.find(({ id }) => id === value?.toLowerCase())?.id ?? DEFAULT_TIME_FRAME;
}

/**
 * The bars a time frame is drawn from. Everything from six months up is a window
 * on the same daily bars, so switching between those needs no request at all.
 */
export function datasetFor(frame: TimeFrame): Dataset {
  switch (frame) {
    case '1d':
    case '5d':
      return frame;
    case '1m':
      return '1mo';
    case '6m':
    case 'ytd':
    case '1y':
      return '1y';
    case '5y':
    case 'max':
      return 'max';
  }
}

/** The window a time frame opens with. It ends at the last bar, not at today's date. */
export function viewportFor(frame: TimeFrame, time: Float64Array): Viewport {
  const count = time.length;
  const start = count === 0 ? null : startOf(frame, time[count - 1]);
  return fitViewport(start === null ? 0 : firstBarAt(time, start), count, count);
}

function startOf(frame: TimeFrame, end: number): number | null {
  const date = new Date(end * 1000);
  switch (frame) {
    case '6m':
      return monthsBefore(date, 6);
    case 'ytd':
      return Date.UTC(date.getUTCFullYear(), 0, 1) / 1000;
    case '1y':
      return monthsBefore(date, 12);
    case '5y':
      return monthsBefore(date, 60);
    default:
      return null;
  }
}

function monthsBefore(date: Date, months: number): number {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() - months;
  // Six months before August 31 is the last day of February, not March 3.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)) / 1000;
}

/** The first bar of the year in which daily bars end. */
export function firstBarOfYear(time: Float64Array): number {
  const start = time.length === 0 ? null : startOf('ytd', time[time.length - 1]);
  return start === null ? 0 : firstBarAt(time, start);
}

/**
 * Adds the next days to a year that has just begun. A chart needs some bars to look like one, and
 * without these, the year to date would fill up with days of the year before.
 */
export function withNextDays(time: Float64Array, yearStart: number): Float64Array {
  const missing = MIN_VISIBLE_BARS - (time.length - yearStart);
  if (yearStart === 0 || missing <= 0) return time;
  const isOpen = (day: number) => ![0, 6].includes(new Date(day * 1000).getUTCDay());
  const neverCloses = !time.slice(-MIN_VISIBLE_BARS).every(isOpen);
  const days = [...time];
  for (let day = time[time.length - 1] + DAY; days.length < time.length + missing; day += DAY) {
    if (neverCloses || isOpen(day)) days.push(day);
  }
  return Float64Array.from(days);
}

/** Whether a time frame is a window on the daily bars, and so has a longer history behind it. */
export function isDaily(frame: TimeFrame): boolean {
  return datasetFor(frame) === '1y' || datasetFor(frame) === 'max';
}

/**
 * Adds the minutes until the market closes, so that a chart of today keeps the
 * same scale all day and shows how much of it is left.
 *
 * `session` and `now` are UTC seconds, `time` has one-minute bars in exchange time.
 */
export function withRestOfDay(
  time: Float64Array,
  session: { readonly start: number; readonly end: number } | null,
  now: number,
): Float64Array {
  if (!session || time.length === 0 || now < session.start || now >= session.end) return time;
  const first = time[0];
  const last = time[time.length - 1];
  const minutes = Math.round((session.end - session.start - (last - first)) / 60) - 1;
  if (minutes <= 0) return time;
  const day = new Float64Array(time.length + minutes);
  day.set(time);
  for (let i = 1; i <= minutes; i++) day[time.length - 1 + i] = last + i * 60;
  return day;
}
