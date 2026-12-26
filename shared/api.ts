import type { ClockOffsets, EncodedBars } from './bars.ts';

/** Price histories the server can deliver. The longer views are all cut from daily bars. */
export const DATASETS = ['1d', '5d', '1mo', '1y', 'max'] as const;
export type Dataset = (typeof DATASETS)[number];

/** Everything the headline needs. It travels with the bars, so one request paints the page. */
export interface Quote {
  readonly symbol: string;
  readonly name: string;
  readonly exchange: string;
  readonly currency: string;
  /** Instrument type, e.g. `EQUITY`, `ETF`, `INDEX`, `CRYPTOCURRENCY`. */
  readonly type: string;
  /** Decimals to show for prices of this instrument. */
  readonly decimals: number;
  readonly price: number;
  readonly previousClose: number | null;
  readonly open: number | null;
  readonly dayHigh: number | null;
  readonly dayLow: number | null;
  readonly volume: number | null;
  readonly yearHigh: number | null;
  readonly yearLow: number | null;
  /** Time of `price` as exchange wall-clock seconds, like `Bars.time`. */
  readonly time: number;
  /** Zone abbreviation of the exchange, e.g. `EST`. */
  readonly zone: string;
  /** Today's regular session in real UTC seconds, to tell whether the market is open. */
  readonly session: { readonly start: number; readonly end: number } | null;
}

/** What happened to a stock, oldest first. Days are counted from 1970, by the clock of the exchange. */
export interface StockEvents {
  /** What was paid for a share. Like all prices, it takes later splits into account. */
  readonly dividends: readonly (readonly [day: number, amount: number])[];
  /** How many new shares there were for how many old ones, e.g. `4:1`. */
  readonly splits: readonly (readonly [day: number, ratio: string])[];
}

export interface ChartResponse {
  readonly quote: Quote;
  readonly bars: EncodedBars;
  /** Only for bars within a day. Those of whole days are compared by date. */
  readonly offsets?: ClockOffsets;
  /** Only when there were any. */
  readonly events?: StockEvents;
}

/** One stock in a list: enough for a line with its price and a tiny chart. */
export interface Overview {
  /** As it was asked for. */
  readonly symbol: string;
  readonly currency: string;
  readonly decimals: number;
  readonly price: number;
  readonly previousClose: number | null;
  readonly session: Quote['session'];
  /** Prices of the past year, from 0 for the lowest to 100 for the highest. */
  readonly trend: readonly number[];
}

/**
 * The answer for a list has one line of JSON for each stock. They come in the order in which
 * they are ready, so that no stock has to wait for another.
 */
export type OverviewLine = Overview | ({ readonly symbol: string } & ErrorResponse);

/** So many stocks fit into one list. */
export const MAX_OVERVIEWS = 30;

/** Slower-moving figures from a second source. Every field can be missing for a given instrument. */
export interface QuoteDetails {
  readonly bid: number | null;
  readonly ask: number | null;
  readonly marketCap: number | null;
  readonly averageVolume: number | null;
  readonly peRatio: number | null;
  readonly eps: number | null;
  readonly beta: number | null;
  readonly dividendRate: number | null;
  /** As a fraction: 0.005 is 0.5%. */
  readonly dividendYield: number | null;
  readonly targetPrice: number | null;
  /** Real UTC seconds. */
  readonly earningsDate: number | null;
  /** Real UTC seconds. */
  readonly exDividendDate: number | null;
  readonly sector: string | null;
  readonly industry: string | null;
}

export interface SearchMatch {
  readonly symbol: string;
  readonly name: string;
  readonly exchange: string;
  readonly type: string;
}

export type ErrorCode = 'bad_request' | 'not_found' | 'rate_limited' | 'timeout' | 'upstream';

export interface ErrorResponse {
  readonly error: { readonly code: ErrorCode; readonly message: string };
}

/** Tickers as Yahoo writes them: AAPL, BRK-B, ^GSPC, EURUSD=X, 7203.T, M&M.NS, NIFTY_FIN_SERVICE.NS. */
export const SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9.^=&_-]{0,19}$/;

/** Brokers write Berkshire's B shares as `BRK.B` or `BRK/B`; Yahoo wants `BRK-B`. */
export function normalizeSymbol(input: string): string {
  return input.trim().toUpperCase().replace(/[./]([AB])$/, '-$1');
}
