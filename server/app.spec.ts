import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, get as httpGet } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_OVERVIEWS } from '../shared/api.ts';
import type {
  ChartResponse,
  ErrorResponse,
  Overview,
  OverviewLine,
  QuoteDetails,
  SearchMatch,
} from '../shared/api.ts';
import { decodeBars } from '../shared/bars.ts';
import { createFakeYahoo } from '../testing/fake-yahoo.ts';
import type { FakeYahoo } from '../testing/fake-yahoo.ts';
import { createApp } from './app.ts';
import { loadAssets } from './assets.ts';
import { Market } from './market.ts';
import { Payload } from './payload.ts';
import { SwrCache } from './swr-cache.ts';
import { YahooClient } from './yahoo/client.ts';

/** The whole server over real sockets; only Yahoo itself is replaced. */

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function close(server: Server): void {
  server.close();
  server.closeAllConnections();
}

let site: string;
beforeAll(() => {
  site = mkdtempSync(join(tmpdir(), 'site-'));
  mkdirSync(join(site, 'media'));
  writeFileSync(join(site, 'index.html'), `<!doctype html><title>Site</title><script>let a = 1;</script>${'<p>text</p>'.repeat(200)}`);
  writeFileSync(join(site, 'main-ABCD1234.js'), 'console.log("hello");'.repeat(100));
  writeFileSync(join(site, 'media', 'note.txt'), 'plain');
  writeFileSync(join(site, 'secret.pem'), 'not a known type');
});
afterAll(() => rmSync(site, { recursive: true }));

let yahoo: FakeYahoo;
let app: Server;
let base: string;
let clock: number;

beforeEach(async () => {
  clock = Date.now();
  const now = () => clock;
  yahoo = createFakeYahoo();
  const url = await listen(yahoo.server);
  const client = new YahooClient({ queryUrl: url, cookieUrl: url, timeoutMs: 250, now });
  app = createServer(createApp(new Market(client, new SwrCache<Payload>(100, now)), loadAssets(site)));
  base = await listen(app);
});
afterEach(() => {
  close(app);
  close(yahoo.server);
});

const get = (path: string, headers = {}) => fetch(base + path, { headers });
const json = async <T>(path: string) => (await get(path)).json() as Promise<T>;
const upstream = (part: string) => yahoo.requests.filter((request) => request.includes(part));

describe('GET /api/chart/:symbol', () => {
  it('returns the quote and a year of daily bars by default', async () => {
    const { quote, bars } = await json<ChartResponse>('/api/chart/AAPL');
    expect(quote).toMatchObject({ symbol: 'AAPL', name: 'Apple Inc.', price: 273.55, zone: 'EST' });
    expect(bars.step).toBe(86_400);
    expect(bars.t.length).toBeGreaterThan(250);
  });

  it('accepts lower case, padding and symbols that need escaping', async () => {
    expect((await json<ChartResponse>('/api/chart/%20aapl%20')).quote.symbol).toBe('AAPL');
    expect((await json<ChartResponse>('/api/chart/%5EGSPC')).quote.symbol).toBe('^GSPC');
    expect((await json<ChartResponse>('/api/chart/EURUSD=X')).quote.decimals).toBe(4);
  });

  it.each([
    ['1d', 'range=1d&interval=1m'],
    ['5d', 'range=5d&interval=5m'],
    ['1mo', 'range=1mo&interval=15m'],
    ['1y', 'interval=1d'],
    ['max', 'interval=1d'],
  ])('asks Yahoo for the right bars for %s', async (range, expected) => {
    expect((await get(`/api/chart/AAPL?range=${range}`)).status).toBe(200);
    expect(upstream('/chart/AAPL')[0]).toContain(expected);
  });

  it('introduces itself like a browser, because Yahoo turns away everyone else', async () => {
    const { port } = yahoo.server.address() as AddressInfo;
    const direct = await fetch(`http://127.0.0.1:${port}/v8/finance/chart/AAPL?range=1y&interval=1d`);
    expect(direct.status).toBe(429);
    expect((await get('/api/chart/AAPL')).status).toBe(200);
  });

  it('has the whole year, although range=1y lacks its first day after the closing bell', async () => {
    const { bars } = await json<ChartResponse>('/api/chart/AAPL?range=1y');
    const { time } = decodeBars(bars);
    const [first, last] = [time[0], time.at(-1)!].map((seconds) => new Date(seconds * 1000));
    first.setUTCFullYear(first.getUTCFullYear() + 1);
    // Two weeks more, because the latest price can be from before a long holiday.
    const days = (last.getTime() - first.getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(13);
    expect(days).toBeLessThan(18);
  });

  it('asks for the full history by date, because range=max is downsampled', async () => {
    const { bars } = await json<ChartResponse>('/api/chart/AAPL?range=max');
    const [, from] = /period1=(-?\d+)&period2=\d+/.exec(upstream('/chart/AAPL')[0])!;
    // Nothing that Yahoo knows is older than the S&P 500 on that day.
    expect(Number(from)).toBeLessThan(Date.UTC(1927, 11, 30) / 1000);
    expect(bars.t.length).toBeGreaterThan(11_000);
  });

  describe('with dividends and splits', () => {
    const day = (date: string) => Date.parse(date) / 86_400_000;
    const eventsOf = async (path: string) => (await json<ChartResponse>(`/api/chart/${path}`)).events;

    it('has all of them in the full history', async () => {
      const { dividends, splits } = (await eventsOf('AAPL?range=max'))!;
      expect(splits.map(([, ratio]) => ratio)).toEqual(['2:1', '2:1', '2:1', '7:1', '4:1']);
      expect(splits[4][0]).toBe(day('2020-08-31'));
      expect(dividends.length).toBeGreaterThan(90);
      expect(dividends[0][1]).toBeLessThan(0.001);
      expect(dividends.at(-1)).toEqual([day('2026-11-09'), 0.27]);
    });

    it('has only those of the time frame otherwise, also within a day', async () => {
      const year = (await eventsOf('AAPL'))!;
      expect([year.dividends.length, year.splits.length]).toEqual([4, 0]);
      const [week, month] = await Promise.all([eventsOf('SPY?range=5d'), eventsOf('SPY?range=1mo')]);
      expect(week!.dividends).toEqual([[day('2026-12-18'), 1.99]]);
      expect(month).toEqual(week);
      expect((await eventsOf('NODETAIL?range=1d'))!.dividends).toEqual([[day('2026-12-23'), 0.15]]);
    });

    it('does not even mention them when there are none', async () => {
      for (const path of ['BTC-USD', 'BRK-A?range=max', 'AAPL?range=5d']) {
        expect(await json(`/api/chart/${path}`)).not.toHaveProperty('events');
      }
    });
  });

  it.each([
    ['an unknown symbol', '/api/chart/NOPE', 404, 'not_found'],
    ['a symbol with illegal characters', '/api/chart/A%20B', 400, 'bad_request'],
    ['a malformed escape', '/api/chart/%E0%A4%A', 400, 'bad_request'],
    ['a path traversal attempt', '/api/chart/..%2F..%2Fetc', 400, 'bad_request'],
    ['an overlong symbol', `/api/chart/${'A'.repeat(21)}`, 400, 'bad_request'],
    ['a missing symbol', '/api/chart/', 400, 'bad_request'],
    ['an unknown range', '/api/chart/AAPL?range=7y', 400, 'bad_request'],
    ['the minute bars of a fund, which are empty', '/api/chart/VFIAX?range=1d', 404, 'not_found'],
    ['a time frame that Yahoo refuses', '/api/chart/E422?range=1d', 404, 'not_found'],
    ['a stock that was delisted long ago', '/api/chart/GONE', 404, 'not_found'],
    ['a time from which Yahoo has nothing', '/api/chart/EPAST', 404, 'not_found'],
    ['a request that Yahoo does not understand', '/api/chart/E400', 502, 'upstream'],
    ['a Yahoo outage', '/api/chart/E500', 502, 'upstream'],
    ['HTML instead of JSON', '/api/chart/EHTML', 502, 'upstream'],
    ['JSON in an unknown shape', '/api/chart/ESHAPE', 502, 'upstream'],
    ['a Yahoo server that hangs', '/api/chart/EHANG', 504, 'timeout'],
    ['an answer that stops halfway', '/api/chart/ESTALL', 504, 'timeout'],
    ['an answer that is cut off', '/api/chart/ECUT', 502, 'upstream'],
    ['an unknown endpoint', '/api/nope', 404, 'not_found'],
    ['extra path segments', '/api/chart/AAPL/more', 404, 'not_found'],
  ])('reports %s', async (_, path, status, code) => {
    const response = await get(path);
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { error } = (await response.json()) as ErrorResponse;
    expect(error.code).toBe(code);
    expect(error.message).not.toBe('');
  });

  it('does not mistake a broken connection for a broken answer', async () => {
    const messageFor = async (symbol: string) =>
      (await json<ErrorResponse>(`/api/chart/${symbol}`)).error.message;
    expect(await messageFor('ESTALL')).toBe('Yahoo took too long to answer.');
    expect(await messageFor('ECUT')).toBe('Yahoo could not be reached.');
    expect(await messageFor('EHTML')).toBe('Yahoo sent a response that is not JSON.');
  });

  it.each(['AAPL', 'MSFT', '^GSPC', 'VFIAX', 'BTC-USD', 'EURUSD=X', '7203.T'])(
    'ends every chart of %s at the same price, and agrees on the previous close',
    async (symbol) => {
      const year = await json<ChartResponse>(`/api/chart/${symbol}?range=1y`);
      const { price, previousClose, decimals } = year.quote;
      expect(previousClose).not.toBeNull();
      for (const range of ['1y', 'max', '1d', '5d', '1mo']) {
        const response = await get(`/api/chart/${symbol}?range=${range}`);
        // Funds have no minutes.
        if (symbol === 'VFIAX' && range === '1d') continue;
        const { quote, bars } = (await response.json()) as ChartResponse;
        expect(decodeBars(bars).close.at(-1)).toBeCloseTo(price, decimals);
        expect(quote).toMatchObject({ price, previousClose });
      }
    },
  );

  it('ends a day with the closing auction, and leaves out what is traded after hours', async () => {
    const { quote, bars } = await json<ChartResponse>('/api/chart/AAPL?range=5d');
    const { time, open, high, low, close } = decodeBars(bars);
    expect(time.at(-1)).toBe(Date.parse('2026-12-23T16:00:00Z') / 1000);
    for (const prices of [open, high, low, close]) expect(prices.at(-1)).toBe(quote.price);
  });

  it('puts the latest price of an open market into the bar that is still running', async () => {
    const { quote, bars } = await json<ChartResponse>('/api/chart/BTC-USD?range=5d');
    const { time, close, volume } = decodeBars(bars);
    const last = time.length - 1;
    expect(time[last] - time[last - 1]).toBe(300);
    expect(close[last]).toBe(quote.price);
    expect(volume[last]).toBeGreaterThan(0);
  });

  it('recovers as soon as Yahoo does', async () => {
    expect((await get('/api/chart/FLAKY')).status).toBe(502);
    expect((await get('/api/chart/FLAKY')).status).toBe(200);
  });

  it('reports a network failure without leaking details', async () => {
    close(yahoo.server);
    const response = await get('/api/chart/AAPL');
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });
});

describe('rate limiting', () => {
  it('leaves Yahoo alone until the block is over', async () => {
    expect((await get('/api/chart/E429')).status).toBe(429);
    expect((await get('/api/chart/AAPL')).status).toBe(429);
    expect(upstream('/chart/')).toHaveLength(1);

    clock += 1_001;
    expect((await get('/api/chart/AAPL')).status).toBe(200);
  });

  it('keeps the charts when Yahoo only refuses the key figures', async () => {
    yahoo.refuseSessions();
    expect((await get('/api/details/AAPL')).status).toBe(429);
    expect((await get('/api/chart/AAPL')).status).toBe(200);
    expect((await get('/api/search?q=apple')).status).toBe(200);
    // It does not insist either.
    expect((await get('/api/details/MSFT')).status).toBe(429);
    expect(upstream('getcrumb')).toHaveLength(1);
  });

  it('keeps serving what it already has', async () => {
    await get('/api/chart/AAPL');
    await get('/api/chart/E429');
    clock += 60_000;
    const response = await get('/api/chart/AAPL');
    expect(response.status).toBe(200);
    expect(response.headers.get('server-timing')).toContain('cache;desc=stale');
  });
});

describe('caching', () => {
  it('asks Yahoo once for simultaneous and repeated requests', async () => {
    await Promise.all(Array.from({ length: 5 }, () => get('/api/chart/AAPL')));
    const response = await get('/api/chart/AAPL');
    expect(response.headers.get('server-timing')).toContain('cache;desc=hit');
    expect(upstream('/chart/AAPL')).toHaveLength(1);
  });

  it('answers 304 when the browser already has the same data', async () => {
    const etag = (await get('/api/chart/AAPL')).headers.get('etag') ?? '';
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const response = await get('/api/chart/AAPL', { 'if-none-match': header });
      expect(response.status).toBe(304);
      expect(await response.text()).toBe('');
    }
    expect((await get('/api/chart/AAPL', { 'if-none-match': '"other"' })).status).toBe(200);
  });

  it.each([
    ['br', 'gzip, deflate, br, zstd', 'br'],
    ['gzip', 'gzip, deflate', 'gzip'],
    ['nothing', 'identity', null],
    ['gzip when brotli is refused', 'br;q=0, gzip', 'gzip'],
  ])('compresses with %s', async (_, accepted, expected) => {
    const response = await get('/api/chart/AAPL', { 'accept-encoding': accepted });
    expect(response.headers.get('content-encoding')).toBe(expected);
    expect(response.headers.get('vary')).toBe('accept-encoding');
    expect(((await response.json()) as ChartResponse).quote.symbol).toBe('AAPL');
  });
});

describe('while Yahoo is out of reach', () => {
  const HOUR = 3_600_000;

  it('shows the last known prices and key figures for a day', async () => {
    const paths = ['/api/chart/AAPL', '/api/details/AAPL', '/api/overview?symbols=AAPL'];
    const before = await Promise.all(paths.map(async (path) => (await get(path)).text()));
    close(yahoo.server);
    clock += 23 * HOUR;
    const answers = await Promise.all(paths.map((path) => get(path)));
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(answers[0].headers.get('server-timing')).toContain('cache;desc=fallback');
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual(before);

    clock += HOUR;
    expect((await get('/api/chart/AAPL')).status).toBe(502);
  });

  it('has new prices again as soon as Yahoo has', async () => {
    const url = '/api/chart/AAPL';
    await get(url);
    clock += HOUR;
    yahoo.trade('AAPL', 274.1);
    // From now on, Yahoo refuses everything for a second.
    await get('/api/chart/E429');
    expect((await get(url)).headers.get('server-timing')).toContain('cache;desc=fallback');
    clock += 1_001;
    expect((await json<ChartResponse>(url)).quote.price).toBe(274.1);
  });

  it('does not hide that a stock is gone', async () => {
    await get('/api/chart/NEWCO');
    yahoo.delist('NEWCO');
    clock += HOUR;
    expect((await get('/api/chart/NEWCO')).status).toBe(404);
  });
});

describe('GET /api/overview', () => {
  /** Every line together with the time when it arrived, in milliseconds. */
  async function linesOf(symbols: readonly string[], signal?: AbortSignal) {
    const startedAt = performance.now();
    const query = encodeURIComponent(symbols.join(','));
    const response = await fetch(`${base}/api/overview?symbols=${query}`, { signal });
    expect(response.status).toBe(200);
    const lines: (OverviewLine & { at: number })[] = [];
    let text = '';
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const at = performance.now() - startedAt;
      const complete = (text + chunk).split('\n');
      text = complete.pop()!;
      lines.push(...complete.map((line) => ({ ...(JSON.parse(line) as OverviewLine), at })));
    }
    expect(text).toBe('');
    return { lines, duration: performance.now() - startedAt };
  }
  const symbolsOf = (lines: readonly OverviewLine[]) => lines.map(({ symbol }) => symbol);

  it('has a line for every stock, with the numbers of its page', async () => {
    const { lines } = await linesOf(['AAPL', '^GSPC', '7203.T']);
    expect(symbolsOf(lines).sort()).toEqual(['7203.T', 'AAPL', '^GSPC']);
    for (const line of lines as (Overview & { at: number })[]) {
      const { quote, bars } = await json<ChartResponse>(`/api/chart/${encodeURIComponent(line.symbol)}`);
      const { price, previousClose, currency, decimals, session } = quote;
      expect(session).not.toBeNull();
      expect(line).toMatchObject({ price, previousClose, currency, decimals, session });

      const { trend } = line;
      expect(trend.length).toBeGreaterThan(50);
      expect(trend.length).toBeLessThanOrEqual(60);
      expect([Math.min(...trend), Math.max(...trend)]).toEqual([0, 100]);
      // It ends with today's price, and is higher at the end if that is what happened.
      const { close } = decodeBars(bars);
      expect(close.at(-1)).toBeCloseTo(price);
      expect(Math.sign(trend.at(-1)! - trend[0])).toBe(Math.sign(close.at(-1)! - close[0]));
    }
  });

  it('lets no stock wait for another one', async () => {
    const { lines, duration } = await linesOf(['EHANG', 'AAPL', 'MSFT']);
    expect(symbolsOf(lines).at(-1)).toBe('EHANG');
    // The first ones were already here while Yahoo still owed an answer for the last one.
    for (const { at } of lines.slice(0, 2)) expect(at).toBeLessThan(duration * 0.8);
  });

  it('explains what went wrong, for each stock on its own', async () => {
    const { lines } = await linesOf(['NOPE', 'E500', 'AAPL']);
    const errors = Object.fromEntries(
      lines.map((line) => [line.symbol, 'error' in line ? line.error.code : null]),
    );
    expect(errors).toEqual({ NOPE: 'not_found', E500: 'upstream', AAPL: null });
  });

  it('shares its memory with the charts, so that a click finds one', async () => {
    await linesOf(['AAPL', 'MSFT']);
    const chart = await get('/api/chart/AAPL');
    expect(chart.headers.get('server-timing')).toContain('cache;desc=hit');
    await linesOf(['AAPL', 'MSFT']);
    expect(upstream('/chart/')).toHaveLength(2);
  });

  it('asks for six stocks at a time, and for no more when nobody listens', async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `EHANG${i}`);
    const visitor = new AbortController();
    const answer = linesOf(twelve, visitor.signal);
    await vi.waitFor(() => expect(upstream('/chart/')).toHaveLength(6));
    visitor.abort();
    await expect(answer).rejects.toThrow();
    // By now, Yahoo has had the time to not answer the first six.
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(upstream('/chart/')).toHaveLength(6);
  });

  it('reads a list as people would write it', async () => {
    const { lines } = await linesOf([' aapl', 'brk.b', 'AAPL', '']);
    expect(symbolsOf(lines).sort()).toEqual(['AAPL', 'BRK-B']);
  });

  it.each([
    ['no list', ''],
    ['an empty list', '?symbols=,'],
    ['something else than symbols', '?symbols=AAPL,<script>'],
    ['too many', `?symbols=${Array.from({ length: MAX_OVERVIEWS + 1 }, (_, i) => `S${i}`)}`],
  ])('refuses %s', async (_, query) => {
    const response = await get(`/api/overview${query}`);
    expect(response.status).toBe(400);
    expect(((await response.json()) as ErrorResponse).error.code).toBe('bad_request');
    expect(upstream('/chart/')).toEqual([]);
  });
});

describe('following the prices', () => {
  /** Like a browser that was told to check for news instead of using what it remembers. */
  const follow = (path: string, headers = {}) =>
    get(path, { 'cache-control': 'max-age=0', ...headers });
  const priceIn = async (answer: Promise<Response>) =>
    ((await (await answer).json()) as ChartResponse).quote.price;

  it('waits for the latest price, and then has it for everybody', async () => {
    expect(await priceIn(get('/api/chart/AAPL'))).toBe(273.55);
    yahoo.trade('AAPL', 274.1);
    clock += 15_000;
    // Whoever opens the page gets an answer at once, and that is worth more than the last cent.
    expect(await priceIn(get('/api/chart/AAPL'))).toBe(273.55);
    expect(await priceIn(follow('/api/chart/AAPL'))).toBe(274.1);
    expect(await priceIn(get('/api/chart/AAPL'))).toBe(274.1);
    expect(upstream('/chart/AAPL')).toHaveLength(2);
  });

  it('has the new price in the headline and at the end of the chart', async () => {
    yahoo.trade('AAPL', 274.1);
    for (const range of ['1y', '1d']) {
      const answer = await follow(`/api/chart/AAPL?range=${range}`);
      const { quote, bars } = (await answer.json()) as ChartResponse;
      expect([quote.price, decodeBars(bars).close.at(-1)]).toEqual([274.1, 274.1]);
    }
  });

  it('asks Yahoo once in ten seconds, no matter how many people follow', async () => {
    const everybody = () =>
      Promise.all(Array.from({ length: 5 }, () => follow('/api/chart/AAPL').then((r) => r.text())));
    await everybody();
    clock += 9_999;
    await everybody();
    expect(upstream('/chart/AAPL')).toHaveLength(1);
    clock += 1;
    await everybody();
    expect(upstream('/chart/AAPL')).toHaveLength(2);
  });

  it('sends nothing when there is nothing new', async () => {
    const etag = (await get('/api/chart/AAPL')).headers.get('etag')!;
    clock += 15_000;
    const again = await follow('/api/chart/AAPL', { 'if-none-match': etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(upstream('/chart/AAPL')).toHaveLength(2);
  });

  it('does not pass off old prices as new ones when Yahoo has a problem', async () => {
    await get('/api/chart/AAPL');
    close(yahoo.server);
    clock += 60_000;
    expect((await get('/api/chart/AAPL')).status).toBe(200);
    expect((await follow('/api/chart/AAPL')).status).toBe(502);
  });

  it('works for a whole list as well', async () => {
    const priceOfApple = async (headers = {}) => {
      const lines = (await (await get('/api/overview?symbols=MSFT,AAPL', headers)).text()).trim().split('\n');
      const overviews = lines.map((line) => JSON.parse(line) as Overview);
      return overviews.find(({ symbol }) => symbol === 'AAPL')!.price;
    };
    expect(await priceOfApple()).toBe(273.55);
    yahoo.trade('AAPL', 274.1);
    clock += 15_000;
    expect(await priceOfApple()).toBe(273.55);
    expect(await priceOfApple({ 'cache-control': 'max-age=0' })).toBe(274.1);
  });

  it('is content with key figures that are a minute old', async () => {
    await get('/api/details/AAPL');
    clock += 59_999;
    await follow('/api/details/AAPL');
    expect(upstream('/quoteSummary/')).toHaveLength(1);
    clock += 1;
    await follow('/api/details/AAPL');
    expect(upstream('/quoteSummary/')).toHaveLength(2);
  });
});

describe('GET /api/details/:symbol', () => {
  it('opens one session and reuses it', async () => {
    const details = await json<QuoteDetails>('/api/details/AAPL');
    expect(details).toMatchObject({ marketCap: 4_012_345_000_000, eps: 7.47, targetPrice: 287.71, sector: 'Technology' });
    await get('/api/details/MSFT');
    expect(upstream('getcrumb')).toHaveLength(1);
  });

  it('opens a new session when the old one expires', async () => {
    await get('/api/details/AAPL');
    yahoo.expireCrumb();
    expect((await get('/api/details/MSFT')).status).toBe(200);
    expect(upstream('getcrumb')).toHaveLength(2);
  });

  it('does not even ask for a session while Yahoo refuses them', async () => {
    yahoo.refuseSessions();
    expect((await get('/api/details/AAPL')).status).toBe(429);
    const before = yahoo.requests.length;
    expect((await get('/api/details/MSFT')).status).toBe(429);
    expect(yahoo.requests).toHaveLength(before);
  });

  it('returns empty fields for an index', async () => {
    const response = await get('/api/details/%5EGSPC');
    expect(response.status).toBe(200);
    expect(((await response.json()) as QuoteDetails).marketCap).toBeNull();
  });

  it('reports a failure without affecting the chart', async () => {
    expect((await get('/api/details/NODETAIL')).status).toBe(502);
    expect((await get('/api/chart/NODETAIL')).status).toBe(200);
  });
});

describe('GET /api/search', () => {
  it('finds instruments by ticker and by name', async () => {
    expect((await json<SearchMatch[]>('/api/search?q=aap'))[0]).toMatchObject({ symbol: 'AAPL' });
    expect((await json<SearchMatch[]>('/api/search?q=toyota'))[0]).toMatchObject({ symbol: '7203.T' });
    expect(await json<SearchMatch[]>('/api/search?q=zzzz')).toEqual([]);
  });

  it('treats queries that differ only in case as one', async () => {
    await get('/api/search?q=Apple');
    await get('/api/search?q=apple');
    expect(upstream('/v1/finance/search')).toHaveLength(1);
  });

  it('gets the chart ready at the same time when the text can be a symbol', async () => {
    await get('/api/search?q=aapl');
    const [suggestions, chart] = [upstream('/v1/finance/search'), upstream('/v8/finance/chart/AAPL')];
    expect(suggestions).toHaveLength(1);
    expect(chart).toEqual([expect.stringContaining('interval=1d')]);
    // Whoever presses Enter now gets that one.
    expect((await get('/api/chart/AAPL')).status).toBe(200);
    expect(upstream('/v8/finance/chart/AAPL')).toHaveLength(1);
  });

  it('opens the session for the first key figures as well', async () => {
    await get('/api/search?q=aapl');
    await vi.waitFor(() => expect(upstream('getcrumb')).toHaveLength(1));
    await get('/api/search?q=msft');
    await get('/api/details/AAPL');
    expect(upstream('getcrumb')).toHaveLength(1);
  });

  it.each([
    ['BRK.B', '/chart/BRK-B'],
    ['^gspc', '/chart/%5EGSPC'],
    ['7203.t', '/chart/7203.T'],
    ['btc-usd', '/chart/BTC-USD'],
  ])('takes %s for a symbol', async (text, path) => {
    await get(`/api/search?q=${encodeURIComponent(text)}`);
    expect(upstream('/chart/')).toEqual([expect.stringContaining(path)]);
  });

  it.each(['toyota', 'microsoft', 'berkshire hathaway', 'at&t inc'])(
    'does not take %s for a symbol',
    async (text) => {
      await get(`/api/search?q=${encodeURIComponent(text)}`);
      expect(upstream('/v1/finance/search')).toHaveLength(1);
      expect(upstream('/chart/')).toEqual([]);
    },
  );

  it('does not depend on the chart', async () => {
    for (const symbol of ['NOPE', 'E500', 'EHANG', 'ECUT']) {
      expect((await get(`/api/search?q=${symbol}`)).status).toBe(200);
    }
    yahoo.refuseSessions();
    expect((await get('/api/search?q=aapl')).status).toBe(200);
  });

  it.each(['/api/search', '/api/search?q=', '/api/search?q=%20', `/api/search?q=${'x'.repeat(41)}`])(
    'rejects %s',
    async (path) => expect((await get(path)).status).toBe(400),
  );
});

describe('the built site', () => {
  it('serves the page with a policy that allows only its own inline script', async () => {
    const response = await get('/?symbol=AAPL&range=1y');
    expect(response.headers.get('content-type')).toContain('text/html');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    const policy = response.headers.get('content-security-policy');
    expect(policy).toMatch(/script-src 'self' 'sha256-[\w+/=]+';/);
    expect(policy).toContain("default-src 'none'");
    expect(await response.text()).toContain('<title>Site</title>');
  });

  it('cannot be shown inside the page of someone else', async () => {
    const policy = (await get('/')).headers.get('content-security-policy');
    expect(policy).toContain("frame-ancestors 'none'");
  });

  it('has Chrome compile scripts while they are still loading', async () => {
    const script = await (await get('/main-ABCD1234.js')).text();
    expect(script).toMatch(/^\/\/# allFunctionsCalledOnLoad\nconsole\.log/);
    expect(await (await get('/')).text()).toMatch(/^<!doctype html>/);
  });

  it('lets browsers keep hashed files forever', async () => {
    const response = await get('/main-ABCD1234.js', { 'accept-encoding': 'br' });
    expect(response.headers.get('cache-control')).toContain('immutable');
    expect(response.headers.get('content-encoding')).toBe('br');
    expect((await get('/media/note.txt')).headers.get('cache-control')).toBe('no-cache');
  });

  it.each(['/nope', '/secret.pem', '/../package.json', '/%2e%2e/package.json', '/index.html/'])(
    'answers 404 for %s',
    async (path) => expect((await get(path)).status).toBe(404),
  );

  it.each(['//', '//[', 'http://'])('refuses the address %s, which no browser would send', async (path) => {
    const log = vi.spyOn(console, 'error');
    const { port } = app.address() as AddressInfo;
    const status = await new Promise((resolve, reject) => {
      httpGet({ port, host: '127.0.0.1', path }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    expect(status).toBe(400);
    expect(log).not.toHaveBeenCalled();
  });

  it('answers HEAD without a body and refuses other methods', async () => {
    const head = await fetch(`${base}/`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(Number(head.headers.get('content-length'))).toBeGreaterThan(0);
    const post = await fetch(`${base}/api/chart/AAPL`, { method: 'POST', body: 'x' });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
  });

  it('says what to do when the site has not been built', async () => {
    const server = createServer(createApp(new Market(new YahooClient()), loadAssets(join(site, 'missing'))));
    const url = await listen(server);
    expect(await (await fetch(url)).text()).toContain('npm run build');
    close(server);
  });

  it('turns a bug into a plain 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { chart: () => Promise.reject(new TypeError('internal detail')) } as unknown as Market;
    const server = createServer(createApp(broken, new Map()));
    const response = await fetch(`${await listen(server)}/api/chart/AAPL`);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('internal detail');
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    close(server);
  });
});
