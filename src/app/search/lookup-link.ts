import { Directive, computed, inject, input } from '@angular/core';
import { DEFAULT_TIME_FRAME } from '../chart/time-frame';
import { lookupUrl } from '../data/lookup';
import { QuoteStore } from '../data/quote-store';

/**
 * A link to a stock: `<a appLookup="AAPL">`. It opens without loading the page
 * again and fetches the prices as soon as the pointer or the focus is on it.
 */
@Directive({
  selector: 'a[appLookup]',
  host: {
    '[attr.href]': 'href()',
    '(click)': 'open($event)',
    '(pointerenter)': 'prefetch()',
    '(focus)': 'prefetch()',
  },
})
export class LookupLink {
  readonly symbol = input.required<string>({ alias: 'appLookup' });
  readonly #store = inject(QuoteStore);

  protected readonly href = computed(() =>
    lookupUrl({ symbol: this.symbol(), frame: DEFAULT_TIME_FRAME }),
  );

  protected open(event: MouseEvent): void {
    // Leave "open in a new tab" and its relatives to the browser.
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    this.#store.lookUp(this.symbol());
  }

  protected prefetch(): void {
    this.#store.prefetchSymbol(this.symbol());
  }
}
