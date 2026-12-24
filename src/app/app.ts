import { Component, ViewEncapsulation, computed, effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { QuoteStore } from './data/quote-store';
import { LookupError } from './lookup-error';
import { QuotePage } from './quote/quote-page';
import { SymbolSearch } from './search/symbol-search';
import { changeArrow, formatPercent, formatPrice } from './shared/format';
import { Welcome } from './welcome';

@Component({
  selector: 'app-root',
  // These are the styles of the whole page. Prerendering puts them into the HTML,
  // so the first paint does not wait for a stylesheet.
  encapsulation: ViewEncapsulation.None,
  styleUrl: './app.css',
  imports: [LookupError, QuotePage, SymbolSearch, Welcome],
  template: `
    <header>
      <a class="brand" href="/">Stocka</a>
      <app-symbol-search />
    </header>
    <main>
      @if (store.error()) {
        <app-lookup-error />
      } @else if (store.lookup()) {
        <app-quote-page />
      } @else {
        <app-welcome />
      }
    </main>
    <footer class="muted">
      Prices come from Yahoo Finance and can be delayed. They are not investment advice.
    </footer>
    <p class="sr-only" role="status">{{ announcement() }}</p>
  `,
})
export class App {
  protected readonly store = inject(QuoteStore);

  /** Tells screen readers that the page changed although it never loaded again. */
  protected readonly announcement = computed(() => {
    const quote = this.store.quote();
    return quote && !this.store.isLoading()
      ? `${quote.name}, ${formatPrice(quote.price, quote.decimals)} ${quote.currency}`
      : '';
  });

  constructor() {
    const title = inject(Title);
    effect(() => {
      const quote = this.store.quote();
      if (!quote) {
        title.setTitle('Stocka');
        return;
      }
      const change = quote.previousClose ? quote.price / quote.previousClose - 1 : 0;
      title.setTitle(
        `${quote.symbol} ${formatPrice(quote.price, quote.decimals)} ${changeArrow(change)} ${formatPercent(change)} · Stocka`,
      );
    });
  }
}
