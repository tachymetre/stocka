import { Injector, Service, afterNextRender, computed, inject, signal } from '@angular/core';
import { SYMBOL_PATTERN, normalizeSymbol } from '../../../shared/api';
import type { Quote, QuoteDetails, SearchMatch } from '../../../shared/api';
import { appendBars } from '../../../shared/bars';
import type { Bars } from '../../../shared/bars';
import type { ChartData } from '../chart/chart-data';
import {
  DEFAULT_TIME_FRAME,
  datasetFor,
  isDaily,
  viewportFor,
  withRestOfDay,
} from '../chart/time-frame';
import type { TimeFrame } from '../chart/time-frame';
import type { Viewport } from '../chart/viewport';
import { lookupUrl, readLookup } from './lookup';
import type { Lookup } from './lookup';
import { MarketApi, MarketError } from './market-api';
import type { Chart } from './market-api';

/** The chart on screen. */
export interface ShownChart {
  /** Stays the same object while more bars arrive for the same lookup. */
  readonly lookup: Lookup;
  readonly data: ChartData;
  /** What to show first, and again after a reset. */
  readonly view: Viewport;
  /** The answers this was made from, to notice when nothing changed. */
  readonly sources: readonly Chart[];
}

export type Details =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: QuoteDetails }
  | { readonly state: 'failed' };

const LOADING: Details = { state: 'loading' };
const DAY = 86_400;

/**
 * Everything on the page, driven by the address bar.
 *
 * A lookup first shows what is in memory, in the same task as the click. Then it
 * asks for fresh data and shows that when it arrives. Until the new stock is
 * complete, the previous one stays on screen.
 */
@Service()
export class QuoteStore {
  readonly #api = inject(MarketApi);
  readonly #injector = inject(Injector);

  readonly #lookup = signal<Lookup | null>(null);
  readonly #quote = signal<Quote | null>(null);
  readonly #chart = signal<ShownChart | null>(null);
  readonly #details = signal<Details>(LOADING);
  readonly #error = signal<MarketError | null>(null);
  readonly #chartError = signal<MarketError | null>(null);
  readonly #alternatives = signal<readonly SearchMatch[]>([]);
  readonly #answeredIn = signal<number | null>(null);
  /** The details that belong below the current quote. Answers to earlier requests come too late. */
  #awaited: Promise<QuoteDetails> | null = null;

  /** What was asked for. The rest may still belong to the lookup before. */
  readonly lookup = this.#lookup.asReadonly();
  readonly quote = this.#quote.asReadonly();
  readonly chart = this.#chart.asReadonly();
  readonly details = this.#details.asReadonly();
  /** Why there is nothing to show for the symbol. */
  readonly error = this.#error.asReadonly();
  /** Why there is no chart for the time frame, although the symbol is fine. */
  readonly chartError = this.#chartError.asReadonly();
  /** Other symbols to offer when the one asked for does not exist. */
  readonly alternatives = this.#alternatives.asReadonly();
  /** Milliseconds from the last lookup until its chart was drawn. */
  readonly answeredIn = this.#answeredIn.asReadonly();

  readonly isLoading = computed(() => {
    const lookup = this.#lookup();
    const isAnswered = lookup === this.#chart()?.lookup || this.#error() || this.#chartError();
    return lookup !== null && !isAnswered;
  });

  /** Shows what the address bar says: at the start, and after Back and Forward. */
  openLocation(startedAt = performance.now()): void {
    const lookup = readLookup(location.search);
    if (lookup) void this.#show(lookup, startedAt);
    else this.#close();
  }

  /** Looks up what someone typed, in the time frame that is already selected. */
  lookUp(text: string, frame = this.#lookup()?.frame ?? DEFAULT_TIME_FRAME): void {
    const symbol = normalizeSymbol(text);
    if (!symbol) return;
    const lookup = { symbol, frame };
    // Back leads to the previous stock, not through every time frame that was tried.
    if (symbol === this.#lookup()?.symbol) history.replaceState(null, '', lookupUrl(lookup));
    else history.pushState(null, '', lookupUrl(lookup));
    void this.#show(lookup);
  }

  changeFrame(frame: TimeFrame): void {
    const lookup = this.#lookup();
    if (lookup) this.lookUp(lookup.symbol, frame);
  }

  retry(): void {
    const lookup = this.#lookup();
    if (lookup) void this.#show({ ...lookup });
  }

  retryDetails(): void {
    const quote = this.#quote();
    if (quote) void this.#showDetails(quote.symbol, this.#api.details(quote.symbol));
  }

  /** Someone is about to choose this time frame. */
  prefetchFrame(frame: TimeFrame): void {
    const lookup = this.#lookup();
    if (lookup) this.#api.prefetchChart(lookup.symbol, datasetFor(frame));
  }

  /** Someone is about to look this up. */
  prefetchSymbol(symbol: string): void {
    this.#api.prefetchChart(symbol, '1y');
  }

  async #show(lookup: Lookup, startedAt = performance.now()): Promise<void> {
    const { symbol, frame } = lookup;
    this.#lookup.set(lookup);
    this.#error.set(null);
    this.#chartError.set(null);
    if (!SYMBOL_PATTERN.test(symbol)) {
      this.#fail(lookup, new MarketError('not_found', `“${symbol}” is not a ticker symbol.`));
      return;
    }

    // Not needed for the first picture, but it should not have to wait for it either.
    const details = this.#api.details(symbol);
    details.catch(() => {});
    let isShown = this.#present(lookup, startedAt);
    if (isShown) void this.#showDetails(symbol, details);

    const dataset = datasetFor(frame);
    const [recent, wanted] = await Promise.allSettled([
      this.#api.chart(symbol, '1y'),
      this.#api.chart(symbol, dataset),
    ]);
    if (this.#lookup() !== lookup) return;
    // A failed refresh is no reason to take away older data that is still in memory.
    if (recent.status === 'rejected' && !this.#api.peekChart(symbol, '1y')) {
      this.#fail(lookup, recent.reason);
      return;
    }
    if (wanted.status === 'rejected' && !this.#api.peekChart(symbol, dataset)) {
      this.#chartError.set(wanted.reason);
    }
    const wasShown = isShown;
    isShown = this.#present(lookup, startedAt);
    if (isShown && !wasShown) void this.#showDetails(symbol, details);

    if (isDaily(frame) && !this.#api.peekChart(symbol, 'max') && !this.#chartError()) {
      // The rest of the history, for zooming out. The chart is fine without it.
      await this.#api.chart(symbol, 'max').catch(() => {});
      if (this.#lookup() === lookup) this.#present(lookup, startedAt);
    }
  }

  /** Puts on screen what is in memory for a lookup. Returns false when that is not enough. */
  #present(lookup: Lookup, startedAt: number): boolean {
    const { symbol, frame } = lookup;
    const recent = this.#api.peekChart(symbol, '1y');
    const daily = isDaily(frame);
    const own = daily ? undefined : this.#api.peekChart(symbol, datasetFor(frame));
    const full = daily ? this.#api.peekChart(symbol, 'max') : undefined;
    const isComplete = own !== undefined || full !== undefined || datasetFor(frame) === '1y';
    // Never mix two stocks: the headline waits for the chart, unless there will not be one.
    if (!recent || !(isComplete || this.#chartError())) return false;

    this.#quote.set(recent.quote);
    if (!isComplete) {
      this.#chart.set(null);
      return true;
    }

    const sources = [recent, own, full].filter((source) => source !== undefined);
    const shown = this.#chart();
    const isUpdate = shown?.lookup === lookup;
    if (isUpdate && sameItems(shown.sources, sources)) return true;
    const bars = own?.bars ?? (full ? appendBars(full.bars, recent.bars) : recent.bars);
    const data = toChartData(frame, bars, recent.quote);
    this.#chart.set({ lookup, data, view: viewportFor(frame, data.time), sources });
    if (!isUpdate) this.#measure(startedAt);
    return true;
  }

  async #showDetails(symbol: string, request: Promise<QuoteDetails>): Promise<void> {
    this.#awaited = request;
    const known = this.#api.peekDetails(symbol);
    this.#details.set(known ? { state: 'ready', value: known } : LOADING);
    const details: Details = await request.then(
      (value) => ({ state: 'ready', value }) as const,
      () => (known ? ({ state: 'ready', value: known } as const) : ({ state: 'failed' } as const)),
    );
    if (this.#awaited === request) this.#details.set(details);
  }

  #fail(lookup: Lookup, error: MarketError): void {
    this.#clear();
    this.#error.set(error);
    if (error.code !== 'not_found') return;
    this.#api.search(lookup.symbol).then(
      (matches) => this.#lookup() === lookup && this.#alternatives.set(matches),
      () => {},
    );
  }

  #close(): void {
    this.#lookup.set(null);
    this.#clear();
  }

  #clear(): void {
    this.#quote.set(null);
    this.#chart.set(null);
    this.#awaited = null;
    this.#details.set(LOADING);
    this.#error.set(null);
    this.#chartError.set(null);
    this.#alternatives.set([]);
    this.#answeredIn.set(null);
  }

  /** Takes the time once the chart is on its canvas. Also shows up in the browser's profiler. */
  #measure(startedAt: number): void {
    afterNextRender(
      {
        read: () => {
          const { duration } = performance.measure('lookup', { start: startedAt });
          this.#answeredIn.set(duration);
        },
      },
      { injector: this.#injector },
    );
  }
}

function toChartData(frame: TimeFrame, bars: Bars, quote: Quote): ChartData {
  // Funds have one price per day, also in the short time frames.
  const intraday = !isDaily(frame) && bars.time.some((time) => time % DAY !== 0);
  const isLastOfToday = !intraday && bars.time.at(-1) === Math.floor(quote.time / DAY) * DAY;
  return {
    bars,
    time: frame === '1d' ? withRestOfDay(bars.time, quote.session, Date.now() / 1000) : bars.time,
    intraday,
    decimals: quote.decimals,
    reference: frame === '1d' ? quote.previousClose : null,
    previousClose: isLastOfToday ? quote.previousClose : null,
  };
}

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
