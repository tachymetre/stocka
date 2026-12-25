import { Injector, Service, afterNextRender, computed, inject, signal } from '@angular/core';
import { SYMBOL_PATTERN, normalizeSymbol } from '../../../shared/api';
import type { Dataset, Quote, QuoteDetails, SearchMatch } from '../../../shared/api';
import { appendBars } from '../../../shared/bars';
import type { Bars, ClockOffsets } from '../../../shared/bars';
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
import { Comparison } from './comparison';
import { lookupUrl, readCompared, readLookup } from './lookup';
import type { Lookup } from './lookup';
import { MarketApi, MarketError } from './market-api';
import type { Chart } from './market-api';
import { tradedNow } from './trading-hours';

/** The chart on screen. */
export interface ShownChart {
  /** Stays the same object while more bars arrive for the same lookup. */
  readonly lookup: Lookup;
  readonly data: ChartData;
  /** What to show first, and again after a reset. */
  readonly view: Viewport;
  /** The answers this was made from, to notice when nothing changed. */
  readonly sources: readonly Chart[];
  /** For bars within a day: how to compare them with those of other exchanges. */
  readonly offsets?: ClockOffsets;
}

export type Details =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly value: QuoteDetails }
  | { readonly state: 'failed' };

const LOADING: Details = { state: 'loading' };
const MINUTE = 60;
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
  readonly #askedQuote = signal<Quote | null>(null);
  readonly #chart = signal<ShownChart | null>(null);
  readonly #details = signal<Details>(LOADING);
  readonly #error = signal<MarketError | null>(null);
  readonly #chartError = signal<MarketError | null>(null);
  readonly #alternatives = signal<readonly SearchMatch[]>([]);
  readonly #answeredIn = signal<number | null>(null);
  /** The details that belong below the current quote. Answers to earlier requests come too late. */
  #awaited: Promise<QuoteDetails> | null = null;

  readonly comparison = new Comparison(this.#api);

  /** What was asked for. The rest may still belong to the lookup before. */
  readonly lookup = this.#lookup.asReadonly();
  readonly quote = this.#quote.asReadonly();
  /** The same as it was when someone asked for it. It does not follow the market. */
  readonly askedQuote = this.#askedQuote.asReadonly();
  readonly chart = computed(() => {
    const chart = this.#chart();
    if (!chart || this.comparison.symbols().length === 0) return chart;
    const { data, lookup, offsets } = chart;
    const compared = this.comparison.linesFor(data, lookup.frame, offsets);
    return { ...chart, data: { ...data, compared } };
  });
  readonly details = this.#details.asReadonly();
  /** Why there is nothing to show for the symbol. */
  readonly error = this.#error.asReadonly();
  /** Why there is no chart for the time frame, although the symbol is fine. */
  readonly chartError = this.#chartError.asReadonly();
  /** Other symbols to offer when the one asked for does not exist. */
  readonly alternatives = this.#alternatives.asReadonly();
  /** Milliseconds from the last lookup until its chart was drawn. */
  readonly answeredIn = this.#answeredIn.asReadonly();

  /** The trading hours of every stock on the page. */
  readonly sessions = computed(() => {
    const quote = this.#quote();
    const lookup = this.#lookup();
    if (!quote || !lookup) return [];
    const dataset = newestBars(lookup.frame);
    return [
      quote.session,
      ...this.comparison.symbols().map((symbol) => this.comparison.sessionOf(symbol, dataset)),
    ];
  });

  readonly isLoading = computed(() => {
    const lookup = this.#lookup();
    const isAnswered = lookup === this.#chart()?.lookup || this.#error() || this.#chartError();
    return lookup !== null && !isAnswered;
  });

  /** Shows what the address bar says: at the start, and after Back and Forward. */
  openLocation(startedAt = performance.now()): void {
    const lookup = readLookup(location.search);
    if (!lookup) {
      this.#close();
      return;
    }
    const compared = readCompared(location.search);
    this.comparison.set(compared.filter((symbol) => symbol !== lookup.symbol));
    void this.#show(lookup, startedAt);
  }

  /** Back to the start page, without loading it again. */
  goHome(): void {
    this.#visit('/');
    this.#close();
  }

  /** Looks up what someone typed, in the time frame that is already selected. */
  lookUp(
    text: string,
    frame = this.#lookup()?.frame ?? DEFAULT_TIME_FRAME,
    compared: readonly string[] = [],
  ): void {
    const symbol = normalizeSymbol(text);
    if (!symbol) return;
    const lookup = { symbol, frame };
    // Back leads to the previous stock, not through every time frame that was tried.
    if (symbol === this.#lookup()?.symbol) {
      this.#correctAddress(lookup);
    } else {
      this.comparison.set(compared);
      this.#visit(this.#addressOf(lookup));
    }
    void this.#show(lookup);
  }

  /** Adds another stock to the chart. */
  compareWith(text: string): void {
    const lookup = this.#lookup();
    const symbol = normalizeSymbol(text);
    if (!lookup || !symbol || symbol === lookup.symbol || !this.comparison.add(symbol)) return;
    this.#correctAddress(lookup);
    this.comparison.load(lookup);
  }

  stopComparing(symbol: string): void {
    const lookup = this.#lookup();
    this.comparison.remove(symbol);
    if (lookup) this.#correctAddress(lookup);
  }

  changeFrame(frame: TimeFrame): void {
    const lookup = this.#lookup();
    if (lookup) this.lookUp(lookup.symbol, frame);
  }

  /**
   * Asks for news about everything on the page that is traded right now, and changes nothing
   * else. Returns false when that fails.
   */
  async refresh(): Promise<boolean> {
    const lookup = this.#lookup();
    const quote = this.#quote();
    if (!lookup || !quote || this.isLoading()) return true;
    const { symbol, frame } = lookup;
    const dataset = newestBars(frame);
    const symbols = [symbol, ...this.comparison.symbols()];
    const sessionOf = (each: string) =>
      each === symbol ? quote.session : this.comparison.sessionOf(each, dataset);
    const traded = tradedNow(symbols, sessionOf, Date.now() / 1000);
    // When all exchanges are closed, a new day may have begun without anyone knowing its hours.
    const asked = traded.length > 0 ? traded : symbols;

    void this.#refreshDetails(lookup);
    const answers = await Promise.allSettled(
      asked.map((each) => this.#api.refreshChart(each, dataset)),
    );
    // One step for all of them, so that the chart is only drawn once.
    if (this.#lookup() === lookup) {
      if (this.#api.peekChart(symbol, datasetFor(frame))) this.#chartError.set(null);
      this.comparison.update();
      this.#present(lookup, 0);
    }
    return answers.every(({ status }) => status === 'fulfilled');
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
    if (!lookup) return;
    for (const symbol of [lookup.symbol, ...this.comparison.symbols()]) {
      this.#api.prefetchChart(symbol, datasetFor(frame));
    }
  }

  /** Someone is about to look this up. */
  prefetchSymbol(symbol: string): void {
    this.#api.prefetchChart(symbol, '1y');
  }

  /** Someone is about to add this to the chart. */
  prefetchCompared(symbol: string): void {
    const lookup = this.#lookup();
    if (lookup) this.#api.prefetchChart(symbol, datasetFor(lookup.frame));
  }

  #correctAddress(lookup: Lookup): void {
    history.replaceState(null, '', this.#addressOf(lookup));
  }

  #addressOf(lookup: Lookup): string {
    return lookupUrl(lookup, this.comparison.symbols());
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

    const present = () => {
      const isShown = this.#present(lookup, startedAt);
      if (isShown) this.#askedQuote.set(this.#quote());
      return isShown;
    };

    // Not needed for the first picture, but it should not have to wait for it either.
    const details = this.#api.details(symbol);
    details.catch(() => {});
    let isShown = present();
    if (isShown) void this.#showDetails(symbol, details);

    const dataset = datasetFor(frame);
    const charts = Promise.allSettled([
      this.#api.chart(symbol, '1y'),
      this.#api.chart(symbol, dataset),
    ]);
    this.comparison.load(lookup);
    const [recent, wanted] = await charts;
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
    isShown = present();
    if (isShown && !wasShown) void this.#showDetails(symbol, details);

    if (isDaily(frame) && !this.#api.peekChart(symbol, 'max') && !this.#chartError()) {
      // The rest of the history, for zooming out. The chart is fine without it.
      await this.#api.chart(symbol, 'max').catch(() => {});
      if (this.#lookup() === lookup) present();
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

    const sources = [recent, own, full].filter((source) => source !== undefined);
    const shown = this.#chart();
    const isUpdate = shown?.lookup === lookup;
    if (isUpdate && sameItems(shown.sources, sources)) return true;

    const quote = own ? latestQuote(recent.quote, own.quote) : recent.quote;
    this.#quote.set(quote);
    if (!isComplete) {
      this.#chart.set(null);
      return true;
    }
    const bars = own?.bars ?? (full ? appendBars(full.bars, recent.bars) : recent.bars);
    const data = toChartData(frame, bars, quote);
    const view = viewportFor(frame, data.time);
    this.#chart.set({ lookup, data, view, sources, offsets: own?.offsets });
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

  async #refreshDetails(lookup: Lookup): Promise<void> {
    const known = this.#api.peekDetails(lookup.symbol);
    if (this.#details().state !== 'ready' || !known) return;
    const value = await this.#api.refreshDetails(lookup.symbol).catch(() => known);
    if (this.#lookup() === lookup && value !== known) this.#details.set({ state: 'ready', value });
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

  /** Goes on to another page. Like after a click on any other link, it starts at its top. */
  #visit(address: string): void {
    history.pushState(null, '', address);
    scrollTo(0, 0);
  }

  #close(): void {
    this.#lookup.set(null);
    this.comparison.set([]);
    this.#clear();
  }

  #clear(): void {
    this.#quote.set(null);
    this.#askedQuote.set(null);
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

/** The bars that change while a market is open. The rest of the history stays as it is. */
function newestBars(frame: TimeFrame): Dataset {
  return isDaily(frame) ? '1y' : datasetFor(frame);
}

/**
 * The quote for a chart within a day. It comes from the same answer as the bars, because two
 * answers can be seconds apart, and headline and chart must not contradict each other. Only the
 * days know the official opening price, though.
 */
function latestQuote(ofYear: Quote, ofDay: Quote): Quote {
  if (ofDay.time <= ofYear.time - MINUTE) return ofYear;
  const isSameDay = Math.floor(ofDay.time / DAY) === Math.floor(ofYear.time / DAY);
  return { ...ofDay, symbol: ofYear.symbol, open: isSameDay ? ofYear.open : ofDay.open };
}

function toChartData(frame: TimeFrame, bars: Bars, quote: Quote): ChartData {
  // Funds have one price per day, also in the short time frames.
  const intraday = !isDaily(frame) && bars.time.some((time) => time % DAY !== 0);
  const isLastOfToday = !intraday && bars.time.at(-1) === Math.floor(quote.time / DAY) * DAY;
  return {
    symbol: quote.symbol,
    bars,
    time: frame === '1d' ? withRestOfDay(bars.time, quote.session, Date.now() / 1000) : bars.time,
    intraday,
    decimals: quote.decimals,
    reference: frame === '1d' ? quote.previousClose : null,
    previousClose: isLastOfToday ? quote.previousClose : null,
    compared: [],
    averages: [],
    strength: null,
  };
}

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
