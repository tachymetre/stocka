import { Component, computed, inject } from '@angular/core';
import { QuoteStore } from './data/quote-store';
import { LookupLink } from './search/lookup-link';

/** Takes the place of the quote when a symbol cannot be shown. */
@Component({
  selector: 'app-lookup-error',
  imports: [LookupLink],
  template: `
    <div role="alert">
      <h1>{{ title() }}</h1>
      <p>{{ store.error()?.message }}</p>
    </div>
    @if (!isUnknown()) {
      <button type="button" (click)="store.retry()">Try again</button>
    }
    @if (store.alternatives().length > 0) {
      <h2>Did you mean one of these?</h2>
      <ul class="examples">
        @for (match of store.alternatives(); track match.symbol) {
          <li>
            <a [appLookup]="match.symbol"><strong>{{ match.symbol }}</strong> {{ match.name }}</a>
          </li>
        }
      </ul>
    }
  `,
})
export class LookupError {
  protected readonly store = inject(QuoteStore);
  protected readonly isUnknown = computed(() => this.store.error()?.code === 'not_found');
  protected readonly title = computed(() => {
    const symbol = this.store.lookup()?.symbol ?? '';
    return this.isUnknown() ? `Nothing found for ${symbol}` : `Could not load ${symbol}`;
  });
}
