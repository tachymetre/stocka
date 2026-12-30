import { Injector, Service, afterNextRender, computed, inject, signal } from '@angular/core';
import { SYMBOL_PATTERN, normalizeSymbol } from '../../../shared/api';
import type { Dataset, Quote, QuoteDetails, SearchMatch } from '../../../shared/api';
import { appendBars, firstBarAt } from '../../../shared/bars';
import type { Bars, ClockOffsets } from '../../../shared/bars';
import type { ChartData } from '../chart/chart-data';
import { mergeEvents, placeEvents } from '../chart/events';
import {
  DEFAULT_TIME_FRAME,
  datasetFor,
  firstBarOfYear,
  isDaily,
  viewportFor,
  withNextDays,
  withRestOfDay,
} from '../chart/time-frame';
import type { TimeFrame } from '../chart/time-frame';
import type { Viewport } from '../chart/viewport';
import { Comparison } from './comparison';
import { lookupUrl, readCompared, readLookup, readSymbols } from './lookup';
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
    // What happened to only one of them would raise more questions than it answers.
    return { ...chart, data: { ...data, compared, events: [], canHaveEvents: false } };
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

  /**
   * When there can be something new. Other stocks in the chart do not count: they are compared at
   * the times of the first one, so without a new bar of that one, there is nothing to see.
   */
  readonly sessions = computed(() => {
    const quote = this.#quote();
    return quote ? [quote.session] : [];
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
    this.comparison.set(readCompared(location.search), lookup.symbol);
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

  /** Adds one or more stocks to the chart. */
  compareWith(text: string): void {
    const lookup = this.#lookup();
    if (!lookup) return;
    const { comparison } = this;
    comparison.set([...comparison.symbols(), ...readSymbols(text)], lookup.symbol);
    comparison.load(lookup);
    this.#correctAddress(lookup);
  }

  stopComparing(symbol: string): void {
    const lookup = this.#lookup();
    this.comparison.set(this.comparison.symbols().filter((each) => each !== symbol));
    if (lookup) this.#correctAddress(lookup);
  }

  changeFrame(frame: TimeFrame): void {
    const lookup = this.#lookup();
    if (lookup) this.lookUp(lookup.symbol, frame);
  }

  /**
   * Asks for news about everything on the page that is traded right now, or about everything, and
   * changes nothing else. Returns false when that fails.
   */
  async refresh({ withClosed = false } = {}): Promise<boolean> {
    const lookup = this.#lookup();
    const quote = this.#quote();
    if (!lookup || !quote || this.isLoading()) return true;
    const { symbol, frame } = lookup;
    const dataset = newestBars(frame);
    const symbols = [symbol, ...this.comparison.symbols()];
    const sessionOf = (each: string) =>
      each === symbol ? quote.session : this.comparison.sessionOf(each, dataset);
    const asked = withClosed ? symbols : tradedNow(symbols, sessionOf, Date.now() / 1000);
    if (asked.length === 0) return true;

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

    const quote = latestQuote(recent.quote, own?.quote, this.#quote());
    this.#quote.set(quote);
    if (!isComplete) {
      this.#chart.set(null);
      return true;
    }
    const all = own?.bars ?? (full ? appendBars(full.bars, recent.bars) : recent.bars);
    const isBehind = quote.time > (own ?? recent).quote.time;
    const since = recent.bars.time[0] ?? Infinity;
    const events = own ? own.events : mergeEvents(full?.events, recent.events, since);
    const data = {
      ...toChartData(frame, isBehind ? endWith(quote, all) : all, quote),
      anchor: firstBarAt(all.time, since),
      events: placeEvents(events, all.time),
    };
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
 * What the browser and the server remember can be older than what is on the screen already, and
 * even two answers from the same moment can be some seconds apart. But a price never goes back.
 */
function latestQuote(ofYear: Quote, ofDay: Quote | undefined, shown: Quote | null): Quote {
  let latest = ofYear;
  if (ofDay && ofDay.time >= latest.time) {
    // Only the days know the official opening price.
    const open = isSameDay(ofDay.time, ofYear.time) ? ofYear.open : ofDay.open;
    latest = { ...ofDay, symbol: ofYear.symbol, open };
  }
  return shown?.symbol === latest.symbol && shown.time > latest.time ? shown : latest;
}

/** Lets a chart of the same day end with the price in the headline, so that they always agree. */
function endWith({ price, time }: Quote, bars: Bars): Bars {
  const last = bars.time.length - 1;
  if (last < 0 || !isSameDay(bars.time[last], time)) return bars;
  // What is in memory stays as it came.
  const [high, low, close] = [bars.high.slice(), bars.low.slice(), bars.close.slice()];
  high[last] = Math.max(high[last], price);
  low[last] = Math.min(low[last], price);
  close[last] = price;
  return { ...bars, high, low, close };
}

function isSameDay(a: number, b: number): boolean {
  return Math.floor(a / DAY) === Math.floor(b / DAY);
}

function toChartData(frame: TimeFrame, bars: Bars, quote: Quote): ChartData {
  // Funds have one price per day, also in the short time frames.
  const intraday = !isDaily(frame) && bars.time.some((time) => time % DAY !== 0);
  const yearStart = frame === 'ytd' ? firstBarOfYear(bars.time) : null;
  const isLastOfToday = !intraday && bars.time.at(-1) === Math.floor(quote.time / DAY) * DAY;
  return {
    symbol: quote.symbol,
    bars,
    time: slotsFor(frame, bars.time, quote.session),
    intraday,
    currency: quote.currency,
    decimals: quote.decimals,
    reference: frame === '1d' ? quote.previousClose : null,
    yearStart,
    previousClose: isLastOfToday ? quote.previousClose : null,
    anchor: 0,
    events: [],
    canHaveEvents: ['EQUITY', 'ETF', 'MUTUALFUND'].includes(quote.type),
    compared: [],
    averages: [],
    strength: null,
  };
}

/** What a chart has room for along its axis: its bars, and maybe some that are still to come. */
function slotsFor(frame: TimeFrame, time: Float64Array, session: Quote['session']): Float64Array {
  if (frame === '1d') return withRestOfDay(time, session, Date.now() / 1000);
  return frame === 'ytd' ? withNextDays(time, firstBarOfYear(time)) : time;
}

function sameItems(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}
