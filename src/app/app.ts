import {
  Component,
  ViewEncapsulation,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { describeOthers, relativeChange } from './chart/summary';
import { QuoteStore } from './data/quote-store';
import { LookupError } from './lookup-error';
import { QuotePage } from './quote/quote-page';
import { SymbolSearch } from './search/symbol-search';
import { changeArrow, formatPercent, formatPrice } from './shared/format';
import { isPlainClick } from './shared/links';
import { Welcome } from './welcome';

/** By then the page is there, and most people are still moving their hands to the keyboard. */
const PREPARE_AFTER_MS = 200;

@Component({
  selector: 'app-root',
  // These are the styles of the whole page. Prerendering puts them into the HTML,
  // so the first paint does not wait for a stylesheet.
  encapsulation: ViewEncapsulation.None,
  styleUrl: './app.css',
  imports: [LookupError, QuotePage, SymbolSearch, Welcome],
  template: `
    <header>
      <a class="brand" href="/" (click)="goHome($event)">Stocka</a>
      <app-symbol-search />
    </header>
    <main>
      @if (store.error()) {
        <app-lookup-error />
      } @else if (!store.lookup()) {
        <app-welcome />
      }
      @if (isQuoteShown() || isPrepared()) {
        <app-quote-page [class.ahead]="!isQuoteShown()" />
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
  protected readonly isQuoteShown = computed(() => !!this.store.lookup() && !this.store.error());
  /** Builds the quote page while nobody waits for it, so that the first lookup only fills it in. */
  protected readonly isPrepared = signal(false);

  /** Tells screen readers that the page changed although it never loaded again. */
  protected readonly announcement = computed(() => {
    // Nobody wants to hear every price that comes by itself.
    const quote = this.store.askedQuote();
    if (!quote || this.store.isLoading()) return '';
    return `${quote.name}, ${formatPrice(quote.price, quote.decimals)} ${quote.currency}${this.#others()}`;
  });
  readonly #others = computed(() => describeOthers(this.store.chart()?.data.compared ?? []));

  protected goHome(event: MouseEvent): void {
    // On the start page, this link loads everything again.
    if (!isPlainClick(event) || !this.store.lookup()) return;
    event.preventDefault();
    this.store.goHome();
    // Ready for typing, as after loading the page. On a phone, the keyboard would cover the list.
    if (matchMedia('(pointer: coarse)').matches) return;
    document.querySelector<HTMLInputElement>('#symbol')?.focus();
  }

  constructor() {
    afterNextRender(() => setTimeout(() => this.isPrepared.set(true), PREPARE_AFTER_MS));
    const title = inject(Title);
    effect(() => {
      const quote = this.store.quote();
      if (!quote) {
        title.setTitle('Stocka');
        return;
      }
      const change = relativeChange(quote.price, quote.previousClose);
      const parts = [quote.symbol, formatPrice(quote.price, quote.decimals)];
      if (change !== null) parts.push(changeArrow(change), formatPercent(change));
      title.setTitle(`${parts.join(' ')} · Stocka`);
    });
  }
}
