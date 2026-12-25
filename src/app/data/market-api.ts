import { Service } from '@angular/core';
import type {
  ChartResponse,
  Dataset,
  ErrorCode,
  ErrorResponse,
  Quote,
  QuoteDetails,
  SearchMatch,
} from '../../../shared/api';
import { decodeBars } from '../../../shared/bars';
import type { Bars } from '../../../shared/bars';

export interface Chart {
  readonly quote: Quote;
  readonly bars: Bars;
}

/** A failure that can be explained to the person in front of the screen. */
export class MarketError extends Error {
  constructor(
    readonly code: ErrorCode | 'offline',
    message: string,
  ) {
    super(message);
  }
}

declare global {
  interface Window {
    /** The price request that index.html sends before any of this code has arrived. */
    earlyChart?: { readonly url: string; readonly response: Promise<Response> };
  }
}

/** The server has a cache of its own, so this one mostly saves the trip. */
const FRESH_MS = 30_000;
/** A full history takes about half a megabyte once it is decoded. */
const MAX_ENTRIES = 60;
const TIMEOUT_MS = 20_000;

interface Entry {
  readonly value: unknown;
  /** By `Date`, because `performance.now()` stands still while a computer sleeps. */
  readonly receivedAt: number;
}

/**
 * Fetches market data and remembers it.
 *
 * `peek` methods answer immediately with whatever is in memory, however old. The
 * others return a promise for data that is at most half a minute old. Requests
 * for the same thing share one trip, so prefetching never costs a second one.
 */
@Service()
export class MarketApi {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Map<string, Promise<unknown>>();

  chart(symbol: string, dataset: Dataset): Promise<Chart> {
    return this.#load(chartUrl(symbol, dataset), ({ quote, bars }: ChartResponse): Chart => ({
      quote,
      bars: decodeBars(bars),
    }));
  }

  peekChart(symbol: string, dataset: Dataset): Chart | undefined {
    return this.#peek(chartUrl(symbol, dataset));
  }

  details(symbol: string): Promise<QuoteDetails> {
    return this.#load(detailsUrl(symbol));
  }

  peekDetails(symbol: string): QuoteDetails | undefined {
    return this.#peek(detailsUrl(symbol));
  }

  search(text: string): Promise<readonly SearchMatch[]> {
    return this.#load(searchUrl(text));
  }

  peekSearch(text: string): readonly SearchMatch[] | undefined {
    return this.#peek(searchUrl(text));
  }

  /** Gets a chart ready because it will probably be wanted next. */
  prefetchChart(symbol: string, dataset: Dataset): void {
    // Whoever really wants the chart will ask again and get to see the error.
    this.chart(symbol, dataset).catch(() => {});
  }

  #peek<T>(url: string): T | undefined {
    return this.#entries.get(url)?.value as T | undefined;
  }

  #load<Received, T = Received>(
    url: string,
    parse = (body: Received) => body as unknown as T,
  ): Promise<T> {
    const known = this.#entries.get(url);
    if (known && Date.now() - known.receivedAt < FRESH_MS) {
      return Promise.resolve(known.value as T);
    }
    let pending = this.#pending.get(url);
    if (!pending) {
      pending = request(url, parse)
        .then((value) => {
          this.#remember(url, value);
          return value;
        })
        .finally(() => this.#pending.delete(url));
      this.#pending.set(url, pending);
    }
    return pending as Promise<T>;
  }

  #remember(url: string, value: unknown): void {
    // A map keeps insertion order, so the first key is the oldest entry.
    this.#entries.delete(url);
    this.#entries.set(url, { value, receivedAt: Date.now() });
    if (this.#entries.size > MAX_ENTRIES) {
      this.#entries.delete(this.#entries.keys().next().value!);
    }
  }
}

function chartUrl(symbol: string, dataset: Dataset): string {
  return `/api/chart/${encodeURIComponent(symbol)}?range=${dataset}`;
}

function detailsUrl(symbol: string): string {
  return `/api/details/${encodeURIComponent(symbol)}`;
}

function searchUrl(text: string): string {
  return `/api/search?q=${encodeURIComponent(text.trim().toLowerCase())}`;
}

async function request<Received, T>(url: string, parse: (body: Received) => T): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await (takeEarlyResponse(url) ??
      fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }));
    // The connection can also break in the middle of an answer.
    text = await response.text();
  } catch (error) {
    throw error instanceof DOMException && error.name === 'TimeoutError'
      ? new MarketError('timeout', 'The server took too long to answer.')
      : new MarketError('offline', 'The server cannot be reached.');
  }

  let problem: ErrorResponse['error'] | undefined;
  try {
    const body = JSON.parse(text);
    if (response.ok) return parse(body);
    problem = (body as ErrorResponse).error;
  } catch {
    // Not JSON, or not what was expected. `ng serve` answers like this when the API is not running.
  }
  throw new MarketError(
    problem?.code ?? 'upstream',
    problem?.message ?? 'The server sent an answer that makes no sense.',
  );
}

function takeEarlyResponse(url: string): Promise<Response> | null {
  const early = window.earlyChart;
  if (early?.url !== url) return null;
  delete window.earlyChart;
  return early.response;
}
