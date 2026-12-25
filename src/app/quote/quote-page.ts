import { Component, computed, inject, signal } from '@angular/core';
import { PriceChart } from '../chart/price-chart';
import type { Excerpt } from '../chart/price-chart';
import { QuoteStore } from '../data/quote-store';
import { SymbolSearch } from '../search/symbol-search';
import { Headline } from './headline';
import { HistoryTable } from './history-table';
import { KeyStats } from './key-stats';

@Component({
  selector: 'app-quote-page',
  imports: [Headline, HistoryTable, KeyStats, PriceChart, SymbolSearch],
  host: { '[attr.aria-busy]': 'store.isLoading()' },
  template: `
    <app-headline [symbol]="store.lookup()?.symbol ?? ''" [quote]="store.quote()" />
    <app-price-chart
      [name]="name()"
      [chart]="store.chart()"
      [error]="store.chartError()"
      [frame]="store.lookup()?.frame ?? '1y'"
      (frameChange)="store.changeFrame($event)"
      (frameLikely)="store.prefetchFrame($event)"
      (retry)="store.retry()"
      (removed)="store.stopComparing($event)"
      (settled)="excerpt.set($event)"
      (drawn)="drawnIn.set($event)"
    >
      <app-symbol-search compare />
    </app-price-chart>
    <app-key-stats
      [quote]="store.quote()"
      [details]="store.details()"
      (retry)="store.retryDetails()"
    />
    <app-history-table [excerpt]="excerpt()" />
    <p class="muted timing" data-testid="timing">{{ timing() }}</p>
  `,
})
export class QuotePage {
  protected readonly store = inject(QuoteStore);
  protected readonly excerpt = signal<Excerpt | null>(null);
  protected readonly drawnIn = signal(0);

  protected readonly name = computed(
    () => this.store.quote()?.symbol ?? this.store.lookup()?.symbol ?? '',
  );
  protected readonly timing = computed(() => {
    const answeredIn = this.store.answeredIn();
    if (answeredIn === null) return '\u00a0';
    return `From lookup to chart in ${Math.round(answeredIn)} ms. Last frame drawn in ${this.drawnIn().toFixed(1)} ms.`;
  });
}
