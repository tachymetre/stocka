import { Directive, computed, inject, input } from '@angular/core';
import { DEFAULT_TIME_FRAME } from '../chart/time-frame';
import { lookupUrl } from '../data/lookup';
import { QuoteStore } from '../data/quote-store';
import { isPlainClick } from '../shared/links';

/**
 * A link to a stock: `<a appLookup="AAPL">`, or to several in one chart. It opens without loading
 * the page again and fetches the prices as soon as the pointer or the focus is on it.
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
  readonly compared = input<readonly string[]>([]);
  readonly #store = inject(QuoteStore);

  protected readonly href = computed(() =>
    lookupUrl({ symbol: this.symbol(), frame: DEFAULT_TIME_FRAME }, this.compared()),
  );

  protected open(event: MouseEvent): void {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    this.#store.lookUp(this.symbol(), undefined, this.compared());
  }

  protected prefetch(): void {
    for (const symbol of [this.symbol(), ...this.compared()]) this.#store.prefetchSymbol(symbol);
  }
}
