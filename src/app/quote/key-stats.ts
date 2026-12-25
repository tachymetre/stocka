import { Component, computed, input, output } from '@angular/core';
import type { Quote, QuoteDetails } from '../../../shared/api';
import type { Details } from '../data/quote-store';
import { download, toCsv } from '../shared/csv';
import type { Cell } from '../shared/csv';
import {
  formatCompact,
  formatDate,
  formatDateTime,
  formatPercent,
  formatPrice,
  formatWhole,
} from '../shared/format';

interface Stat {
  readonly label: string;
  readonly text: string;
  /** Where the price stands between a low and a high, from 0 to 1. */
  readonly position?: number;
}

const NONE = '–';
const PENDING = '';

@Component({
  selector: 'app-key-stats',
  template: `
    <div class="section-head">
      <h2 id="stats-title">Key figures</h2>
      <button type="button" [disabled]="!quote()" (click)="save()">Download CSV</button>
    </div>
    <dl aria-labelledby="stats-title">
      @for (stat of stats(); track stat.label) {
        <div>
          <dt>{{ stat.label }}</dt>
          <dd>
            {{ stat.text }}
            @if (stat.position !== undefined) {
              <span class="position" aria-hidden="true" [style.--at]="stat.position"></span>
            }
          </dd>
        </div>
      }
    </dl>
    @if (details().state === 'failed') {
      <p class="notice" role="status">
        Some figures could not be loaded.
        <button type="button" (click)="retry.emit()">Try again</button>
      </p>
    }
  `,
})
export class KeyStats {
  readonly quote = input.required<Quote | null>();
  readonly details = input.required<Details>();
  readonly retry = output();

  protected readonly stats = computed<Stat[]>(() => {
    const quote = this.quote();
    const result = this.details();
    const details = result.state === 'ready' ? result.value : null;
    const decimals = quote?.decimals ?? 2;

    const from = <T>(
      source: T | null,
      pending: boolean,
      pick: (source: T) => number | string | null,
      format: (value: number) => string,
    ): string => {
      if (!source) return pending ? PENDING : NONE;
      const value = pick(source);
      return value === null ? NONE : typeof value === 'string' ? value : format(value);
    };
    const now = (pick: (quote: Quote) => number | null, format: (value: number) => string) =>
      from(quote, true, pick, format);
    const later = (
      pick: (details: QuoteDetails) => number | string | null,
      format: (value: number) => string = String,
    ) => from(details, result.state === 'loading', pick, format);
    const price = (value: number) => formatPrice(value, decimals);

    const between = (label: string, low?: number | null, high?: number | null): Stat => {
      if (!quote) return { label, text: PENDING };
      if (low == null || high == null) return { label, text: NONE };
      const position = high > low ? (quote.price - low) / (high - low) : 0.5;
      return {
        label,
        text: `${price(low)} – ${price(high)}`,
        position: Math.min(Math.max(position, 0), 1),
      };
    };

    return [
      { label: 'Previous close', text: now((q) => q.previousClose, price) },
      { label: 'Open', text: now((q) => q.open, price) },
      between('Day low – high', quote?.dayLow, quote?.dayHigh),
      between('52-week low – high', quote?.yearLow, quote?.yearHigh),
      { label: 'Bid', text: later((d) => d.bid, price) },
      { label: 'Ask', text: later((d) => d.ask, price) },
      { label: 'Volume', text: now((q) => q.volume, formatWhole) },
      { label: 'Average volume', text: later((d) => d.averageVolume, formatWhole) },
      { label: 'Market cap', text: later((d) => d.marketCap, formatCompact) },
      { label: 'Beta', text: later((d) => d.beta, formatPrice) },
      { label: 'P/E ratio (12 months)', text: later((d) => d.peRatio, formatPrice) },
      { label: 'EPS (12 months)', text: later((d) => d.eps, formatPrice) },
      { label: 'Dividend (yield)', text: later(dividend) },
      { label: 'Ex-dividend date', text: later((d) => d.exDividendDate, formatDate) },
      { label: 'Next earnings', text: later((d) => d.earningsDate, formatDate) },
      { label: '1-year target', text: later((d) => d.targetPrice, price) },
      { label: 'Sector', text: later((d) => d.sector) },
      { label: 'Industry', text: later((d) => d.industry) },
    ];
  });

  protected save(): void {
    const quote = this.quote();
    if (!quote) return;
    const result = this.details();
    const { session, decimals, time, zone, ...figures } = quote;
    const { earningsDate, exDividendDate, ...details } =
      result.state === 'ready' ? result.value : ({} as Partial<QuoteDetails>);
    const date = (value: number | null | undefined) => (value ? formatDate(value) : null);
    const rows: [string, Cell][] = [
      ...(Object.entries(figures) as [string, Cell][]),
      ['time', `${formatDateTime(time)} ${zone}`],
      ...(Object.entries(details) as [string, Cell][]),
      ['earningsDate', date(earningsDate)],
      ['exDividendDate', date(exDividendDate)],
    ];
    download(`stock_summary_${quote.symbol}.csv`, toCsv([['field', 'value'], ...rows]));
  }
}

function dividend({ dividendRate, dividendYield }: QuoteDetails): string | null {
  if (dividendRate === null) return null;
  const rate = formatPrice(dividendRate);
  return dividendYield === null ? rate : `${rate} (${formatPercent(dividendYield)})`;
}
