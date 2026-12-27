import type { StockEvents } from '../../../shared/api';
import { firstBarAt } from '../../../shared/bars';
import { formatPrice } from '../shared/format';
import type { ChartData } from './chart-data';

const DAY = 86_400;

/** What happened on the day of a bar. */
export interface BarEvent {
  readonly index: number;
  /** What was paid for a share. */
  readonly dividend: number | null;
  /** How many new shares there were for how many old ones, e.g. `4:1`. */
  readonly split: string | null;
}

/** Up to a day from the history, and from then on from an answer that knows more recent ones. */
export function mergeEvents(
  history: StockEvents | undefined,
  recent: StockEvents | undefined,
  time: number,
): StockEvents {
  const isBefore = ([day]: readonly [number, unknown]) => day * DAY < time;
  return {
    dividends: [...(history?.dividends.filter(isBefore) ?? []), ...(recent?.dividends ?? [])],
    splits: [...(history?.splits.filter(isBefore) ?? []), ...(recent?.splits ?? [])],
  };
}

/** Finds the first bar of each day, or of the next one when nobody traded on that day. */
export function placeEvents(events: StockEvents | undefined, time: Float64Array): BarEvent[] {
  if (!events || time.length === 0) return [];
  const placed = new Map<number, BarEvent>();
  const place = (day: number, add: (event: BarEvent) => Partial<BarEvent>) => {
    const index = firstBarAt(time, day * DAY);
    if ((day + 1) * DAY <= time[0] || index === time.length) return;
    const event = placed.get(index) ?? { index, dividend: null, split: null };
    placed.set(index, { ...event, ...add(event) });
  };
  for (const [day, amount] of events.dividends) {
    place(day, ({ dividend }) => ({ dividend: Number(((dividend ?? 0) + amount).toFixed(8)) }));
  }
  for (const [day, ratio] of events.splits) {
    place(day, ({ split }) => ({ split: split ? `${split}, ${ratio}` : ratio }));
  }
  return [...placed.values()].sort((a, b) => a.index - b.index);
}

/** `Dividend 0.26 USD`, `Split 4:1`, or both. */
export function describeEvent(
  { dividend, split }: Pick<BarEvent, 'dividend' | 'split'>,
  { currency, decimals }: Pick<ChartData, 'currency' | 'decimals'>,
): string {
  const parts = split === null ? [] : [`split ${split}`];
  if (dividend !== null) {
    // Splits that came later make old dividends tiny.
    let digits = decimals;
    while (digits < 8 && Number(dividend.toFixed(digits)) !== dividend) digits++;
    parts.push(`dividend ${formatPrice(dividend, digits)} ${currency}`);
  }
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How many new shares there were for a single old one. */
export function splitFactor(split: string): number {
  const factors = split.split(', ').map((ratio) => {
    const [after, before] = ratio.split(':').map(Number);
    return after / before;
  });
  return factors.reduce((product, factor) => product * factor);
}

/** The closest event before a bar, or after it. */
export function nextEvent(
  events: readonly BarEvent[],
  index: number,
  direction: 1 | -1,
): BarEvent | undefined {
  return direction > 0
    ? events.find((event) => event.index > index)
    : events.findLast((event) => event.index < index);
}

const spacings = new WeakMap<readonly BarEvent[], number>();

/** How many bars there are between most events and the next. */
export function usualSpacing(events: readonly BarEvent[]): number {
  let spacing = spacings.get(events);
  if (spacing === undefined) {
    const gaps = events.slice(1).map(({ index }, i) => index - events[i].index);
    // The median, because some companies have paid nothing for years, or a little extra.
    spacing = gaps.sort((a, b) => a - b)[gaps.length >> 1] ?? Infinity;
    spacings.set(events, spacing);
  }
  return spacing;
}
