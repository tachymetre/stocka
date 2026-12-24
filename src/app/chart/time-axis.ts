import { formatDay, formatMonth, formatTime, formatYear } from '../shared/format';
import type { Viewport } from './viewport';

const MINUTE = 60;
const HOUR = 3_600;
const DAY = 86_400;
const MONTH = 30.44 * DAY;
const YEAR = 365.25 * DAY;

export interface TimeTick {
  readonly index: number;
  readonly label: string;
  /** Starts a new day on an intraday chart, or a new year on a daily one. */
  readonly major: boolean;
}

interface Step {
  /** Typical distance between two ticks. */
  readonly seconds: number;
  /** A tick goes wherever this value changes from one bar to the next. */
  readonly key: (index: number) => number;
  readonly label: (time: number) => string;
}

/**
 * Places the labels under a chart.
 *
 * Bars are evenly spaced and nights, weekends and holidays take no room, so ticks
 * cannot be computed from a linear time scale. They sit on the first bar of each
 * new hour, day, month or year instead.
 */
export class TimeAxis {
  readonly #time: Float64Array;
  /** Months since year 0, per bar. */
  readonly #months: Int32Array;
  readonly #intraday: boolean;
  readonly #steps: readonly Step[];
  /** Average seconds between bars, including the hours the market is closed. */
  readonly #calendarSpacing: number;
  /** Seconds between two bars of the same session. */
  readonly #barSpacing: number;

  constructor(time: Float64Array, intraday: boolean) {
    const count = time.length;
    this.#time = time;
    this.#months = monthNumbers(time);
    this.#intraday = intraday;
    this.#calendarSpacing = count > 1 ? (time[count - 1] - time[0]) / (count - 1) : DAY;
    this.#barSpacing = count > 1 ? time[1] - time[0] : MINUTE;
    this.#steps = intraday ? this.#intradaySteps() : this.#dailySteps();
  }

  /** Ticks for the visible bars, at least `minGap` apart. Both widths in the same unit. */
  ticks(view: Viewport, barWidth: number, minGap: number): TimeTick[] {
    const step = this.#steps.find((s) => this.#barsPer(s) * barWidth >= minGap) ?? this.#steps[this.#steps.length - 1];
    const ticks: TimeTick[] = [];
    const last = Math.min(this.#time.length, Math.ceil(view.to));
    for (let i = Math.max(1, Math.floor(view.from)); i < last; i++) {
      if (step.key(i) === step.key(i - 1)) continue;
      const major = this.#isMajor(i);
      const tick: TimeTick = { index: i, major, label: this.#label(step, i, major) };
      const previous = ticks[ticks.length - 1];
      if (previous && (i - previous.index) * barWidth < minGap * 0.75) {
        // Too close: the start of a day or year wins over an ordinary tick.
        if (major && !previous.major) ticks[ticks.length - 1] = tick;
      } else {
        ticks.push(tick);
      }
    }
    return ticks;
  }

  #barsPer(step: Step): number {
    return step.seconds / (step.seconds < DAY ? this.#barSpacing : this.#calendarSpacing);
  }

  #isMajor(index: number): boolean {
    return this.#intraday
      ? Math.floor(this.#time[index] / DAY) !== Math.floor(this.#time[index - 1] / DAY)
      : Math.floor(this.#months[index] / 12) !== Math.floor(this.#months[index - 1] / 12);
  }

  #label(step: Step, index: number, major: boolean): string {
    const time = this.#time[index];
    if (this.#intraday) return major ? formatDay(time) : step.label(time);
    // Months read "Oct, Nov, Dec, 2026, Feb": the year replaces its first month.
    return major && step.seconds >= MONTH ? formatYear(time) : step.label(time);
  }

  #intradaySteps(): Step[] {
    const every = (seconds: number): Step => ({
      seconds,
      key: (i) => Math.floor(this.#time[i] / seconds),
      label: hourLabel,
    });
    return [
      ...[5, 15, 30].map((minutes) => every(minutes * MINUTE)),
      ...[1, 2, 3, 6].map((hours) => every(hours * HOUR)),
      ...[1, 2, 7].map((days) => every(days * DAY)),
    ];
  }

  #dailySteps(): Step[] {
    const months = (count: number): Step => ({
      seconds: count * MONTH,
      key: (i) => Math.floor(this.#months[i] / count),
      label: formatMonth,
    });
    const years = (count: number): Step => ({
      seconds: count * YEAR,
      key: (i) => Math.floor(this.#months[i] / (12 * count)),
      label: formatYear,
    });
    return [
      { seconds: DAY, key: (i) => i, label: formatDay },
      // Weeks start on Monday, and 1 January 1970 was a Thursday.
      { seconds: 7 * DAY, key: (i) => Math.floor((this.#time[i] / DAY + 3) / 7), label: formatDay },
      ...[1, 2, 3, 6].map(months),
      ...[1, 2, 5, 10, 20].map(years),
    ];
  }
}

function hourLabel(time: number): string {
  // "10 AM" on the hour, "10:30" in between.
  const [clock, half] = formatTime(time).split(' ');
  return clock.endsWith(':00') ? `${clock.slice(0, -3)} ${half}` : clock;
}

/** Creates one `Date` per month instead of one per bar. */
function monthNumbers(time: Float64Array): Int32Array {
  const months = new Int32Array(time.length);
  let start = Infinity;
  let end = -Infinity;
  let month = 0;
  for (let i = 0; i < time.length; i++) {
    if (time[i] < start || time[i] >= end) {
      const date = new Date(time[i] * 1000);
      const year = date.getUTCFullYear();
      month = year * 12 + date.getUTCMonth();
      start = Date.UTC(year, date.getUTCMonth(), 1) / 1000;
      end = Date.UTC(year, date.getUTCMonth() + 1, 1) / 1000;
    }
    months[i] = month;
  }
  return months;
}
