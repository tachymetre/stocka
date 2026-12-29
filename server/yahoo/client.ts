import type { Dataset } from '../../shared/api.ts';
import { ApiError } from '../errors.ts';

export interface YahooClientOptions {
  /** Base URL of the data endpoints. */
  readonly queryUrl?: string;
  /** Any Yahoo page that sets the session cookie. */
  readonly cookieUrl?: string;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

interface Session {
  readonly cookie: string;
  readonly crumb: string;
}

/**
 * Charts and search are open to anyone, the fundamentals need a session. Yahoo
 * limits the second kind much sooner, and that must not take the charts away.
 */
type Access = 'open' | 'session';

const DAY = 86_400;
/** Older than all prices that Yahoo has. Those begin with the S&P 500 on December 30, 1927. */
const BEGINNING = Date.UTC(1900, 0) / 1000;

/**
 * A year and two weeks. The year ends with the latest price, and that one can be from before a
 * long holiday.
 */
const YEAR = 380 * DAY;

/**
 * `15m` for a month because Yahoo returns hourly bars when asked for `30m`, and
 * explicit start dates for daily bars: `range=1y` lacks the first day of the year
 * after the closing bell, and `range=max` comes back downsampled to monthly bars.
 */
function chartWindow(dataset: Dataset, nowSeconds: number): Record<string, string> {
  switch (dataset) {
    case '1d':
      return { range: '1d', interval: '1m' };
    case '5d':
      return { range: '5d', interval: '5m' };
    case '1mo':
      return { range: '1mo', interval: '15m' };
    case '1y':
    case 'max':
      return {
        period1: String(dataset === 'max' ? BEGINNING : nowSeconds - YEAR),
        period2: String(nowSeconds + DAY),
        interval: '1d',
      };
  }
}

const DETAIL_MODULES = [
  'summaryDetail',
  'defaultKeyStatistics',
  'financialData',
  'calendarEvents',
  'summaryProfile',
].join(',');

/** How long to leave Yahoo alone after it says 429 without naming a time. */
const DEFAULT_COOL_DOWN_MS = 30_000;

/** `1m data not available for startTime=…`, `Data doesn't exist for startDate = …`, `No data found, …` */
const NO_SUCH_DATA = /\bno (\w+ )?data\b|\bdata (not available|doesn)/i;

/**
 * Talks to the JSON endpoints behind finance.yahoo.com.
 *
 * They are free and need no key, but they are not an official API: charts and
 * search answer anyone, while the fundamentals want a session cookie together
 * with a matching token that Yahoo calls a crumb.
 */
export class YahooClient {
  readonly #queryUrl: string;
  readonly #cookieUrl: string;
  readonly #timeoutMs: number;
  readonly #now: () => number;
  #session: Promise<Session> | null = null;
  readonly #blockedUntil: Record<Access, number> = { open: 0, session: 0 };

  constructor(options: YahooClientOptions = {}) {
    this.#queryUrl = options.queryUrl ?? 'https://query1.finance.yahoo.com';
    this.#cookieUrl = options.cookieUrl ?? 'https://fc.yahoo.com';
    this.#timeoutMs = options.timeoutMs ?? 8_000;
    this.#now = options.now ?? Date.now;
  }

  chart(symbol: string, dataset: Dataset): Promise<unknown> {
    const window = chartWindow(dataset, Math.floor(this.#now() / 1000));
    return this.#json(`/v8/finance/chart/${encodeURIComponent(symbol)}`, {
      ...window,
      includePrePost: 'false',
      events: 'div|split',
    });
  }

  search(query: string): Promise<unknown> {
    return this.#json('/v1/finance/search', { q: query, quotesCount: '8', newsCount: '0' });
  }

  /** Opens the session for `details` ahead of time, because that takes two more trips. */
  prepareDetails(): void {
    this.#openSession().catch(() => {});
  }

  async details(symbol: string): Promise<unknown> {
    const path = `/v10/finance/quoteSummary/${encodeURIComponent(symbol)}`;
    const request = async () => {
      const { cookie, crumb } = await this.#openSession();
      const query = { modules: DETAIL_MODULES, formatted: 'false', crumb };
      return this.#send('session', path, query, { cookie });
    };

    let response = await request();
    if (response.status === 401 || response.status === 403) {
      // The crumb expired. Get a new one and try exactly once more.
      this.#session = null;
      response = await request();
    }
    return this.#parse(response);
  }

  #openSession(): Promise<Session> {
    this.#session ??= this.#createSession().catch((error: unknown) => {
      this.#session = null;
      throw error;
    });
    return this.#session;
  }

  async #createSession(): Promise<Session> {
    this.#refuseWhileBlocked('session');
    // This page answers 404, but its Set-Cookie header is what matters.
    const page = await this.#fetch(new URL(this.#cookieUrl), {});
    const cookie = page.headers
      .getSetCookie()
      .map((header) => header.split(';', 1)[0])
      .join('; ');
    await page.body?.cancel();

    const response = await this.#send('session', '/v1/test/getcrumb', {}, { cookie });
    const text = await response.text().catch((cause: unknown) => {
      throw connectionError(cause);
    });
    const crumb = text.trim();
    if (!response.ok || !crumb || crumb.includes('<')) {
      throw new ApiError('upstream', 'Yahoo did not hand out a session for company details.');
    }
    return { cookie, crumb };
  }

  async #json(path: string, query: Record<string, string>): Promise<unknown> {
    return this.#parse(await this.#send('open', path, query));
  }

  async #parse(response: Response): Promise<unknown> {
    if (response.status === 404) {
      await response.body?.cancel();
      throw noData();
    }
    // Yahoo uses these for "no such bars", for example minute data of a mutual fund, but also for
    // requests that it does not understand. If its API changes, no symbol is to blame for that.
    if (response.status === 400 || response.status === 422) {
      const reason = await response.text().catch((cause: unknown) => {
        throw connectionError(cause);
      });
      if (NO_SUCH_DATA.test(reason)) throw noData();
      // Only `npm run check:live` shows the cause.
      const cause = new Error(reason.slice(0, 300));
      throw new ApiError('upstream', 'Yahoo did not understand the request.', { cause });
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ApiError('upstream', `Yahoo answered with status ${response.status}.`);
    }
    try {
      return await response.json();
    } catch (cause) {
      // The connection can also break in the middle of an answer.
      if (!(cause instanceof SyntaxError)) throw connectionError(cause);
      throw new ApiError('upstream', 'Yahoo sent a response that is not JSON.', { cause });
    }
  }

  async #send(
    access: Access,
    path: string,
    query: Record<string, string>,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    this.#refuseWhileBlocked(access);
    const url = new URL(path, this.#queryUrl);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const response = await this.#fetch(url, headers);

    if (response.status === 429) {
      await response.body?.cancel();
      const seconds = Number(response.headers.get('retry-after'));
      const pause = seconds > 0 ? seconds * 1000 : DEFAULT_COOL_DOWN_MS;
      this.#blockedUntil[access] = this.#now() + pause;
      throw rateLimited();
    }
    return response;
  }

  /** Asking again while blocked only extends the block, so fail right away. */
  #refuseWhileBlocked(access: Access): void {
    if (this.#now() < this.#blockedUntil[access]) throw rateLimited();
  }

  async #fetch(url: URL, headers: Record<string, string>): Promise<Response> {
    try {
      return await fetch(url, {
        // Yahoo turns away agents that do not start like a browser's.
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; quote-client/1.0)', ...headers },
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (cause) {
      throw connectionError(cause);
    }
  }
}

function connectionError(cause: unknown): ApiError {
  return cause instanceof DOMException && cause.name === 'TimeoutError'
    ? new ApiError('timeout', 'Yahoo took too long to answer.', { cause })
    : new ApiError('upstream', 'Yahoo could not be reached.', { cause });
}

function noData(): ApiError {
  return new ApiError('not_found', 'Yahoo has no data for this symbol.');
}

function rateLimited(): ApiError {
  return new ApiError('rate_limited', 'Yahoo is limiting requests. Try again in a minute.');
}
