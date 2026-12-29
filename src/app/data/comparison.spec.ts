import { TestBed } from '@angular/core/testing';
import type { Quote } from '../../../shared/api';
import { FakeServer, chartUrl, sampleQuote, settle } from '../../testing/fake-server';
import { at, barsAt, tradingMinutes, weekdays } from '../../testing/sample-bars';
import { QuoteStore } from './quote-store';

const HOUR = 3_600;
const DAY = 24 * HOUR;
const quoteOf = (symbol: string, quote: Partial<Quote> = {}) => sampleQuote({ symbol, name: `${symbol} Inc.`, ...quote });

let server: FakeServer;
let store: QuoteStore;

beforeEach(async () => {
  history.replaceState(null, '', '/');
  server = new FakeServer();
  for (const symbol of ['AAPL', 'MSFT', 'GOOG', 'SPY', 'NVDA']) server.stock(quoteOf(symbol));
  store = TestBed.inject(QuoteStore);
  store.lookUp('AAPL');
  await settle();
});

const compared = () => store.chart()!.data.compared;
const line = (symbol: string) => compared().find((line) => line.symbol === symbol)!;
const colors = () => Object.fromEntries(compared().map(({ symbol, color }) => [symbol, color]));
const address = () => decodeURIComponent(location.search);

describe('comparing stocks', () => {
  it('adds a line with a price for every bar, and remembers it in the address', async () => {
    const before = store.chart()!;
    store.compareWith(' msft ');
    expect(address()).toBe('?symbol=AAPL&compare=MSFT');
    expect(line('MSFT').close).toBeNull();

    await settle();
    const { data, lookup } = store.chart()!;
    expect([...line('MSFT').close!]).toEqual([...data.bars.close]);
    // Nothing else has changed. By the same lookup, the chart knows that it can stay where it is.
    expect(lookup).toBe(before.lookup);
    expect(data.bars).toBe(before.data.bars);
  });

  it('shows a stock from memory in the same task', async () => {
    store.lookUp('MSFT');
    await settle();
    store.lookUp('AAPL');
    store.compareWith('MSFT');
    expect(line('MSFT').close!.at(-1)).toBe(store.chart()!.data.bars.close.at(-1));
    await settle();
    expect(server.countOf(chartUrl('MSFT', '1y'))).toBe(1);
  });

  it('makes nobody wait for it', async () => {
    const release = server.hold(chartUrl('MSFT', '1y'));
    history.replaceState(null, '', '/?symbol=GOOG&compare=MSFT');
    store.openLocation();
    await settle();
    expect(store.isLoading()).toBe(false);
    expect(store.chart()!.lookup.symbol).toBe('GOOG');
    expect(line('MSFT').close).toBeNull();
    release();
    await settle();
    expect(line('MSFT').close).not.toBeNull();
  });

  it('ignores what makes no sense', async () => {
    for (const text of ['', '  ', 'AAPL', 'aapl']) store.compareWith(text);
    expect(compared()).toEqual([]);
    store.compareWith('MSFT');
    store.compareWith('msft');
    expect(store.comparison.symbols()).toEqual(['MSFT']);
    expect(address()).toBe('?symbol=AAPL&compare=MSFT');
  });

  it.each([
    ['msft goog', ['MSFT', 'GOOG']],
    [' MSFT,GOOG, msft ', ['MSFT', 'GOOG']],
    ['aapl msft', ['MSFT']],
    ['msft & goog', ['MSFT', 'GOOG']],
    ['msft goog spy nvda', ['MSFT', 'GOOG', 'SPY']],
  ])('reads %j like the same text in a link', async (text, symbols) => {
    store.compareWith(text);
    await settle();
    expect(compared().map(({ symbol }) => symbol)).toEqual(symbols);
    expect(compared().every(({ close }) => close !== null)).toBe(true);
    expect(address()).toBe(`?symbol=AAPL&compare=${symbols.join('+')}`);

    store.openLocation();
    expect(store.comparison.symbols()).toEqual(symbols);
    for (const symbol of symbols) expect(server.countOf(chartUrl(symbol, '1y'))).toBe(1);
  });

  it('has room for three others', () => {
    for (const symbol of ['MSFT', 'GOOG', 'SPY', 'NVDA']) store.compareWith(symbol);
    expect(store.comparison.symbols()).toEqual(['MSFT', 'GOOG', 'SPY']);
    expect(store.comparison.isFull()).toBe(true);
    expect(address()).toBe('?symbol=AAPL&compare=MSFT+GOOG+SPY');
  });

  it('never changes the colour of a stock when others come and go', () => {
    for (const symbol of ['MSFT', 'GOOG', 'SPY']) store.compareWith(symbol);
    expect(colors()).toEqual({ MSFT: 1, GOOG: 2, SPY: 3 });
    store.stopComparing('MSFT');
    expect(colors()).toEqual({ GOOG: 2, SPY: 3 });
    expect(address()).toBe('?symbol=AAPL&compare=GOOG+SPY');
    store.compareWith('NVDA');
    expect(colors()).toEqual({ GOOG: 2, SPY: 3, NVDA: 1 });
  });

  it('is over when the last one is gone', () => {
    const before = store.chart();
    store.compareWith('MSFT');
    store.stopComparing('MSFT');
    expect(store.chart()).toBe(before);
    expect(address()).toBe('?symbol=AAPL');
  });

  it('goes on in another time frame, but not with another stock', async () => {
    store.compareWith('MSFT');
    store.changeFrame('5d');
    await settle();
    expect(address()).toBe('?symbol=AAPL&compare=MSFT&range=5d');
    expect(line('MSFT').close).toHaveLength(store.chart()!.data.bars.close.length);

    store.lookUp('GOOG');
    await settle();
    expect(address()).toBe('?symbol=GOOG&range=5d');
    expect(compared()).toEqual([]);
  });

  it('opens from a link, and follows Back and Forward', async () => {
    history.replaceState(null, '', '/?symbol=GOOG&compare=SPY+GOOG+MSFT+SPY&range=5d');
    store.openLocation();
    await settle();
    expect(colors()).toEqual({ SPY: 1, MSFT: 2 });
    history.replaceState(null, '', '/?symbol=GOOG&compare=MSFT+NVDA&range=5d');
    store.openLocation();
    await settle();
    expect(colors()).toEqual({ MSFT: 2, NVDA: 1 });
    history.replaceState(null, '', '/');
    store.openLocation();
    expect(store.comparison.symbols()).toEqual([]);
  });

  it('gets the prices ready before someone asks for them', async () => {
    store.compareWith('MSFT');
    store.prefetchCompared('GOOG');
    store.prefetchFrame('5d');
    await settle();
    for (const [symbol, dataset] of [['GOOG', '1y'], ['AAPL', '5d'], ['MSFT', '5d']] as const) {
      expect(server.countOf(chartUrl(symbol, dataset))).toBe(1);
    }
  });
});

describe('when there are no prices for another stock', () => {
  it('says so, and leaves the others alone', async () => {
    server.fail(chartUrl('SPY', '1y'), 'upstream', 502);
    for (const symbol of ['NOPE', 'SPY', 'MSFT']) store.compareWith(symbol);
    await settle();
    expect(line('NOPE')).toMatchObject({ close: null, problem: 'no prices' });
    expect(line('SPY')).toMatchObject({ close: null, problem: 'failed' });
    expect(line('MSFT')).toMatchObject({ problem: null });
    expect(store.error()).toBeNull();
    expect(store.chartError()).toBeNull();
  });

  it('tries again with the next time frame', async () => {
    server.fail(chartUrl('MSFT', '1y'));
    store.compareWith('MSFT');
    await settle();
    store.changeFrame('5d');
    expect(line('MSFT').problem).toBeNull();
    await settle();
    expect(line('MSFT').close).not.toBeNull();
  });

  it('does not blame a new time frame for a late error of the old one', async () => {
    server.fail(chartUrl('MSFT', '1y'));
    const releaseError = server.hold(chartUrl('MSFT', '1y'));
    const release = server.hold(chartUrl('MSFT', '5d'));
    store.compareWith('MSFT');
    store.changeFrame('5d');
    releaseError();
    await settle();
    expect(line('MSFT')).toMatchObject({ close: null, problem: null });
    release();
    await settle();
    expect(line('MSFT').close).not.toBeNull();
  });

  it('forgets a late answer for a stock that is gone', async () => {
    server.fail(chartUrl('MSFT', '1y'));
    const release = server.hold(chartUrl('MSFT', '1y'));
    store.compareWith('MSFT');
    store.stopComparing('MSFT');
    release();
    await settle();
    expect(compared()).toEqual([]);
  });

  it('is content with a year when the rest of the history fails', async () => {
    server.fail(chartUrl('MSFT', 'max'));
    store.compareWith('MSFT');
    await settle();
    // Nothing before that, although the chart itself goes further back.
    const { close, problem } = line('MSFT');
    expect(problem).toBeNull();
    expect(close![0]).toBeNaN();
    expect(close!.at(-1)).toBeGreaterThan(0);
  });
});

describe('the period that is compared', () => {
  const minutes = tradingMinutes(['2026-12-23'], 30);
  const newYork = [[0, -5 * HOUR]] as const;
  /** Bars every half hour, whose price tells the hour in UTC. */
  const aroundTheClock = (first: string, last: string) => {
    const count = (at(last) - at(first)) / (HOUR / 2);
    const times = Array.from({ length: count }, (_, i) => at(first) + (i * HOUR) / 2);
    return barsAt(times, (i) => ({ close: 1 + (times[i] % DAY) / HOUR }));
  };

  beforeEach(() => server.chart(quoteOf('AAPL'), '1d', barsAt(minutes), newYork));

  it('goes back as far as the chart, for zooming out', async () => {
    store.compareWith('MSFT');
    await settle();
    const { data } = store.chart()!;
    expect(new Date(data.time[0] * 1000).getUTCFullYear()).toBe(2016);
    expect(line('MSFT').close![0]).toBe(data.bars.close[0]);
  });

  it('waits for the whole history before it shows five years', async () => {
    const release = server.hold(chartUrl('MSFT', 'max'));
    store.compareWith('MSFT');
    await settle();
    expect(line('MSFT').close).not.toBeNull();
    store.changeFrame('5y');
    await settle();
    // With one year of prices, the line would begin in the wrong place.
    expect(line('MSFT').close).toBeNull();
    release();
    await settle();
    expect(line('MSFT').close![0]).toBeGreaterThan(0);
  });

  it('is the same moment in every time zone', async () => {
    const day = aroundTheClock('2026-12-23', '2026-12-23 21:30');
    server.chart(quoteOf('BTC-USD', { previousClose: 5 }), '1d', day, [[0, 0]]);
    store.changeFrame('1d');
    store.compareWith('BTC-USD');
    await settle();
    // 9:30 AM in New York is 2:30 PM in UTC.
    expect(line('BTC-USD').close![0]).toBe(1 + 14.5);
    expect(line('BTC-USD').close!.at(-1)).toBe(1 + 20.5);
    expect(line('BTC-USD').reference).toBe(5);
  });

  it('ends a Tokyo day with its last price, because New York is later', async () => {
    const tokyo = tradingMinutes(['2026-12-23'], 30);
    server.chart(quoteOf('7203.T'), '1d', barsAt(tokyo), [[0, 9 * HOUR]]);
    store.changeFrame('1d');
    store.compareWith('7203.T');
    await settle();
    expect(new Set(line('7203.T').close)).toEqual(new Set([100 + tokyo.length - 1]));
    expect(line('7203.T').reference).toBe(270);
  });

  it('looks at the days before when the latest day begins too late', async () => {
    // In New York it is still Wednesday evening, and in UTC already Thursday.
    const thursday = aroundTheClock('2026-12-24', '2026-12-24 02:00');
    server.chart(quoteOf('BTC-USD'), '1d', thursday, [[0, 0]]);
    server.chart(quoteOf('BTC-USD'), '5d', aroundTheClock('2026-12-20', '2026-12-24 02:00'), [[0, 0]]);
    store.changeFrame('1d');
    store.compareWith('BTC-USD');
    await settle();
    expect(line('BTC-USD').close![0]).toBe(1 + 14.5);
    // Its previous close is from after this day, so the line has to start from its own first price.
    expect(line('BTC-USD').reference).toBeNull();
  });

  it('begins on the same day, although five days of Bitcoin include the weekend', async () => {
    server.chart(quoteOf('BTC-USD'), '5d', aroundTheClock('2026-12-19', '2026-12-23 21:30'), [[0, 0]]);
    server.chart(quoteOf('BTC-USD'), '1mo', aroundTheClock('2026-11-23', '2026-12-23 21:30'), [[0, 0]]);
    store.changeFrame('5d');
    store.compareWith('BTC-USD');
    await settle();
    // The sample stock has no offsets, so its 9:30 AM is taken for UTC.
    const { close } = line('BTC-USD');
    expect(new Date(store.chart()!.data.time[0] * 1000).toISOString()).toBe('2026-12-17T09:30:00.000Z');
    expect(close![0]).toBe(1 + 9.5);
    expect([...close!].some(Number.isNaN)).toBe(false);
  });

  it('is a day for funds, which have one price for each', async () => {
    const days = weekdays('2026-12-17', '2026-12-23');
    server.chart(quoteOf('VFIAX', { type: 'MUTUALFUND' }), '5d', barsAt(days));
    store.changeFrame('5d');
    store.compareWith('VFIAX');
    await settle();
    const perDay = store.chart()!.data.bars.close.length / 5;
    expect(line('VFIAX').close![perDay - 1]).toBe(100);
    expect(line('VFIAX').close![perDay]).toBe(101);

    server.chart(quoteOf('VFIAX'), '1y', barsAt(weekdays('2025-12-23', '2026-12-23')));
    store.lookUp('VFIAX', '5d');
    store.compareWith('AAPL');
    await settle();
    // The other way round, a day ends with the last bar of the stock.
    const { data } = store.chart()!;
    expect(data.bars.close).toHaveLength(5);
    expect(line('AAPL').close![0]).toBe(100 + perDay - 1);
  });
});
