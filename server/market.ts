import { SYMBOL_PATTERN, normalizeSymbol } from '../shared/api.ts';
import type { Dataset, Overview } from '../shared/api.ts';
import { ApiError } from './errors.ts';
import { toOverview } from './overview.ts';
import { Payload } from './payload.ts';
import { SwrCache } from './swr-cache.ts';
import type { CachePolicy, CacheState } from './swr-cache.ts';
import type { YahooClient } from './yahoo/client.ts';
import { normalizeChart, normalizeDetails, normalizeSearch } from './yahoo/normalize.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The last known prices say when they are from. That is better than none, unless a stock is gone. */
const survives = (error: unknown, ageMs: number) =>
  error instanceof ApiError && error.code !== 'not_found' && ageMs < DAY;

/** Prices go stale quickly, but an old answer now beats a new one in half a second. */
const POLICY = {
  chart: { freshMs: 30 * SECOND, staleMs: 10 * MINUTE, survives },
  details: { freshMs: 5 * MINUTE, staleMs: HOUR, survives },
  search: { freshMs: DAY, staleMs: DAY },
} satisfies Record<string, CachePolicy>;

/**
 * For browsers that follow the prices. They have an old answer already and wait for a new one, but
 * all of them together do not make Yahoo busier than this.
 */
const LIVE_POLICY = {
  chart: { freshMs: 10 * SECOND, staleMs: 0 },
  details: { freshMs: MINUTE, staleMs: 0 },
} satisfies Record<string, CachePolicy>;

export interface Answer {
  readonly value: Payload;
  readonly state: CacheState;
}

/** Market data, normalised, cached and ready to be written to a socket. */
export class Market {
  readonly #yahoo: YahooClient;
  readonly #cache: SwrCache<Payload>;
  /** Made together with the charts, and forgotten together with them. */
  readonly #overviews = new WeakMap<Payload, Overview>();

  constructor(yahoo: YahooClient, cache = new SwrCache<Payload>(500)) {
    this.#yahoo = yahoo;
    this.#cache = cache;
  }

  chart(symbol: string, dataset: Dataset, isLive = false): Promise<Answer> {
    const { chart: policy } = isLive ? LIVE_POLICY : POLICY;
    return this.#cache.get(`chart:${dataset}:${symbol}`, policy, async () => {
      const chart = normalizeChart(await this.#yahoo.chart(symbol, dataset));
      // The headline comes from the year, so that one is useful even without a single bar.
      if (chart.bars.t.length === 0 && dataset !== '1y') {
        throw new ApiError('not_found', 'Yahoo has no prices for this time frame.');
      }
      const payload = Payload.json(chart);
      if (dataset === '1y') this.#overviews.set(payload, toOverview(symbol, chart));
      return payload;
    });
  }

  /** A line for a list. Its chart stays in memory, ready for whoever clicks on it. */
  async overview(symbol: string, isLive = false): Promise<Overview> {
    const { value } = await this.chart(symbol, '1y', isLive);
    return this.#overviews.get(value)!;
  }

  details(symbol: string, isLive = false): Promise<Answer> {
    const { details: policy } = isLive ? LIVE_POLICY : POLICY;
    return this.#cache.get(`details:${symbol}`, policy, async () => {
      const raw = await this.#yahoo.details(symbol).catch((error: unknown) => {
        // Indices and currencies have no fundamentals. That is an answer, not a failure.
        if (error instanceof ApiError && error.code === 'not_found') return null;
        throw error;
      });
      return Payload.json(normalizeDetails(raw));
    });
  }

  search(query: string): Promise<Answer> {
    const key = query.toLowerCase();
    return this.#cache.get(`search:${key}`, POLICY.search, async () => {
      this.#anticipate(key);
      return Payload.json(normalizeSearch(await this.#yahoo.search(key)));
    });
  }

  /**
   * Whoever types a symbol wants to see its chart next. Asking for that together with
   * the suggestions means that it is often there before Enter is pressed.
   */
  #anticipate(text: string): void {
    const symbol = normalizeSymbol(text);
    // Longer words are names of companies, and Yahoo has no charts for those.
    if (!SYMBOL_PATTERN.test(symbol) || /^[A-Z]{6,}$/.test(symbol)) return;
    this.chart(symbol, '1y').catch(() => {});
    this.#yahoo.prepareDetails();
  }
}
