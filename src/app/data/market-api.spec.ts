import { TestBed } from '@angular/core/testing';
import type { OverviewLine } from '../../../shared/api';
import { FakeServer, chartUrl, sampleDetails, sampleOverview } from '../../testing/fake-server';
import { MarketApi, MarketError } from './market-api';

const YEAR = chartUrl('AAPL', '1y');
const DETAILS = '/api/details/AAPL';

let server: FakeServer;
let api: MarketApi;

beforeEach(() => {
  server = new FakeServer();
  server.stock();
  api = TestBed.inject(MarketApi);
});

/** Only the clock on the wall moves on, as after a computer has slept. */
function pass(seconds: number): void {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + seconds * 1000);
}

async function errorOf(promise: Promise<unknown>): Promise<MarketError> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(MarketError);
  return error as MarketError;
}

describe('MarketApi', () => {
  it('decodes the bars of a chart', async () => {
    const { quote, bars } = await api.chart('AAPL', '1y');
    expect(quote.name).toBe('Apple Inc.');
    expect(bars.time).toHaveLength(262);
    expect(bars.close.at(-1)).toBe(100 + 261);
  });

  it('escapes symbols and search texts', async () => {
    server.stock({ symbol: '^GSPC' });
    await api.chart('^GSPC', '5d');
    await api.search(' M&M ').catch(() => {});
    expect(server.requests).toEqual(['/api/chart/%5EGSPC?range=5d', '/api/search?q=m%26m']);
  });

  it('asks again only when the answer is older than half a minute', async () => {
    const first = await api.chart('AAPL', '1y');
    pass(29);
    expect(await api.chart('AAPL', '1y')).toBe(first);
    expect(server.countOf(YEAR)).toBe(1);
    pass(31);
    server.stock({ price: 274 });
    expect((await api.chart('AAPL', '1y')).quote.price).toBe(274);
    expect(server.countOf(YEAR)).toBe(2);
  });

  describe('for someone who follows the prices', () => {
    it('asks for news, however young the last answer is', async () => {
      await api.chart('AAPL', '1y');
      server.stock({ price: 274 });
      expect((await api.refreshChart('AAPL', '1y')).quote.price).toBe(274);
      // The server must not repeat what it remembers either.
      expect(server.liveRequests).toEqual([YEAR]);
      // From now on, this is the latest price for everyone.
      expect((await api.chart('AAPL', '1y')).quote.price).toBe(274);
      expect(server.countOf(YEAR)).toBe(2);
    });

    it('returns the same object when nothing has changed', async () => {
      const first = await api.chart('AAPL', '1y');
      pass(25);
      expect(await api.refreshChart('AAPL', '1y')).toBe(first);
      // It is as good as new.
      pass(25);
      expect(await api.chart('AAPL', '1y')).toBe(first);
      expect(server.countOf(YEAR)).toBe(2);
    });

    it('keeps what it knows when that fails', async () => {
      const first = await api.chart('AAPL', '1y');
      server.fail(YEAR, 'rate_limited', 503);
      expect((await errorOf(api.refreshChart('AAPL', '1y'))).code).toBe('rate_limited');
      expect(api.peekChart('AAPL', '1y')).toBe(first);
    });

    it('asks for key figures once a minute', async () => {
      const first = await api.details('AAPL');
      pass(59);
      expect(await api.refreshDetails('AAPL')).toBe(first);
      expect(server.countOf(DETAILS)).toBe(1);
      pass(2);
      server.stock({}, sampleDetails({ bid: 274 }));
      expect((await api.refreshDetails('AAPL')).bid).toBe(274);
      expect(server.liveRequests).toEqual([DETAILS]);
    });

    it('asks for news about a whole list', async () => {
      const prices: number[] = [];
      const note = (line: OverviewLine) => 'price' in line && prices.push(line.price);
      await api.overviews(['AAPL'], note);
      server.overview(sampleOverview({ price: 274 }));
      await api.overviews(['AAPL'], note, { isLive: true });
      expect(prices).toEqual([273.5, 274]);
      expect(server.liveRequests).toEqual(['/api/overview?symbols=AAPL']);
    });
  });

  it('shares one request between everyone who asks at the same time', async () => {
    api.prefetchChart('AAPL', '1y');
    const [a, b] = await Promise.all([api.chart('AAPL', '1y'), api.chart('AAPL', '1y')]);
    expect(a).toBe(b);
    expect(server.countOf(YEAR)).toBe(1);
  });

  it('can be asked what it knows without waiting, however old that is', async () => {
    expect(api.peekChart('AAPL', '1y')).toBeUndefined();
    const chart = await api.chart('AAPL', '1y');
    const details = await api.details('AAPL');
    pass(3_600);
    expect(api.peekChart('AAPL', '1y')).toBe(chart);
    expect(api.peekDetails('AAPL')).toBe(details);
    expect(details).toEqual(sampleDetails());
  });

  it('finds the same search again, whatever its case', async () => {
    server.matches('apple', [{ symbol: 'AAPL', name: 'Apple Inc.', exchange: '', type: 'EQUITY' }]);
    const matches = await api.search('apple');
    expect(api.peekSearch(' APPLE ')).toBe(matches);
  });

  it('forgets the oldest answers first', async () => {
    const symbols = Array.from({ length: 61 }, (_, i) => `S${i}`);
    for (const symbol of symbols) {
      server.answer(`/api/details/${symbol}`, sampleDetails());
      await api.details(symbol);
    }
    expect(api.peekDetails('S0')).toBeUndefined();
    expect(api.peekDetails('S1')).toBeDefined();
    expect(api.peekDetails('S60')).toBeDefined();
  });

  it('passes on what the server says about a problem', async () => {
    server.fail(YEAR, 'rate_limited', 429);
    const error = await errorOf(api.chart('AAPL', '1y'));
    expect(error.code).toBe('rate_limited');
    expect(error.message).toBe('Message for rate_limited.');
  });

  it('tries again after a failure instead of remembering it', async () => {
    server.fail(YEAR);
    await errorOf(api.chart('AAPL', '1y'));
    server.stock();
    expect((await api.chart('AAPL', '1y')).quote.symbol).toBe('AAPL');
  });

  /** Half an answer, and then this happens. */
  const breakOff = (error: Error) => () => {
    const start = new TextEncoder().encode('{"quote":');
    let isStarted = false;
    return new Response(
      new ReadableStream({
        pull(controller) {
          if (isStarted) controller.error(error);
          else controller.enqueue(start);
          isStarted = true;
        },
      }),
    );
  };

  it.each<[string, () => Response | Promise<Response>, string]>([
    ['the network is down', () => Promise.reject(new TypeError('Failed to fetch')), 'offline'],
    ['nothing arrives', () => Promise.reject(new DOMException('', 'TimeoutError')), 'timeout'],
    ['the connection breaks halfway', breakOff(new TypeError('network error')), 'offline'],
    ['the rest never arrives', breakOff(new DOMException('', 'TimeoutError')), 'timeout'],
    ['a proxy answers in HTML', () => new Response('<h1>Bad gateway</h1>', { status: 502 }), 'upstream'],
    ['a page comes back as success', () => new Response('<!doctype html>'), 'upstream'],
    ['the answer has another shape', () => Response.json({ quote: {} }), 'upstream'],
    ['the error has another shape', () => Response.json({ oops: true }, { status: 500 }), 'upstream'],
  ])('explains itself when %s', async (_, answer, code) => {
    server.use(YEAR, answer);
    const error = await errorOf(api.chart('AAPL', '1y'));
    expect(error.code).toBe(code);
    expect(error.message).toMatch(/^The server .+\.$/);
  });

  it('keeps quiet about a prefetch that fails', async () => {
    server.fail(DETAILS);
    server.fail(YEAR);
    api.prefetchChart('AAPL', '1y');
    // The one who really wants the chart gets to see the error.
    expect((await errorOf(api.chart('AAPL', '1y'))).code).toBe('upstream');
    expect(server.countOf(YEAR)).toBe(1);
  });

  describe('with a request that index.html has already sent', () => {
    const send = async (url: string) => {
      const response = await fetch(url);
      return { ok: response.ok, text: await response.text() };
    };
    /** The application starts after the answer has come. */
    const startLate = async (url: string) => {
      const answer = send(url);
      window.earlyChart = { url, answer, arrived: await answer };
      TestBed.resetTestingModule();
      api = TestBed.inject(MarketApi);
    };
    afterEach(() => delete window.earlyChart);

    it('knows the prices from the start when they were faster', async () => {
      await startLate(YEAR);
      expect(api.peekChart('AAPL', '1y')?.quote.symbol).toBe('AAPL');
      expect(window.earlyChart).toBeUndefined();
      await api.chart('AAPL', '1y');
      expect(server.countOf(YEAR)).toBe(1);
    });

    it('explains a failure that was faster, without asking again', async () => {
      server.fail(YEAR, 'not_found', 404);
      await startLate(YEAR);
      expect(api.peekChart('AAPL', '1y')).toBeUndefined();
      expect((await errorOf(api.chart('AAPL', '1y'))).code).toBe('not_found');
      expect(server.countOf(YEAR)).toBe(1);
    });

    it('uses its answer, but only once', async () => {
      window.earlyChart = { url: YEAR, answer: send(YEAR) };
      expect((await api.chart('AAPL', '1y')).quote.symbol).toBe('AAPL');
      expect(server.countOf(YEAR)).toBe(1);
      expect(window.earlyChart).toBeUndefined();
      pass(31);
      await api.chart('AAPL', '1y');
      expect(server.countOf(YEAR)).toBe(2);
    });

    it('ignores the answer to a different question', async () => {
      window.earlyChart = { url: chartUrl('MSFT', '1y'), answer: Promise.reject(new Error()) };
      window.earlyChart.answer.catch(() => {});
      expect((await api.chart('AAPL', '1y')).quote.symbol).toBe('AAPL');
    });

    it('reports its failure like any other', async () => {
      server.fail(YEAR, 'not_found', 404);
      window.earlyChart = { url: YEAR, answer: send(YEAR) };
      expect((await errorOf(api.chart('AAPL', '1y'))).code).toBe('not_found');
    });

    describe('for a list', () => {
      const LIST = '/api/overview?symbols=AAPL%2C%5EGSPC';
      const ask = async (symbols: readonly string[]) => {
        const lines: string[] = [];
        await api.overviews(symbols, ({ symbol }) => lines.push(symbol));
        return lines;
      };

      it('uses its answer, but only once', async () => {
        window.earlyList = { url: LIST, answer: fetch(LIST) };
        expect(await ask(['AAPL', '^GSPC'])).toEqual(['AAPL', '^GSPC']);
        expect(server.countOf(LIST)).toBe(1);
        expect(await ask(['AAPL', '^GSPC'])).toEqual(['AAPL', '^GSPC']);
        expect(server.countOf(LIST)).toBe(2);
      });

      it('forgets the answer for a different list', async () => {
        window.earlyList = { url: LIST, answer: fetch(LIST) };
        expect(await ask(['MSFT'])).toEqual(['MSFT']);
        expect(window.earlyList).toBeUndefined();
      });
    });
  });
});
