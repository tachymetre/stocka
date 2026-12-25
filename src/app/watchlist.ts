import { Component, afterRenderEffect, computed, inject, untracked } from '@angular/core';
import { relativeChange } from './chart/summary';
import { LivePrices } from './data/live-prices';
import { WatchlistStore } from './data/watchlist-store';
import { LiveButton } from './live-button';
import { LookupLink } from './search/lookup-link';
import { Flash } from './shared/flash';
import { formatChange, formatPrice } from './shared/format';

/** The rest of a line without prices, or while they are on their way. */
const NO_PRICES = {
  overview: null,
  currency: '',
  change: 0,
  changeText: '',
  trend: '',
  path: '',
};

/** Someone's own stocks, with their prices and a tiny chart of the past year. */
@Component({
  selector: 'app-watchlist',
  imports: [Flash, LiveButton, LookupLink],
  template: `
    <div class="section-head">
      <h2 id="watchlist-title">Watchlist</h2>
      @if (live.isOpen()) {
        <app-live-button />
      }
      @if (canTryAgain()) {
        <button type="button" (click)="store.load()">Try again</button>
      }
    </div>
    @if (rows().length > 0) {
      <div class="watchlist">
        <p class="muted" aria-hidden="true">
          <span class="trend">1 year</span>
          <span class="price">Price</span>
          <span class="change">1 day</span>
        </p>
        <ul aria-labelledby="watchlist-title">
          @for (row of rows(); track row.symbol) {
            <li>
              <a [appLookup]="row.symbol">
                <strong>{{ row.symbol }}</strong>
                &ngsp;
                <span class="name muted">{{ row.name }}</span>
                &ngsp;
                @if (row.path) {
                  <svg
                    class="trend"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    role="img"
                    [attr.aria-label]="row.trend"
                  >
                    <path [attr.d]="row.path" />
                  </svg>
                }
                <span class="price">
                  @if (row.price) {
                    <span [appFlash]="row.overview">{{ row.price }}</span>
                    &ngsp;
                    <span class="muted">{{ row.currency }}</span>
                  }
                </span>
                <span class="change" [class.up]="row.change > 0" [class.down]="row.change < 0">
                  {{ row.changeText }}
                </span>
              </a>
              <button
                type="button"
                [attr.aria-label]="'Remove ' + row.symbol + ' from the watchlist'"
                (click)="remove(row.symbol, $event)"
              >
                ×
              </button>
            </li>
          }
        </ul>
      </div>
    } @else {
      <p>There is nothing on it. Open a stock and press “Watch” to find it here.</p>
      <button type="button" (click)="store.restoreExamples()">Bring the examples back</button>
    }
  `,
})
export class Watchlist {
  protected readonly store = inject(WatchlistStore);
  protected readonly live = inject(LivePrices);

  protected readonly rows = computed(() =>
    this.store.stocks().map(({ symbol, name }) => {
      const overview = this.store.overviews().get(symbol);
      if (!overview) {
        return { ...NO_PRICES, symbol, name, price: this.store.problems().get(symbol) ?? '' };
      }
      const { price, previousClose, decimals, currency, trend } = overview;
      const change = relativeChange(price, previousClose);
      return {
        symbol,
        name,
        overview,
        price: formatPrice(price, decimals),
        currency,
        change: change ?? 0,
        changeText: formatChange(change),
        trend: describeTrend(trend),
        path: pathThrough(trend),
      };
    }),
  );
  protected readonly canTryAgain = computed(() =>
    this.store.stocks().some(({ symbol }) => this.store.problems().get(symbol) === 'failed'),
  );

  constructor() {
    // Whenever the list appears or changes, maybe in another tab. Prerendering has no use for prices.
    afterRenderEffect(() => {
      this.store.stocks();
      untracked(() => void this.store.load());
    });
  }

  protected remove(symbol: string, event: MouseEvent): void {
    // The button is about to go, and those who came with the keyboard need another place to be.
    if (event.detail === 0) {
      const line = (event.target as Element).closest('li')!;
      const next = line.nextElementSibling ?? line.previousElementSibling;
      next?.querySelector('button')?.focus();
    }
    this.store.remove(symbol);
  }
}

function describeTrend(trend: readonly number[]): string {
  const change = trend[trend.length - 1] - trend[0];
  return change > 0 ? 'Up in one year' : change < 0 ? 'Down in one year' : 'No change in one year';
}

/** A line through all points, in a square of 100 by 100. */
function pathThrough(trend: readonly number[]): string {
  if (trend.length < 2) return '';
  const step = 100 / (trend.length - 1);
  return `M${trend.map((value, i) => `${(i * step).toFixed(1)} ${100 - value}`).join('L')}`;
}
