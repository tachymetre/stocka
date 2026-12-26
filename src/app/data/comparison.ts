import { computed, signal } from '@angular/core';
import type { Dataset, Quote } from '../../../shared/api';
import { firstBarAt, toRealTime } from '../../../shared/bars';
import type { ClockOffsets } from '../../../shared/bars';
import { pricesAt } from '../chart/alignment';
import type { ChartData, ComparedLine } from '../chart/chart-data';
import { datasetFor, isDaily } from '../chart/time-frame';
import type { TimeFrame } from '../chart/time-frame';
import type { Lookup } from './lookup';
import { MarketError, describeProblem } from './market-api';
import type { Chart, MarketApi } from './market-api';

/** With the main stock, that makes four lines. More of them are hard to follow in one chart. */
export const MAX_COMPARED = 3;
const DAY = 86_400;

/**
 * The bars for a time frame, and those from before that. For intraday charts, the older ones are
 * only needed when a stock has no price yet at the left edge: five days of Bitcoin include the
 * weekend, and the latest day in Tokyo can begin after New York has closed.
 */
function datasetsFor(frame: TimeFrame): [recent: Dataset, older: Dataset | null] {
  if (isDaily(frame)) return ['1y', 'max'];
  return frame === '1d' ? ['1d', '5d'] : frame === '5d' ? ['5d', '1mo'] : ['1mo', null];
}

interface Stock {
  readonly symbol: string;
  readonly color: number;
}

interface Prices {
  readonly time: Float64Array;
  readonly close: Float64Array;
}

/**
 * The other stocks in the chart. The main one never waits for them: each line
 * appears as soon as its prices are there.
 */
export class Comparison {
  readonly #api: MarketApi;
  readonly #stocks = signal<readonly Stock[]>([]);
  readonly #problems = signal<ReadonlyMap<string, string>>(new Map());
  /** Goes up with every answer. The memory of `MarketApi` does not tell when it changes. */
  readonly #answers = signal(0);
  #lookup: Lookup | null = null;

  /** In the order in which they were added. */
  readonly symbols = computed(() => this.#stocks().map(({ symbol }) => symbol));
  readonly isFull = computed(() => this.#stocks().length >= MAX_COMPARED);

  constructor(api: MarketApi) {
    this.#api = api;
  }

  /** Replaces the whole selection. Stocks that were there before keep their colour. */
  set(symbols: readonly string[]): void {
    this.#stocks.update((stocks) => stocks.filter(({ symbol }) => symbols.includes(symbol)));
    for (const symbol of symbols) this.add(symbol);
  }

  /** Returns false when the stock is already there, or when there are enough. */
  add(symbol: string): boolean {
    if (this.isFull() || this.symbols().includes(symbol)) return false;
    this.#stocks.update((stocks) => {
      let color = 1;
      while (stocks.some((stock) => stock.color === color)) color++;
      return [...stocks, { symbol, color }];
    });
    return true;
  }

  remove(symbol: string): void {
    this.#stocks.update((stocks) => stocks.filter((stock) => stock.symbol !== symbol));
  }

  /** Asks for the prices that belong to a lookup. What is in memory needs no request. */
  load(lookup: Lookup): void {
    this.#lookup = lookup;
    this.#problems.set(new Map());
    for (const symbol of this.symbols()) void this.#load(symbol, lookup);
  }

  /** There are new prices in the memory of `MarketApi`. */
  update(): void {
    if (this.#stocks().length > 0) this.#answers.update((count) => count + 1);
  }

  /** The trading hours of a stock, once they are known. */
  sessionOf(symbol: string, dataset: Dataset): Quote['session'] {
    this.#answers();
    return this.#api.peekChart(symbol, dataset)?.quote.session ?? null;
  }

  /** The lines to draw into a chart. Each has a price for every bar of that chart. */
  linesFor(data: ChartData, frame: TimeFrame, offsets: ClockOffsets | undefined): ComparedLine[] {
    this.#answers();
    const slots = toRealTime(data.bars.time, offsets);
    return this.#stocks().map(({ symbol, color }) => {
      const own = this.#api.peekChart(symbol, datasetFor(frame));
      if (!own) {
        const problem = this.#problems().get(symbol) ?? null;
        return { symbol, color, close: null, reference: null, problem };
      }
      const { time, close } = this.#pricesOf(symbol, frame) ?? pricesOf(own);
      // A day that begins after this one has a previous close, too, but not the one to compare with.
      const isSameDay = frame === '1d' && pricesOf(own).time[0] <= slots[slots.length - 1];
      return {
        symbol,
        color,
        close: pricesAt(slots, data.intraday ? 1 : DAY, time, close),
        reference: isSameDay ? own.quote.previousClose : null,
        problem: null,
      };
    });
  }

  async #load(symbol: string, lookup: Lookup): Promise<void> {
    const get = async (dataset: Dataset) => {
      const chart = await this.#api.chart(symbol, dataset);
      this.#answers.update((count) => count + 1);
      return pricesOf(chart).time[0];
    };
    const first = datasetFor(lookup.frame);
    const [recent, older] = datasetsFor(lookup.frame);
    try {
      const start = await get(first);
      if (isDaily(lookup.frame)) {
        // The rest of the history for zooming out, or the latest days, which are fresher here.
        await get(first === recent ? older! : recent);
      } else if (older) {
        const main = await this.#api.chart(lookup.symbol, first);
        if (start > pricesOf(main).time[0]) await get(older);
      }
    } catch (error) {
      if (this.#lookup !== lookup || !(error instanceof MarketError)) return;
      const problem = describeProblem(error.code);
      this.#problems.update((problems) => new Map(problems).set(symbol, problem));
    }
  }

  /** Recent prices behind the older ones, or null when one of the two is not in memory. */
  #pricesOf(symbol: string, frame: TimeFrame): Prices | null {
    const [recent, older] = datasetsFor(frame).map((dataset) => {
      const chart = dataset && this.#api.peekChart(symbol, dataset);
      return chart ? pricesOf(chart) : null;
    });
    if (!recent || !older) return null;
    const end = firstBarAt(older.time, recent.time[0]);
    const join = (column: keyof Prices) => {
      const joined = new Float64Array(end + recent.time.length);
      joined.set(older[column].subarray(0, end));
      joined.set(recent[column], end);
      return joined;
    };
    return { time: join('time'), close: join('close') };
  }
}

function pricesOf({ bars, offsets }: Chart): Prices {
  return { time: toRealTime(bars.time, offsets), close: bars.close };
}
