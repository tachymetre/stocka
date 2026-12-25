import {
  Component,
  DestroyRef,
  booleanAttribute,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { normalizeSymbol } from '../../../shared/api';
import type { SearchMatch } from '../../../shared/api';
import { MAX_COMPARED } from '../data/comparison';
import { MarketApi } from '../data/market-api';
import { QuoteStore } from '../data/quote-store';

/** Long enough to skip the letters in the middle of a word, too short to notice. */
const DEBOUNCE_MS = 120;
const MAX_MATCHES = 8;

/**
 * The search box. Enter looks up exactly what was typed; the list below helps
 * those who know the company but not its symbol.
 *
 * It is a plain form around a combobox, so it already works before this code
 * has loaded: the browser then opens `/?symbol=…` by itself.
 *
 * With `compare`, it adds stocks to the chart instead of opening them.
 */
@Component({
  selector: 'app-symbol-search',
  template: `
    <form
      [attr.role]="compare() ? null : 'search'"
      action="/"
      method="get"
      (submit)="submit($event, field)"
    >
      <label class="sr-only" [attr.for]="id()">{{ label() }}</label>
      <input
        #field
        [id]="id()"
        [name]="id()"
        type="text"
        [placeholder]="hint()"
        maxlength="40"
        [autofocus]="!compare()"
        [readOnly]="isFull()"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="characters"
        spellcheck="false"
        enterkeyhint="search"
        role="combobox"
        aria-autocomplete="list"
        [attr.aria-controls]="id() + '-matches'"
        [value]="compare() ? '' : (store.lookup()?.symbol ?? '')"
        [attr.aria-expanded]="isOpen()"
        [attr.aria-activedescendant]="active() < 0 ? null : id() + '-match-' + active()"
        (input)="type(field.value)"
        (keydown)="press($event)"
        (blur)="isDismissed.set(true)"
      />
      @if (!compare()) {
        <button type="submit">Look up</button>
      }
      @if (isOpen()) {
        <ul [id]="id() + '-matches'" role="listbox" aria-label="Matching symbols">
          @for (match of matches(); track match.symbol; let i = $index) {
            <li
              role="option"
              [id]="id() + '-match-' + i"
              [attr.aria-selected]="i === active()"
              (pointerdown)="$event.preventDefault()"
              (pointerenter)="prefetch(match.symbol)"
              (click)="choose(match.symbol, field)"
            >
              <strong>{{ match.symbol }}</strong>
              <span>{{ match.name }}</span>
              <small class="muted">{{ match.exchange }}</small>
            </li>
          }
        </ul>
      }
    </form>
  `,
})
export class SymbolSearch {
  readonly #api = inject(MarketApi);
  protected readonly store = inject(QuoteStore);
  readonly compare = input(false, { transform: booleanAttribute });

  protected readonly id = computed(() => (this.compare() ? 'compare' : 'symbol'));
  protected readonly label = computed(() =>
    this.compare() ? 'Compare with' : 'Ticker symbol or company name',
  );
  protected readonly isFull = computed(() => this.compare() && this.store.comparison.isFull());
  protected readonly hint = computed(() => {
    if (!this.compare()) return 'Ticker symbol, e.g. AAPL';
    return this.isFull() ? `No more than ${MAX_COMPARED + 1} stocks` : 'Compare with…';
  });

  readonly #text = signal('');
  readonly #found = signal<readonly SearchMatch[]>([]);
  /** Chosen with the arrow keys. The pointer has no say in what Enter looks up. */
  protected readonly active = signal(-1);
  /** Closed with Escape or by leaving, until the next letter. */
  protected readonly isDismissed = signal(true);
  #timer = 0;

  /** Filters what is there while the next answer is still on its way. */
  protected readonly matches = computed(() => {
    const text = this.#text().trim().toUpperCase();
    if (!text) return [];
    const symbol = normalizeSymbol(text);
    return this.#found()
      .filter((match) => match.symbol.startsWith(symbol) || match.name.toUpperCase().includes(text))
      .sort((a, b) => Number(b.symbol === symbol) - Number(a.symbol === symbol))
      .slice(0, MAX_MATCHES);
  });
  protected readonly isOpen = computed(() => !this.isDismissed() && this.matches().length > 0);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.#timer));
  }

  protected type(text: string): void {
    this.#text.set(text);
    this.active.set(-1);
    this.isDismissed.set(false);
    clearTimeout(this.#timer);
    if (!text.trim()) return;
    const known = this.#api.peekSearch(text);
    if (known) this.#found.set(known);
    else this.#timer = window.setTimeout(() => void this.#search(text), DEBOUNCE_MS);
  }

  protected press(event: KeyboardEvent): void {
    const count = this.matches().length;
    if (event.key === 'Escape' && this.isOpen()) {
      this.isDismissed.set(true);
      this.active.set(-1);
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
      this.isDismissed.set(false);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      // One position more than there are matches: the text itself.
      const index = ((this.active() + 1 + step + count + 1) % (count + 1)) - 1;
      this.active.set(index);
      if (index >= 0) this.prefetch(this.matches()[index].symbol);
    } else {
      return;
    }
    event.preventDefault();
  }

  protected submit(event: Event, field: HTMLInputElement): void {
    event.preventDefault();
    const match = this.isOpen() ? this.matches()[this.active()] : undefined;
    this.choose(match?.symbol ?? field.value, field);
  }

  protected prefetch(symbol: string): void {
    if (this.compare()) this.store.prefetchCompared(symbol);
    else this.store.prefetchSymbol(symbol);
  }

  protected choose(text: string, field: HTMLInputElement): void {
    const symbol = normalizeSymbol(text);
    if (!symbol) return;
    clearTimeout(this.#timer);
    this.isDismissed.set(true);
    this.active.set(-1);
    if (this.compare()) {
      this.store.compareWith(symbol);
      this.#text.set('');
      field.value = '';
    } else {
      this.store.lookUp(symbol);
      field.value = symbol;
    }
    // Ready for the next symbol; on a phone the keyboard would cover the chart.
    if (matchMedia('(pointer: coarse)').matches) field.blur();
    else field.select();
  }

  async #search(text: string): Promise<void> {
    const matches = await this.#api.search(text).catch(() => null);
    // Answers can overtake each other, and without suggestions the box still works.
    if (!matches || text !== this.#text()) return;
    this.#found.set(matches);
    const exact = matches.find(({ symbol }) => symbol === normalizeSymbol(text));
    if (exact) this.prefetch(exact.symbol);
  }
}
