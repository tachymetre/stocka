import { Component, computed, inject, input } from '@angular/core';
import type { Quote } from '../../../shared/api';
import { LivePrices } from '../data/live-prices';
import { isOpen } from '../data/trading-hours';
import { WatchlistStore } from '../data/watchlist-store';
import { LiveButton } from '../live-button';
import { Flash } from '../shared/flash';
import { changeArrow, formatDateTime, formatPercent, formatPrice } from '../shared/format';

/** Name, price and today's change. Keeps its size while the first quote is on its way. */
@Component({
  selector: 'app-headline',
  imports: [Flash, LiveButton],
  template: `
    <div class="title">
      <h1>{{ quote()?.name ?? symbol() }}</h1>
      <p class="muted">{{ origin() }}</p>
      <button
        type="button"
        [style.visibility]="quote() ? null : 'hidden'"
        [attr.aria-pressed]="isWatched()"
        [disabled]="hasNoRoom()"
        [title]="hasNoRoom() ? 'The watchlist is full' : 'Show this on the start page'"
        (click)="toggle()"
      >
        <span aria-hidden="true">{{ isWatched() ? '★' : '☆' }}</span> Watch
      </button>
    </div>
    <div class="price">
      @if (quote(); as quote) {
        <p>
          <strong data-testid="price" [appFlash]="quote">{{ price() }}</strong>
          <span class="muted">{{ quote.currency }}</span>
          @if (change(); as change) {
            <span
              data-testid="change"
              [class.up]="change.amount > 0"
              [class.down]="change.amount < 0"
            >
              {{ change.text }}
            </span>
          }
        </p>
        <p class="muted">
          @if (isOpen()) {
            <app-live-button />
          } @else {
            Market closed
          }
          · {{ asOf() }}
        </p>
      } @else {
        <p><strong class="muted">…</strong></p>
        <p class="muted">Loading prices</p>
      }
    </div>
  `,
})
export class Headline {
  readonly symbol = input.required<string>();
  readonly quote = input.required<Quote | null>();

  readonly #live = inject(LivePrices);
  protected readonly watchlist = inject(WatchlistStore);
  protected readonly isWatched = computed(() => this.watchlist.has(this.quote()?.symbol ?? ''));
  protected readonly hasNoRoom = computed(() => this.watchlist.isFull() && !this.isWatched());

  protected readonly origin = computed(() => {
    const quote = this.quote();
    return quote ? [quote.symbol, quote.exchange].filter(Boolean).join(' · ') : '\u00a0';
  });

  protected readonly price = computed(() => {
    const quote = this.quote();
    return quote && formatPrice(quote.price, quote.decimals);
  });

  protected readonly change = computed(() => {
    const quote = this.quote();
    if (!quote?.previousClose || quote.previousClose < 0) return null;
    const amount = quote.price - quote.previousClose;
    const text = `${changeArrow(amount)} ${formatPrice(Math.abs(amount), quote.decimals)} (${formatPercent(amount / quote.previousClose)})`;
    return { amount, text };
  });

  protected readonly isOpen = computed(() =>
    isOpen(this.quote()?.session ?? null, this.#live.now()),
  );
  protected readonly asOf = computed(() => {
    const quote = this.quote();
    return quote && `${formatDateTime(quote.time)} ${quote.zone}`;
  });

  protected toggle(): void {
    const quote = this.quote();
    if (!quote) return;
    if (this.isWatched()) this.watchlist.remove(quote.symbol);
    else this.watchlist.add(quote);
  }
}
