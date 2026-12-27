import { Component, computed, effect, input, signal } from '@angular/core';
import { firstBarAt } from '../../../shared/bars';
import { splitFactor } from '../chart/events';
import { STRENGTH_NAME } from '../chart/indicators';
import type { Excerpt } from '../chart/price-chart';
import { changeAt } from '../chart/summary';
import { visibleBars } from '../chart/viewport';
import { download, toCsv } from '../shared/csv';
import type { Cell } from '../shared/csv';
import {
  formatBarTime,
  formatChange,
  formatPrice,
  formatWhole,
} from '../shared/format';
import { textScale } from '../shared/text-scale';

/** In pixels, with the usual text size. */
const ROW_HEIGHT = 32;
const VISIBLE_ROWS = 12;
/** Rows above and below the visible ones, so that fast scrolling does not show gaps. */
const SPARE_ROWS = 6;

/**
 * The bars that the chart shows, newest first.
 *
 * Only the rows on screen exist. That is all it takes to scroll through twelve
 * thousand days, and it needs no grid library.
 */
@Component({
  selector: 'app-history-table',
  template: `
    <div class="section-head">
      <h2 id="history-title">Price history</h2>
      <span class="muted">{{ countText() }}</span>
      <button type="button" [disabled]="count() === 0" (click)="save()">Download CSV</button>
    </div>
    <div
      class="history"
      [style.--row]="rowHeight + 'px'"
      tabindex="0"
      role="region"
      aria-labelledby="history-title"
      (scroll)="follow($event)"
    >
      <table [attr.aria-rowcount]="count() + 1">
        <thead>
          <tr aria-rowindex="1">
            <th scope="col">{{ data()?.intraday ? 'Time' : 'Date' }}</th>
            <th scope="col">Open</th>
            <th scope="col">High</th>
            <th scope="col">Low</th>
            <th scope="col">Close</th>
            <th scope="col">Change</th>
            <th scope="col">Volume</th>
          </tr>
        </thead>
        <tbody>
          <tr aria-hidden="true" class="spacer" [style.height.px]="firstRow() * rowHeight"></tr>
          @for (row of rows(); track $index) {
            <tr [attr.aria-rowindex]="row.number + 1">
              <th scope="row">{{ row.time }}</th>
              <td>{{ row.open }}</td>
              <td>{{ row.high }}</td>
              <td>{{ row.low }}</td>
              <td>{{ row.close }}</td>
              <td [class.up]="row.direction > 0" [class.down]="row.direction < 0">
                {{ row.change }}
              </td>
              <td>{{ row.volume }}</td>
            </tr>
          }
          <tr aria-hidden="true" class="spacer" [style.height.px]="spaceBelow()"></tr>
        </tbody>
      </table>
    </div>
  `,
})
export class HistoryTable {
  readonly excerpt = input.required<Excerpt | null>();

  protected readonly data = computed(() => this.excerpt()?.chart.data);
  protected readonly rowHeight = Math.round(ROW_HEIGHT * textScale());
  protected readonly scrolledTo = signal(0);

  readonly #range = computed(() => {
    const excerpt = this.excerpt();
    if (!excerpt) return { first: 0, end: 0 };
    return visibleBars(excerpt.view, excerpt.chart.data.bars.close.length);
  });
  protected readonly count = computed(() => this.#range().end - this.#range().first);
  protected readonly countText = computed(() => {
    const data = this.data();
    if (!data) return '';
    const unit = `${data.intraday ? 'bar' : 'day'}${this.count() === 1 ? '' : 's'}`;
    return `${formatWhole(this.count())} ${unit} in the chart`;
  });

  protected readonly firstRow = computed(() => {
    const row = Math.floor(this.scrolledTo() / this.rowHeight) - SPARE_ROWS;
    return Math.max(0, Math.min(row, this.count() - VISIBLE_ROWS - 2 * SPARE_ROWS));
  });
  readonly #lastRow = computed(() =>
    Math.min(this.count(), this.firstRow() + VISIBLE_ROWS + 2 * SPARE_ROWS),
  );
  protected readonly spaceBelow = computed(() => (this.count() - this.#lastRow()) * this.rowHeight);

  protected readonly rows = computed(() => {
    const data = this.data();
    if (!data) return [];
    const { bars, decimals, intraday } = data;
    const newest = this.#range().end - 1;
    return Array.from({ length: this.#lastRow() - this.firstRow() }, (_, i) => {
      const number = this.firstRow() + i + 1;
      const index = newest - number + 1;
      const change = changeAt(data, index);
      return {
        number,
        time: formatBarTime(bars.time[index], intraday),
        open: formatPrice(bars.open[index], decimals),
        high: formatPrice(bars.high[index], decimals),
        low: formatPrice(bars.low[index], decimals),
        close: formatPrice(bars.close[index], decimals),
        direction: change ?? 0,
        change: formatChange(change),
        volume: formatWhole(bars.volume[index]),
      };
    });
  });

  /** Known since the first scroll event; until then there is nothing to scroll back. */
  #scroller: Element | null = null;

  constructor() {
    let before: Excerpt | null = null;
    effect(() => {
      const excerpt = this.excerpt();
      const scroller = this.#scroller;
      if (!scroller) {
        // Nobody has moved it yet.
      } else if (excerpt?.chart.lookup !== before?.chart.lookup) {
        // Another stock or time frame starts at the top again.
        scroller.scrollTop = 0;
      } else if (excerpt && before && excerpt.chart !== before.chart && scroller.scrollTop > 0) {
        // Whoever has scrolled down keeps the same rows in sight when new ones appear at the top.
        scroller.scrollTop += countNewer(excerpt, before) * this.rowHeight;
      }
      before = excerpt;
    });
  }

  protected follow(event: Event): void {
    this.#scroller = event.target as Element;
    this.scrolledTo.set(this.#scroller.scrollTop);
  }

  protected save(): void {
    const chart = this.excerpt()?.chart;
    if (!chart) return;
    const { bars, intraday, events, compared, averages, strength } = chart.data;
    const { first, end } = this.#range();
    const others = compared.flatMap(({ symbol, close }) => (close ? [{ symbol, close }] : []));
    const symbols = others.map(({ symbol }) => symbol);
    const more = [...others, ...averages];
    if (strength) more.push({ symbol: STRENGTH_NAME, close: strength });
    const stamp = (index: number) => {
      const iso = new Date(bars.time[index] * 1000).toISOString();
      return intraday ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10);
    };
    const names = [
      ...(events.length > 0 ? ['dividend', 'split'] : []),
      ...more.map(({ symbol }) => symbol),
    ];
    const eventAt = new Map(events.map((event) => [event.index, event]));
    // Eight decimals are enough for the cheapest coin, and leave out the noise of dividing.
    const round = (value: number) => (Number.isNaN(value) ? null : Number(value.toFixed(8)));
    const rows: Cell[][] = [['date', 'open', 'high', 'low', 'close', 'volume', ...names]];
    for (let i = end - 1; i >= first; i--) {
      const { dividend = null, split } = eventAt.get(i) ?? {};
      rows.push([
        stamp(i),
        bars.open[i],
        bars.high[i],
        bars.low[i],
        bars.close[i],
        bars.volume[i],
        ...(events.length > 0 ? [dividend, split ? round(splitFactor(split)) : null] : []),
        ...more.map(({ close }) => round(close[i])),
      ]);
    }
    const days = [stamp(first), stamp(end - 1)].map((text) => text.slice(0, 10));
    const stocks = [chart.lookup.symbol, ...symbols].join('_');
    download(`${stocks}_history_${days.join('_')}.csv`, toCsv(rows));
  }
}

/** How many bars in the table are newer than any of those that were in it before. */
function countNewer(now: Excerpt, before: Excerpt): number {
  const endOf = ({ chart, view }: Excerpt) => visibleBars(view, chart.data.bars.time.length).end;
  const newest = before.chart.data.bars.time[endOf(before) - 1];
  return Math.max(0, endOf(now) - 1 - firstBarAt(now.chart.data.bars.time, newest));
}
