import { TestBed } from '@angular/core/testing';
import { FakeServer, chartUrl, sampleDetails, sampleQuote, settle } from '../../testing/fake-server';
import { at, barsAt, tradingMinutes, weekdays } from '../../testing/sample-bars';
import { encodeBars } from '../../../shared/bars';
import { QuoteStore } from './quote-store';

const APPLE = sampleQuote();
const MICROSOFT = sampleQuote({ symbol: 'MSFT', name: 'Microsoft Corporation', price: 486.2 });

let server: FakeServer;
let store: QuoteStore;

beforeEach(() => {
  history.replaceState(null, '', '/');
  server = new FakeServer();
  server.stock(APPLE);
  server.stock(MICROSOFT);
  store = TestBed.inject(QuoteStore);
});

function shownSymbols() {
  return {
    asked: store.lookup()?.symbol,
    quote: store.quote()?.symbol,
    chart: store.chart()?.lookup.symbol,
  };
}

function firstDate(): string {
  return new Date(store.chart()!.data.time[0] * 1000).toISOString().slice(0, 10);
}

/** Only the clock on the wall moves on, as after a computer has slept. */
function pass(seconds: number): void {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + seconds * 1000);
}

describe('QuoteStore', () => {
  describe('looking up a symbol', () => {
    it('shows quote, chart and details', async () => {
      store.lookUp(' aapl ');
      expect(store.lookup()).toEqual({ symbol: 'AAPL', frame: '1y' });
      expect(store.isLoading()).toBe(true);
      expect(store.quote()).toBeNull();

      await settle();
      expect(store.isLoading()).toBe(false);
      expect(store.quote()).toEqual(APPLE);
      expect(store.details()).toEqual({ state: 'ready', value: sampleDetails() });
      const { data, view } = store.chart()!;
      expect(data.intraday).toBe(false);
      expect(view.to).toBe(data.time.length);
      expect(new Date(data.time[view.from] * 1000).toISOString()).toMatch(/^2025-12-23/);
    });

    it('also shows everything when the stock goes by a new symbol', async () => {
      const meta = sampleQuote({ symbol: 'META', name: 'Meta Platforms, Inc.' });
      server.stock(meta);
      for (const range of ['1y', 'max'] as const) server.alias(chartUrl('FB', range), chartUrl('META', range));
      server.alias('/api/details/FB', '/api/details/META');
      const release = server.hold('/api/details/FB');
      store.lookUp('FB');
      await settle();
      expect(store.quote()).toEqual(meta);
      expect(store.details()).toEqual({ state: 'loading' });
      release();
      await settle();
      expect(store.details()).toEqual({ state: 'ready', value: sampleDetails() });
    });

    it('does nothing for an empty text', () => {
      store.lookUp('   ');
      expect(store.lookup()).toBeNull();
      expect(server.requests).toEqual([]);
    });

    it('draws the year first and adds the rest of the history behind it', async () => {
      const release = server.hold(chartUrl('AAPL', 'max'));
      store.lookUp('AAPL');
      await settle();
      const year = store.chart()!;
      expect(firstDate()).toBe('2025-12-23');
      expect(store.isLoading()).toBe(false);

      release();
      await settle();
      expect(firstDate()).toBe('2016-01-04');
      // The chart recognises by this that it only got longer, and stays where it is.
      expect(store.chart()!.lookup).toBe(year.lookup);
    });

    it('is content with a year when the rest of the history fails', async () => {
      server.fail(chartUrl('AAPL', 'max'));
      store.lookUp('AAPL');
      await settle();
      expect(firstDate()).toBe('2025-12-23');
      expect(store.chartError()).toBeNull();
      expect(store.error()).toBeNull();
    });

    it('keeps the previous stock complete until the next one is', async () => {
      store.lookUp('AAPL');
      await settle();
      const release = server.hold(chartUrl('MSFT', '1y'));
      store.lookUp('MSFT');
      await settle();
      expect(shownSymbols()).toEqual({ asked: 'MSFT', quote: 'AAPL', chart: 'AAPL' });
      expect(store.isLoading()).toBe(true);

      release();
      await settle();
      expect(shownSymbols()).toEqual({ asked: 'MSFT', quote: 'MSFT', chart: 'MSFT' });
    });

    it('shows a stock from memory in the same task, before any answer', async () => {
      store.lookUp('AAPL');
      await settle();
      store.lookUp('MSFT');
      await settle();
      store.lookUp('AAPL');
      expect(shownSymbols()).toEqual({ asked: 'AAPL', quote: 'AAPL', chart: 'AAPL' });
      expect(store.details().state).toBe('ready');
      expect(firstDate()).toBe('2016-01-04');
      expect(store.isLoading()).toBe(false);
    });

    it('replaces what came from memory when newer prices arrive', async () => {
      store.lookUp('AAPL');
      await settle();
      server.stock({ ...APPLE, price: 280 });
      pass(60);
      store.lookUp('AAPL');
      expect(store.quote()!.price).toBe(273.5);
      await settle();
      expect(store.quote()!.price).toBe(280);
    });

    it('does not touch the chart when nothing new arrived', async () => {
      store.lookUp('AAPL');
      await settle();
      store.lookUp('AAPL');
      const chart = store.chart();
      await settle();
      expect(store.chart()).toBe(chart);
    });

    it('measures the time until the chart is there', async () => {
      performance.clearMeasures('lookup');
      store.lookUp('AAPL');
      expect(store.answeredIn()).toBeNull();
      await settle();
      // The browser's profiler shows the same number.
      const [measure] = performance.getEntriesByName('lookup');
      expect(measure.duration).toBeGreaterThan(0);
      expect(store.answeredIn()).toBe(measure.duration);
    });
  });

  describe('when answers overtake each other', () => {
    it('shows the last stock asked for, whichever answer comes first', async () => {
      const releaseApple = server.hold(chartUrl('AAPL', '1y'));
      store.lookUp('AAPL');
      store.lookUp('MSFT');
      await settle();
      expect(shownSymbols()).toEqual({ asked: 'MSFT', quote: 'MSFT', chart: 'MSFT' });

      releaseApple();
      await settle();
      expect(shownSymbols()).toEqual({ asked: 'MSFT', quote: 'MSFT', chart: 'MSFT' });
    });

    it('does not show the error of a stock that nobody waits for any more', async () => {
      server.fail(chartUrl('AAPL', '1y'));
      const releaseApple = server.hold(chartUrl('AAPL', '1y'));
      store.lookUp('AAPL');
      store.lookUp('MSFT');
      releaseApple();
      await settle();
      expect(store.error()).toBeNull();
      expect(store.quote()!.symbol).toBe('MSFT');
    });

    it('does not put the details of one stock below the price of another', async () => {
      const release = server.hold('/api/details/AAPL');
      store.lookUp('AAPL');
      await settle();
      expect(store.details()).toEqual({ state: 'loading' });
      server.fail('/api/details/MSFT');
      store.lookUp('MSFT');
      await settle();
      release();
      await settle();
      expect(store.details()).toEqual({ state: 'failed' });
    });
  });

  describe('changing the time frame', () => {
    it('cuts daily views from the bars that are already there', async () => {
      store.lookUp('AAPL');
      await settle();
      const requests = server.requests.length;
      for (const frame of ['6m', 'ytd', '5y', 'max', '1y'] as const) {
        store.changeFrame(frame);
        expect(store.chart()!.lookup.frame).toBe(frame);
        await settle();
      }
      expect(server.requests).toHaveLength(requests);
    });

    it('counts from the same day in all daily views, also before the history is there', async () => {
      const release = server.hold(chartUrl('AAPL', 'max'));
      const anchor = () => {
        const { data } = store.chart()!;
        return data.bars.time[data.anchor];
      };
      store.lookUp('AAPL');
      await settle();
      expect(store.chart()!.data.anchor).toBe(0);
      expect(anchor()).toBe(at('2025-12-23'));
      release();
      await settle();
      expect(store.chart()!.data.anchor).toBeGreaterThan(1_000);
      for (const frame of ['1y', '6m', '5y', 'max'] as const) {
        store.changeFrame(frame);
        expect(anchor()).toBe(at('2025-12-23'));
      }
      store.changeFrame('1d');
      await settle();
      expect(store.chart()!.data.anchor).toBe(0);
    });

    it('loads intraday bars and compares a day with the close before', async () => {
      store.lookUp('AAPL');
      await settle();
      store.changeFrame('1d');
      await settle();
      const { data } = store.chart()!;
      expect(data.intraday).toBe(true);
      expect(data.reference).toBe(270);
      expect(data.time[0]).toBe(at('2026-12-23 09:30'));
      store.changeFrame('5d');
      await settle();
      expect(store.chart()!.data.reference).toBeNull();
    });

    it('knows where the year begins, only in the year to date', async () => {
      store.lookUp('AAPL');
      await settle();
      expect(store.chart()!.data.yearStart).toBeNull();
      store.changeFrame('ytd');
      const { data, view } = store.chart()!;
      expect(data.bars.time[data.yearStart!]).toBe(at('2026-01-01'));
      expect(view).toEqual({ from: data.yearStart, to: data.bars.time.length });
      expect(data.reference).toBeNull();
    });

    it('shows no day of the old year when a new one has just begun', async () => {
      const quote = sampleQuote({ time: at('2027-01-04 16:00') });
      server.chart(quote, '1y', barsAt(weekdays('2026-01-05', '2027-01-04')));
      server.chart(quote, 'max', barsAt(weekdays('2016-01-04', '2027-01-04')));
      store.lookUp('AAPL');
      await settle();
      store.changeFrame('ytd');
      const { data, view } = store.chart()!;
      expect(data.bars.time[view.from]).toBe(at('2027-01-01'));
      expect(data.bars.time.at(-1)).toBe(at('2027-01-04'));
      expect(view.to - view.from).toBe(8);
      expect(view.to).toBe(data.time.length);
    });

    it('compares the latest day with the same price as the headline', async () => {
      const base = async () => {
        await settle();
        return store.chart()!.data.previousClose;
      };
      store.lookUp('AAPL');
      expect(await base()).toBe(270);
      store.changeFrame('max');
      expect(await base()).toBe(270);
      // The bars of a day are compared with each other.
      store.changeFrame('1d');
      expect(await base()).toBeNull();

      // The day of the price is not there yet, so the last bar belongs to another one.
      server.chart(sampleQuote({ symbol: 'LATE' }), '1y', barsAt(weekdays('2026-12-01', '2026-12-22')));
      store.lookUp('LATE', '1y');
      expect(await base()).toBeNull();
    });

    it('takes bars of whole days for what they are, because funds have no others', async () => {
      server.chart(sampleQuote(), '5d', barsAt(weekdays('2026-12-17', '2026-12-23')));
      store.lookUp('AAPL', '5d');
      await settle();
      expect(store.chart()!.data.intraday).toBe(false);
    });

    it('keeps the time frame for the next stock', async () => {
      store.lookUp('AAPL', '5d');
      await settle();
      store.lookUp('MSFT');
      expect(store.lookup()).toEqual({ symbol: 'MSFT', frame: '5d' });
    });

    it('fetches a time frame ahead of the click', async () => {
      store.lookUp('AAPL');
      await settle();
      store.prefetchFrame('5d');
      await settle();
      store.changeFrame('5d');
      expect(store.chart()!.lookup.frame).toBe('5d');
      expect(server.countOf(chartUrl('AAPL', '5d'))).toBe(1);
    });

    it('explains a missing time frame without hiding the stock', async () => {
      server.fail(chartUrl('AAPL', '1d'), 'not_found', 404);
      store.lookUp('AAPL');
      await settle();
      store.changeFrame('1d');
      await settle();
      expect(store.chartError()!.code).toBe('not_found');
      expect(store.error()).toBeNull();
      expect(store.quote()).toEqual(APPLE);
      expect(store.chart()).toBeNull();
      expect(store.isLoading()).toBe(false);

      store.changeFrame('1y');
      expect(store.chartError()).toBeNull();
      expect(store.chart()!.lookup.frame).toBe('1y');
    });

    it('also does that when the page was opened with it', async () => {
      server.fail(chartUrl('AAPL', '1d'), 'not_found', 404);
      history.replaceState(null, '', '/?symbol=AAPL&range=1d');
      store.openLocation();
      await settle();
      expect(store.quote()).toEqual(APPLE);
      expect(store.details().state).toBe('ready');
      expect(store.chartError()!.code).toBe('not_found');
    });
  });

  describe('dividends and splits', () => {
    const dayOf = (date: string) => at(date) / 86_400;
    const dividends = (...dates: string[]) => dates.map((date, i): [number, number] => [dayOf(date), i + 1]);
    /** What is in the chart, by the time of its bar. */
    const shown = () => {
      const { events, bars } = store.chart()!.data;
      return events.map(({ index, dividend, split }) => {
        const time = new Date(bars.time[index] * 1_000).toISOString().slice(0, 16);
        return [time, dividend ?? split];
      });
    };

    beforeEach(() => {
      const year = barsAt(weekdays('2025-12-23', '2026-12-23'));
      const history = barsAt(weekdays('2019-12-23', '2026-12-22'));
      const week = barsAt(tradingMinutes(['2026-12-22', '2026-12-23'], 5));
      const newest = { dividends: dividends('2026-08-10', '2026-12-23'), splits: [] };
      server.chart(sampleQuote(), '1y', year, undefined, newest);
      server.chart(sampleQuote(), 'max', history, undefined, {
        // This was asked for some time ago.
        dividends: dividends('2020-02-07', '2026-08-10'),
        splits: [[dayOf('2020-08-31'), '4:1']],
      });
      server.chart(sampleQuote(), '5d', week, undefined, {
        dividends: dividends('2026-12-23'),
        splits: [],
      });
    });

    it('are there for the whole history, and up to date', async () => {
      const release = server.hold(chartUrl('AAPL', 'max'));
      store.lookUp('AAPL');
      await settle();
      const recent = [
        ['2026-08-10T00:00', 1],
        ['2026-12-23T00:00', 2],
      ];
      expect(shown()).toEqual(recent);
      release();
      await settle();
      expect(shown()).toEqual([['2020-02-07T00:00', 1], ['2020-08-31T00:00', '4:1'], ...recent]);
      expect(store.chart()!.data.currency).toBe('USD');
    });

    it('are at the first price of their day in a chart of some days', async () => {
      store.lookUp('AAPL', '5d');
      await settle();
      expect(shown()).toEqual([['2026-12-23T09:30', 1]]);
    });

    it('are not there for others, or when there are several stocks in the chart', async () => {
      store.lookUp('MSFT');
      await settle();
      expect(store.chart()!.data.events).toEqual([]);
      store.lookUp('AAPL');
      await settle();
      expect(store.chart()!.data.events).toHaveLength(4);
      store.compareWith('MSFT');
      expect(store.chart()!.data.events).toEqual([]);
      store.stopComparing('MSFT');
      expect(store.chart()!.data.events).toHaveLength(4);
    });

    it('have room in the chart of everything that can have them, from the first picture on', async () => {
      const release = server.hold(chartUrl('TSLA', 'max'));
      for (const [symbol, type, expected] of [
        ['TSLA', 'EQUITY', true],
        ['SPY', 'ETF', true],
        ['VFIAX', 'MUTUALFUND', true],
        ['^GSPC', 'INDEX', false],
        ['BTC-USD', 'CRYPTOCURRENCY', false],
        ['EURUSD=X', 'CURRENCY', false],
        ['CL=F', 'FUTURE', false],
      ] as const) {
        server.stock({ symbol, type });
        store.lookUp(symbol);
        await settle();
        expect([symbol, store.chart()!.data.canHaveEvents]).toEqual([symbol, expected]);
      }
      release();
      store.lookUp('TSLA');
      await settle();
      store.compareWith('SPY');
      expect(store.chart()!.data.canHaveEvents).toBe(false);
    });

    it('appear on their day while the page is open', async () => {
      store.lookUp('MSFT');
      await settle();
      const events = { dividends: dividends('2026-12-23'), splits: [] };
      const quote = sampleQuote({ symbol: 'MSFT', time: APPLE.time + 15 });
      server.chart(quote, '1y', barsAt(weekdays('2025-12-23', '2026-12-23')), undefined, events);
      await store.refresh({ withClosed: true });
      expect(shown()).toEqual([['2026-12-23T00:00', 1]]);
    });
  });

  describe('when something fails', () => {
    it('offers other symbols instead of an unknown one', async () => {
      const apple = { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NasdaqGS', type: 'EQUITY' };
      server.matches('apple', [apple]);
      store.lookUp('AAPL');
      await settle();
      store.lookUp('APPLE');
      await settle();
      expect(store.error()!.code).toBe('not_found');
      expect(store.alternatives()).toEqual([apple]);
      expect(shownSymbols()).toEqual({ asked: 'APPLE', quote: undefined, chart: undefined });
      expect(store.isLoading()).toBe(false);
    });

    it.each(['<script>', '../../etc', 'A B'])('does not even ask for %j', async (text) => {
      store.lookUp(text);
      expect(store.error()!.code).toBe('not_found');
      await settle();
      expect(server.requests.filter((url) => !url.startsWith('/api/search'))).toEqual([]);
    });

    it('does not search for alternatives when only the server has a problem', async () => {
      server.fail(chartUrl('AAPL', '1y'));
      store.lookUp('AAPL');
      await settle();
      expect(store.error()!.code).toBe('upstream');
      expect(server.requests.some((url) => url.startsWith('/api/search'))).toBe(false);
    });

    it('recovers with a retry', async () => {
      server.fail(chartUrl('AAPL', '1y'));
      store.lookUp('AAPL');
      await settle();
      server.stock(APPLE);
      store.retry();
      expect(store.error()).toBeNull();
      expect(store.isLoading()).toBe(true);
      await settle();
      expect(store.quote()).toEqual(APPLE);
      expect(store.details().state).toBe('ready');
    });

    it('keeps older prices when a refresh fails', async () => {
      store.lookUp('AAPL');
      await settle();
      for (const range of ['1y', 'max'] as const) server.fail(chartUrl('AAPL', range));
      server.fail('/api/details/AAPL');
      pass(60);
      store.lookUp('AAPL');
      await settle();
      expect(store.error()).toBeNull();
      expect(store.chartError()).toBeNull();
      expect(shownSymbols()).toEqual({ asked: 'AAPL', quote: 'AAPL', chart: 'AAPL' });
      expect(store.details().state).toBe('ready');
    });

    it('shows the stock without its details, and gets them later', async () => {
      server.fail('/api/details/AAPL');
      store.lookUp('AAPL');
      await settle();
      expect(store.quote()).toEqual(APPLE);
      expect(store.details()).toEqual({ state: 'failed' });

      server.stock(APPLE);
      store.retryDetails();
      expect(store.details()).toEqual({ state: 'loading' });
      await settle();
      expect(store.details()).toEqual({ state: 'ready', value: sampleDetails() });
    });
  });

  describe('and the address bar', () => {
    it('starts empty without a symbol', () => {
      store.openLocation();
      expect(store.lookup()).toBeNull();
      expect(store.isLoading()).toBe(false);
      expect(server.requests).toEqual([]);
    });

    it('opens a link to a stock and a time frame', async () => {
      history.replaceState(null, '', '/?symbol=msft&range=5d');
      store.openLocation();
      await settle();
      expect(store.chart()!.lookup).toEqual({ symbol: 'MSFT', frame: '5d' });
    });

    it('gets one entry in the history per stock, not per time frame', async () => {
      const before = history.length;
      store.lookUp('AAPL');
      store.changeFrame('5d');
      store.changeFrame('max');
      expect(location.search).toBe('?symbol=AAPL&range=max');
      store.lookUp('MSFT', '1y');
      expect(location.search).toBe('?symbol=MSFT');
      expect(history.length).toBe(before + 2);
      await settle();
    });

    it('shows every new page from its top, but nothing moves for another time frame', async () => {
      store.lookUp('AAPL');
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
      await settle();
      store.lookUp('AAPL', '5y');
      expect(scrollTo).toHaveBeenCalledTimes(1);
      store.lookUp('MSFT');
      expect(scrollTo).toHaveBeenCalledTimes(2);
      store.goHome();
      expect(scrollTo).toHaveBeenCalledTimes(3);
      // After Back and Forward, the browser goes to where someone has been before.
      store.openLocation();
      expect(scrollTo).toHaveBeenCalledTimes(3);
    });

    it('leads back to the start page', async () => {
      store.lookUp('AAPL');
      await settle();
      history.replaceState(null, '', '/');
      store.openLocation();
      expect(shownSymbols()).toEqual({ asked: undefined, quote: undefined, chart: undefined });
      expect(store.details()).toEqual({ state: 'loading' });
    });
  });

  describe('following the prices', () => {
    const OPEN = {
      start: Date.UTC(2026, 11, 23, 14, 30) / 1000,
      end: Date.UTC(2026, 11, 23, 21) / 1000,
    };
    const YEAR = chartUrl('AAPL', '1y');
    /** A new price, some seconds later. */
    const trade = (symbol: string, price: number, seconds: number) =>
      server.stock(sampleQuote({ symbol, price, session: OPEN, time: APPLE.time + seconds }));
    const priceInChart = () => store.chart()!.data.bars.close.at(-1);
    const day = barsAt([at('2026-12-23 15:59')], () => ({ close: 274 }));
    const year = barsAt(weekdays('2025-12-23', '2026-12-23'));
    /** The requests that were made while something happened. */
    const requestsDuring = async (action: () => unknown) => {
      const before = server.requests.length;
      await action();
      await settle();
      return server.requests.slice(before);
    };

    beforeEach(async () => {
      vi.spyOn(Date, 'now').mockReturnValue((OPEN.end - 3_600) * 1000);
      for (const symbol of ['AAPL', 'MSFT', 'GOOG']) trade(symbol, 273.5, 0);
      store.lookUp('AAPL');
      await settle();
    });

    it('brings the page up to date with a single request, and leaves the chart where it is', async () => {
      const { lookup } = store.chart()!;
      trade('AAPL', 274, 15);
      expect(await requestsDuring(() => store.refresh())).toEqual([YEAR]);
      expect(server.liveRequests).toEqual([YEAR]);
      expect(store.quote()!.price).toBe(274);
      // Nobody has asked for this one.
      expect(store.askedQuote()!.price).toBe(273.5);
      expect(store.chart()!.lookup).toBe(lookup);
      expect(store.isLoading()).toBe(false);
      expect(server.countOf(chartUrl('AAPL', 'max'))).toBe(1);
    });

    it.each(['6m', '5y', 'max'] as const)('never loads the whole history again for %s', async (frame) => {
      store.changeFrame(frame);
      await settle();
      trade('AAPL', 274, 15);
      expect(await requestsDuring(() => store.refresh())).toEqual([YEAR]);
      expect(store.quote()!.price).toBe(274);
    });

    it('takes the headline from the same answer as the chart', async () => {
      store.changeFrame('1d');
      await settle();
      const day = barsAt([at('2026-12-23 15:58'), at('2026-12-23 15:59')], (i) => ({ close: 274 + i }));
      server.chart(sampleQuote({ price: 275, session: OPEN, time: APPLE.time + 15 }), '1d', day);
      expect(await requestsDuring(() => store.refresh())).toEqual([chartUrl('AAPL', '1d')]);
      expect([store.quote()!.price, priceInChart()]).toEqual([275, 275]);
    });

    // Yahoo's answers for the same moment can be some seconds apart, and the server remembers old ones.
    it.each([
      [-8, 274],
      [8, 275],
      [300, 275],
    ])('never contradicts its chart when the year is %d seconds newer', async (seconds, latest) => {
      const publish = (price: number, seconds: number, ...rest: ['1d' | '1y', typeof day]) => {
        const time = APPLE.time + seconds;
        server.chart(sampleQuote({ symbol: 'MSFT', price, session: OPEN, time }), ...rest);
      };
      publish(274, 0, '1d', day);
      publish(275, seconds, '1y', year);
      const requests = await requestsDuring(() => store.lookUp('MSFT', '1d'));
      const both = [chartUrl('MSFT', '1y'), chartUrl('MSFT', '1d')];
      expect(requests).toEqual(expect.arrayContaining(both));
      expect([store.quote()!.price, priceInChart()]).toEqual([latest, latest]);
    });

    it.each([
      ['1y', '1d'],
      ['1d', '1y'],
      ['1d', '5d'],
    ] as const)('never goes back to an older price, from %s to %s', async (frame, next) => {
      const publish = (price: number, seconds: number, dataset: '1y' | '1d' | '5d') => {
        const quote = sampleQuote({ price, session: OPEN, time: APPLE.time + seconds });
        const times = dataset === '1y' ? [...year.time] : [...day.time];
        server.chart(quote, dataset, barsAt(times, () => ({ close: price })));
      };
      store.changeFrame(next);
      store.changeFrame(frame);
      await settle();
      publish(280, 15, frame);
      await store.refresh();
      expect(store.quote()!.price).toBe(280);
      // This or the server only remembers a chart that is older than what is on the screen.
      store.changeFrame(next);
      expect(store.chart()!.lookup.frame).toBe(next);
      expect([store.quote()!.price, priceInChart()]).toEqual([280, 280]);
      expect(store.chart()!.data.bars.high.at(-1)).toBeGreaterThanOrEqual(280);
      await settle();
      expect([store.quote()!.price, priceInChart()]).toEqual([280, 280]);
      // The next price does not have to be higher.
      publish(260, 30, next);
      await store.refresh();
      expect([store.quote()!.price, priceInChart()]).toEqual([260, 260]);
    });

    it('ends a chart with the latest price, but does not change what is in memory', async () => {
      store.changeFrame('1d');
      await settle();
      const { close, high, low } = store.chart()!.data.bars;
      const before = [close, high, low].map((prices) => prices.at(-1));
      for (const [price, seconds] of [[900, 15], [1, 30]]) {
        store.changeFrame('1y');
        trade('AAPL', price, seconds);
        await store.refresh();
        store.changeFrame('1d');
        const { bars } = store.chart()!.data;
        expect(bars.close.at(-1)).toBe(price);
        expect((price === 1 ? bars.low : bars.high).at(-1)).toBe(price);
      }
      expect([close, high, low].map((prices) => prices.at(-1))).toEqual(before);
    });

    it('does not put the price of today into the chart of yesterday', async () => {
      store.changeFrame('1d');
      await settle();
      const yesterday = priceInChart();
      store.changeFrame('1y');
      trade('AAPL', 290, 20 * 3_600);
      await store.refresh();
      // The browser still remembers the last day, and that ended with another price.
      store.changeFrame('1d');
      expect([store.quote()!.price, priceInChart()]).toEqual([290, yesterday]);
    });

    it('does not mix up the prices of two stocks', async () => {
      trade('MSFT', 480, -3_600);
      store.lookUp('MSFT');
      await settle();
      expect(store.quote()!.price).toBe(480);
    });

    it('keeps the official opening price, which the minutes of a day do not know', async () => {
      const official = store.quote()!.open;
      const minutes = { symbol: 'AAPL=X', price: 274, open: 270.12, session: OPEN };
      const publish = (time: number) =>
        server.answer(chartUrl('AAPL', '1d'), {
          quote: sampleQuote({ ...minutes, time }),
          bars: encodeBars(day, 60, 100),
        });
      publish(APPLE.time + 15);
      store.changeFrame('1d');
      await settle();
      expect(store.quote()).toMatchObject({ price: 274, open: official, symbol: 'AAPL' });
      // The next day has another one.
      publish(APPLE.time + 20 * 3_600);
      await store.refresh();
      expect(store.quote()!.open).toBe(270.12);
    });

    it('shows a chart that was missing before', async () => {
      server.fail(chartUrl('AAPL', '1d'));
      store.changeFrame('1d');
      await settle();
      expect(store.chartError()?.code).toBe('upstream');
      expect(await store.refresh()).toBe(false);
      expect(store.chartError()?.code).toBe('upstream');
      trade('AAPL', 274, 15);
      expect(await store.refresh()).toBe(true);
      expect(store.chartError()).toBeNull();
      expect(store.chart()!.lookup.frame).toBe('1d');
    });

    it('changes nothing when there is nothing new', async () => {
      const before = [store.quote(), store.chart(), store.details()];
      expect(await store.refresh()).toBe(true);
      await settle();
      expect([store.quote(), store.chart(), store.details()]).toEqual(before);
      expect(store.quote()).toBe(before[0]);
      expect(store.chart()).toBe(before[1]);
      expect(store.details()).toBe(before[2]);
    });

    it('keeps everything when that fails, and says so', async () => {
      const before = [store.quote(), store.chart()];
      server.fail(YEAR);
      expect(await store.refresh()).toBe(false);
      expect(store.error()).toBeNull();
      expect(store.chartError()).toBeNull();
      expect([store.quote(), store.chart()]).toEqual(before);
    });

    it('does not get in the way of the next stock', async () => {
      trade('AAPL', 274, 15);
      const release = server.hold(YEAR);
      const isDone = store.refresh();
      store.lookUp('MSFT');
      release();
      await isDone;
      expect(store.quote()!.price).toBe(273.5);
      await settle();
      expect(shownSymbols()).toEqual({ asked: 'MSFT', quote: 'MSFT', chart: 'MSFT' });
    });

    it('has nothing to do on the start page, for an unknown symbol, or before the first answer', async () => {
      const release = server.hold(chartUrl('GOOG', '1y'));
      store.lookUp('GOOG');
      expect(await requestsDuring(() => store.refresh())).toEqual([]);
      release();
      store.lookUp('NOPE');
      await settle();
      expect(await requestsDuring(() => store.refresh())).toEqual([]);
      store.goHome();
      expect(await requestsDuring(() => store.refresh())).toEqual([]);
      expect(store.sessions()).toEqual([]);
    });

    it('brings key figures up to date once a minute', async () => {
      server.stock(sampleQuote({ session: OPEN }), sampleDetails({ bid: 280 }));
      expect(await requestsDuring(() => store.refresh())).not.toContain('/api/details/AAPL');
      pass(61);
      expect(await requestsDuring(() => store.refresh())).toContain('/api/details/AAPL');
      expect(store.details()).toMatchObject({ state: 'ready', value: { bid: 280 } });
    });

    it('includes the stocks that are compared, but not those of closed exchanges', async () => {
      const closed = { start: OPEN.start - 86_400, end: OPEN.start - 60_000 };
      server.stock(sampleQuote({ symbol: 'GOOG', session: closed }));
      store.compareWith('MSFT');
      store.compareWith('GOOG');
      await settle();
      // Without new bars of the first stock, there is nothing to compare with.
      expect(store.sessions()).toEqual([OPEN]);
      const before = store.chart()!.data.compared[0].close!.at(-1);

      const bars = barsAt(weekdays('2025-12-23', '2026-12-23'), (i) => ({ close: 200 + i }));
      server.chart(sampleQuote({ symbol: 'MSFT', session: OPEN, time: APPLE.time + 15 }), '1y', bars);
      const requests = await requestsDuring(() => store.refresh());
      expect(requests).toEqual([YEAR, chartUrl('MSFT', '1y')]);
      expect(store.chart()!.data.compared[0].close!.at(-1)).toBe(before! + 100);
    });

    it('looks at everything now and then, because a new day may have begun', async () => {
      store.compareWith('MSFT');
      await settle();
      pass(24 * 3_600);
      expect(await requestsDuring(() => store.refresh())).toEqual([]);
      const requests = await requestsDuring(() => store.refresh({ withClosed: true }));
      expect(requests).toEqual(expect.arrayContaining([YEAR, chartUrl('MSFT', '1y')]));
    });
  });

  it('reserves room for the rest of a running day', async () => {
    const start = Date.now() / 1000 - 3_600;
    const quote = { ...APPLE, session: { start, end: start + 390 * 60 } };
    server.chart(quote, '1y', barsAt(weekdays('2025-12-23', '2026-12-23')));
    server.chart(quote, '1d', barsAt(tradingMinutes(['2026-12-23'], 5)));
    store.lookUp('AAPL', '1d');
    await settle();
    const { data, view } = store.chart()!;
    expect(data.time.length).toBeGreaterThan(data.bars.time.length);
    expect(view).toEqual({ from: 0, to: data.time.length });
  });
});
