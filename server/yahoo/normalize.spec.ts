import { describe, expect, it } from 'vitest';
import { decodeBars } from '../../shared/bars.ts';
import { normalizeChart, normalizeDetails, normalizeSearch } from './normalize.ts';

const utc = (iso: string) => Date.parse(iso) / 1000;

/** A daily chart in Yahoo's format: Monday to Wednesday, 9:30 AM in New York. */
function yahooChart({ meta = {}, result = {}, quote = {} } = {}) {
  return {
    chart: {
      error: null,
      result: [
        {
          meta: {
            symbol: 'ACME',
            longName: 'Acme Corporation',
            fullExchangeName: 'NasdaqGS',
            currency: 'USD',
            instrumentType: 'EQUITY',
            regularMarketPrice: 12.5,
            regularMarketTime: utc('2026-12-23T21:00:00Z'),
            regularMarketDayHigh: 12.8,
            regularMarketDayLow: 11.9,
            regularMarketVolume: 5000,
            fiftyTwoWeekHigh: 20,
            fiftyTwoWeekLow: 9,
            exchangeTimezoneName: 'America/New_York',
            timezone: 'EST',
            gmtoffset: -18000,
            priceHint: 2,
            dataGranularity: '1d',
            currentTradingPeriod: {
              regular: { start: utc('2026-12-23T14:30:00Z'), end: utc('2026-12-23T21:00:00Z') },
            },
            ...meta,
          },
          timestamp: [utc('2026-12-21T14:30:00Z'), utc('2026-12-22T14:30:00Z'), utc('2026-12-23T14:30:00Z')],
          indicators: {
            quote: [
              {
                open: [10, 11, 12],
                high: [11.5, 12, 12.8],
                low: [9.5, 10.5, 11.9],
                close: [11, 11.8, 12.5],
                volume: [1000, 2000, 5000],
                ...quote,
              },
            ],
          },
          ...result,
        },
      ],
    },
  };
}

describe('normalizeChart', () => {
  it('extracts the quote', () => {
    expect(normalizeChart(yahooChart()).quote).toEqual({
      symbol: 'ACME',
      name: 'Acme Corporation',
      exchange: 'NasdaqGS',
      currency: 'USD',
      type: 'EQUITY',
      decimals: 2,
      price: 12.5,
      previousClose: 11.8,
      open: 12,
      dayHigh: 12.8,
      dayLow: 11.9,
      volume: 5000,
      yearHigh: 20,
      yearLow: 9,
      time: utc('2026-12-23T16:00:00Z'),
      zone: 'EST',
      session: { start: utc('2026-12-23T14:30:00Z'), end: utc('2026-12-23T21:00:00Z') },
    });
  });

  it('dates daily bars by the calendar of the exchange', () => {
    const { bars } = normalizeChart(
      yahooChart({
        meta: { exchangeTimezoneName: 'Australia/Sydney', gmtoffset: 39600 },
        // 10 AM in Sydney is still the previous day in UTC during summer.
        result: { timestamp: [utc('2026-12-20T23:00:00Z'), utc('2026-12-21T23:00:00Z'), utc('2026-12-22T23:00:00Z')] },
      }),
    );
    expect([...decodeBars(bars).time]).toEqual(['2026-12-21', '2026-12-22', '2026-12-23'].map(utc));
  });

  it('keeps the live bar when Yahoo repeats the last day', () => {
    const { bars, quote } = normalizeChart(
      yahooChart({
        result: {
          timestamp: [utc('2026-12-22T14:30:00Z'), utc('2026-12-23T14:30:00Z'), utc('2026-12-23T18:12:09Z')],
        },
        quote: { close: [11, 11.8, 12.5] },
      }),
    );
    const decoded = decodeBars(bars);
    expect([...decoded.time]).toEqual([utc('2026-12-22'), utc('2026-12-23')]);
    expect([...decoded.close]).toEqual([11, 12.5]);
    expect(quote.previousClose).toBe(11);
  });

  it('merges the latest price into the bar that is still running', () => {
    const at = (time: string) => utc(`2026-12-23T${time}Z`);
    const { bars } = normalizeChart(
      yahooChart({
        meta: { dataGranularity: '5m', regularMarketTime: at('15:07:41') },
        result: { timestamp: [at('15:00:00'), at('15:05:00'), at('15:07:41')] },
        quote: {
          open: [10, 11, 12.9],
          high: [11.5, 12, 12.9],
          low: [9.5, 10.5, 12.9],
          close: [11, 11.8, 12.9],
          volume: [1000, 2000, 0],
        },
      }),
    );
    const { time, open, high, low, close, volume } = decodeBars(bars);
    expect([...time]).toEqual([utc('2026-12-23T10:00:00Z'), utc('2026-12-23T10:05:00Z')]);
    expect([open[1], high[1], low[1], close[1], volume[1]]).toEqual([11, 12.9, 10.5, 12.9, 2000]);
  });

  it('keeps the closing auction as a bar of its own', () => {
    const at = (time: string) => utc(`2026-12-23T${time}Z`);
    const { bars } = normalizeChart(
      yahooChart({
        meta: { dataGranularity: '15m' },
        result: { timestamp: [at('20:30:00'), at('20:45:00'), at('21:00:00')] },
      }),
    );
    expect([...decodeBars(bars).close]).toEqual([11, 11.8, 12.5]);
  });

  it('ends with the official close, without the trades from after the closing bell', () => {
    // The bar that starts with the bell has both. A short day leaves such a bar behind for good.
    const at = (time: string) => utc(`2026-12-${time}:00Z`);
    const day = (date: number) => [{ start: at(`${date}T14:30`), end: at(`${date}T18:00`) }];
    const chart = (last: { close: unknown[] }) =>
      normalizeChart(
        yahooChart({
          meta: {
            dataGranularity: '15m',
            tradingPeriods: [day(23), day(24)],
            regularMarketTime: at('24T18:00') + 1,
          },
          result: {
            timestamp: ['23T17:45', '23T18:00', '24T17:45', '24T18:00', '24T18:30'].slice(0, last.close.length).map(at),
          },
          quote: last,
        }),
      );
    // Shares in New York, shares in London, and a stray bar from much later.
    for (const last of [
      { open: [10, 11, 12, 12.4], high: [10, 11, 12, 12.6], low: [10, 11, 12, 12.1], close: [10, 11, 12, 12.2], volume: [1, 2, 3, 4] },
      { open: [10, 11, 12, null], high: [10, 11, 12, null], low: [10, 11, 12, null], close: [10, 11, 12, null], volume: [1, 2, 3, null] },
      { open: [10, 11, 12, 12, 13], high: [10, 11, 12, 12, 13], low: [10, 11, 12, 12, 13], close: [10, 11, 12, 12, 13], volume: [1, 2, 3, 4, 5] },
    ]) {
      const { time, open, high, low, close } = decodeBars(chart(last).bars);
      expect([...time]).toEqual(['23T12:45', '24T12:45', '24T13:00'].map(at));
      expect([open, high, low, close].map((prices) => prices[2])).toEqual([12.5, 12.5, 12.5, 12.5]);
    }
  });

  it('leaves the last bar of a future alone, because trading does not stop there', () => {
    const at = (time: string) => utc(`2026-12-24T${time}:00Z`);
    const { bars } = normalizeChart(
      yahooChart({
        meta: {
          instrumentType: 'FUTURE',
          dataGranularity: '5m',
          tradingPeriods: [[{ start: at('14:30'), end: at('18:00') }]],
          regularMarketTime: at('18:45'),
        },
        result: { timestamp: [at('17:50'), at('17:55'), at('18:00')] },
        quote: { close: [11, 11.8, 12.1] },
      }),
    );
    expect([...decodeBars(bars).close]).toEqual([11, 11.8, 12.1]);
  });

  it.each([
    ['has no close', { close: [11, 11.8, null] }],
    ['only repeats the open', { high: [11.5, 12, 12], low: [9.5, 10.5, 12], close: [11, 11.8, 12], volume: [1000, 2000, 0] }],
  ])('completes the last day with the current numbers while its row %s', (_, columns) => {
    // That is how it looks for hours after the closing bell, in New York and in Hong Kong.
    const { quote, bars } = normalizeChart(yahooChart({ quote: columns }));
    const { open, high, low, close, volume } = decodeBars(bars);
    expect([open[2], high[2], low[2], close[2], volume[2]]).toEqual([12, 12.8, 11.9, 12.5, 5000]);
    expect(quote).toMatchObject({ price: 12.5, previousClose: 11.8, open: 12 });
  });

  it('does not mix the numbers of two days before the market opens', () => {
    // The row of today is already there, but the current numbers are those of yesterday.
    const meta = { regularMarketPrice: 11.8, regularMarketTime: utc('2026-12-22T21:00:00Z') };
    const { bars } = normalizeChart(
      yahooChart({ meta, quote: { open: [10, 11, 12], high: [11.5, 12, 12], low: [9.5, 10.5, 12], close: [11, 11.8, 12] } }),
    );
    const { high, low, close } = decodeBars(bars);
    expect([high[2], low[2], close[2]]).toEqual([12, 12, 12]);
  });

  it('adds the last day of a fund, which Yahoo leaves empty', () => {
    const prices = [11, 11.8, null];
    const fund = (meta: object) =>
      normalizeChart(
        yahooChart({
          meta: { instrumentType: 'MUTUALFUND', ...meta },
          quote: { open: prices, high: prices, low: prices, close: prices, volume: [0, 0, null] },
        }),
      );
    const evening = fund({});
    expect([...decodeBars(evening.bars).close]).toEqual([11, 11.8, 12.5]);
    expect(evening.quote).toMatchObject({ price: 12.5, previousClose: 11.8 });

    // Until the evening, the price is still that of the day before.
    const morning = fund({ regularMarketPrice: 11.8, regularMarketTime: utc('2026-12-23T01:00:00Z') });
    expect([...decodeBars(morning.bars).close]).toEqual([11, 11.8]);
    expect(morning.quote).toMatchObject({ price: 11.8, previousClose: 11 });
  });

  it('does not take the zeros of a money market fund for prices', () => {
    // Yahoo has two rows for its latest day, and only the second one has a price.
    const days = ['2026-12-22T14:30:00Z', '2026-12-23T14:30:00Z', '2026-12-24T01:04:00Z'];
    const { bars, quote } = normalizeChart(
      yahooChart({
        meta: {
          instrumentType: 'MONEYMARKET',
          regularMarketPrice: 1,
          regularMarketTime: utc('2026-12-24T01:04:00Z'),
          regularMarketDayHigh: undefined,
          regularMarketDayLow: undefined,
          regularMarketVolume: undefined,
        },
        result: { timestamp: days.map(utc) },
        quote: { open: [1, 0, 0], high: [1, 0, 0], low: [1, 0, 0], close: [1, null, 1], volume: [0, 0, 0] },
      }),
    );
    const { open, high, low, close } = decodeBars(bars);
    for (const column of [open, high, low, close]) expect([...column]).toEqual([1, 1]);
    expect(quote).toMatchObject({ price: 1, open: null, dayLow: null });
  });

  it('drops the empty rows Yahoo pads gaps with', () => {
    const { bars } = normalizeChart(
      yahooChart({ quote: { open: [10, null, 12], high: [11.5, null, 12.8], low: [9.5, null, 11.9], close: [11, null, 12.5], volume: [1000, null, 5000] } }),
    );
    expect([...decodeBars(bars).close]).toEqual([11, 12.5]);
  });

  it('fills in a missing open, high, low or volume from the close', () => {
    const { bars } = normalizeChart(
      yahooChart({ quote: { open: [null, 11, 12], high: [null, 12, 12.8], low: [null, 10.5, 11.9], volume: [null, 2000, 5000] } }),
    );
    const { open, high, low, close, volume } = decodeBars(bars);
    expect([open[0], high[0], low[0], close[0], volume[0]]).toEqual([11, 11, 11, 11, 0]);
  });

  it.each([
    [273.5499877, 2, 2, 273.55],
    [1.17821, 4, 4, 1.1782],
    [0.35, 2, 4, 0.35],
    [0.000008123, 2, 8, 0.00000812],
  ])('shows a price of %d (hint: %d) with %d decimals', (price, priceHint, decimals, rounded) => {
    const { quote } = normalizeChart(yahooChart({ meta: { regularMarketPrice: price, priceHint } }));
    expect(quote).toMatchObject({ decimals, price: rounded });
  });

  it('keeps enough decimals for tiny split-adjusted prices', () => {
    const { bars } = normalizeChart(
      yahooChart({ quote: { open: [0.0381, 0.0379, 12], high: [0.0385, 0.0384, 12.8], low: [0.0378, 0.0377, 11.9], close: [0.0383, 0.0378, 12.5] } }),
    );
    expect(decodeBars(bars).close[0]).toBeCloseTo(0.0383, 5);
  });

  it('removes bars outside the regular session from intraday data', () => {
    const at = (time: string) => utc(`2026-12-23T${time}Z`);
    const period = { start: at('14:30:00'), end: at('21:00:00') };
    for (const tradingPeriods of [[[period]], { pre: [[]], regular: [[period]], post: [[]] }]) {
      const { bars } = normalizeChart(
        yahooChart({
          meta: { dataGranularity: '5m', tradingPeriods, previousClose: 11.799999 },
          result: { timestamp: [at('14:25:00'), at('14:30:00'), at('21:05:00')] },
        }),
      );
      expect([...decodeBars(bars).time]).toEqual([utc('2026-12-23T09:30:00Z')]);
    }
  });

  it('keeps intraday times right on both sides of a clock change', () => {
    const { bars, offsets } = normalizeChart(
      yahooChart({
        meta: { dataGranularity: '15m', regularMarketTime: utc('2026-11-02T15:00:00Z') },
        result: { timestamp: [utc('2026-10-30T13:30:00Z'), utc('2026-11-02T14:30:00Z'), utc('2026-11-02T14:45:00Z')] },
      }),
    );
    expect([...decodeBars(bars).time]).toEqual(
      ['2026-10-30T09:30:00Z', '2026-11-02T09:30:00Z', '2026-11-02T09:45:00Z'].map(utc),
    );
    // Four hours behind UTC until the second bar, and five from then on.
    expect(offsets).toEqual([[0, -4 * 3600], [1, -5 * 3600]]);
  });

  it('leaves the distance to UTC out where only the date counts', () => {
    expect(normalizeChart(yahooChart())).not.toHaveProperty('offsets');
  });

  it('accepts a listing that has not traded yet', () => {
    const { bars, quote } = normalizeChart(yahooChart({ result: { timestamp: undefined, indicators: { quote: [{}] } } }));
    expect(bars.t).toEqual([]);
    expect(quote).toMatchObject({ price: 12.5, previousClose: null, open: null });
  });

  it('takes the price from the last bar when it is missing', () => {
    const { quote } = normalizeChart(
      yahooChart({ meta: { regularMarketPrice: undefined, regularMarketTime: undefined } }),
    );
    expect(quote).toMatchObject({ price: 12.5, time: utc('2026-12-23'), previousClose: 11.8, open: 12 });
  });

  describe('dividends and splits', () => {
    const eventsOf = (events: unknown, meta = {}) =>
      normalizeChart(yahooChart({ meta, result: { events } })).events;
    const day = (date: string) => utc(date) / 86_400;
    const dividend = (time: string, amount: unknown = 0.26) => ({ amount, date: utc(time) });
    const split = (numerator: unknown, denominator: unknown, time = '2026-12-22T14:30:00Z') => ({
      date: utc(time),
      numerator,
      denominator,
      splitRatio: `${numerator}:${denominator}`,
    });

    it('come oldest first, although those from before 1970 are last at Yahoo', () => {
      const dividends = {
        '1798040200': dividend('2026-12-22T14:30:00Z', 0.27),
        '-252322200': dividend('1962-01-02T15:30:00Z', 0.0016),
      };
      const splits = { '1797953800': split(4, 1, '2026-12-21T14:30:00Z') };
      expect(eventsOf({ dividends, splits })).toEqual({
        dividends: [
          [day('1962-01-02'), 0.0016],
          [day('2026-12-22'), 0.27],
        ],
        splits: [[day('2026-12-21'), '4:1']],
      });
    });

    it('belong to a day in the calendar of the exchange', () => {
      // Ten in the morning in Sydney, while it is still the day before in London.
      const dividends = { a: dividend('2026-12-20T23:00:00Z') };
      const events = eventsOf({ dividends }, { exchangeTimezoneName: 'Australia/Sydney' });
      expect(events!.dividends).toEqual([[day('2026-12-21'), 0.26]]);
    });

    it.each([undefined, null, {}, [], { dividends: {}, splits: {} }, { dividends: 'none' }])(
      'are left out when there are none: %j',
      (events) => {
        expect(eventsOf(events)).toBeUndefined();
      },
    );

    it.each([
      [4, 1, '4:1'],
      [3, 2, '3:2'],
      [1, 20, '1:20'],
      [6, 11, '6:11'],
      [50, 1, '50:1'],
      [110, 100, '11:10'],
      // Yahoo turns spin-offs into splits.
      [1281, 1000, '1.281:1'],
      [10_027_455, 10_000_000, '1.003:1'],
      [1000, 996, '1.004:1'],
      [1000, 1281, '1:1.281'],
      [2.0651, 1, '2.065:1'],
    ])('have a ratio that can be read: %d for %d', (numerator, denominator, ratio) => {
      expect(eventsOf({ splits: { a: split(numerator, denominator) } })!.splits[0][1]).toBe(ratio);
    });

    it.each([
      [0.26, 0.26],
      [1.485656, 1.4857],
      [0.000536, 0.000536],
      [12.925, 12.925],
      [123_456.7, 123_457],
    ])('do not claim to be more exact than they are: %d', (amount, expected) => {
      const { dividends } = eventsOf({ dividends: { a: dividend('2026-12-22T14:30:00Z', amount) } })!;
      expect(dividends[0][1]).toBe(expected);
    });

    it('are left out when they make no sense', () => {
      const time = '2026-12-22T14:30:00Z';
      const amounts = [0, -1, null, '0.26', NaN];
      const dividends = { ...amounts.map((amount) => dividend(time, amount)), undated: { amount: 1 } };
      const ratios = [[1, 1], [0, 1], [1, 0], [null, 1], [2, 'x'], [1_000_001, 1_000_000]];
      const splits = { ...ratios.map(([a, b]) => split(a, b)), undated: { numerator: 2, denominator: 1 } };
      expect(eventsOf({ dividends, splits })).toBeUndefined();
      expect(eventsOf({ dividends: { ...dividends, fine: dividend(time) }, splits })).toEqual({
        dividends: [[day('2026-12-22'), 0.26]],
        splits: [],
      });
    });
  });

  describe('the previous close', () => {
    const withoutYesterday = {
      open: [10, null, 12],
      high: [11.5, null, 12.8],
      low: [9.5, null, 11.9],
      close: [11, null, 12.5],
      volume: [1000, null, 5000],
    };

    it('follows from the change when Yahoo leaves out the day before', () => {
      const chart = yahooChart({ meta: { regularMarketChangePercent: 4.167 }, quote: withoutYesterday });
      expect(normalizeChart(chart).quote.previousClose).toBe(12);
    });

    it('is exact whenever a source agrees with the change, which is rounded', () => {
      const from = (meta: object, close = [11, null, 60_449.06] as unknown[]) => {
        const nikkei = { regularMarketPrice: 60_449.06, regularMarketChangePercent: -0.274, ...meta };
        return normalizeChart(yahooChart({ meta: nikkei, quote: { close } })).quote.previousClose;
      };
      expect(from({}, [11, 60_615.39, 60_449.06])).toBe(60_615.39);
      expect(from({ previousClose: 60_615.39 })).toBe(60_615.39);
      expect(from({ fulldayPrice: 60_449.06, fulldayChange: -166.332 })).toBe(60_615.39);
      // Futures repeat the latest price here.
      expect(from({ previousClose: 60_449.06 })).toBe(60_615.15);
    });

    it('is where the day started for coins, whose change is that of 24 hours', () => {
      const coin = { instrumentType: 'CRYPTOCURRENCY', regularMarketChangePercent: 9.5 };
      expect(normalizeChart(yahooChart({ meta: coin })).quote.previousClose).toBe(12);
      const minutes = { ...coin, dataGranularity: '1m', previousClose: 11.99 };
      expect(normalizeChart(yahooChart({ meta: minutes })).quote.previousClose).toBe(11.99);
    });
  });

  it.each([
    ['nothing', undefined, 'unexpected format'],
    ['null', null, 'unexpected format'],
    ['an empty object', {}, 'unexpected format'],
    ['no result', { chart: { result: null, error: null } }, 'unexpected format'],
    ['a symbol without any price', { chart: { result: [{ meta: { symbol: 'ACME' } }] } }, 'no prices'],
  ])('rejects %s', (_, raw, message) => {
    expect(() => normalizeChart(raw)).toThrow(message);
  });
});

describe('normalizeDetails', () => {
  it('reads plain and formatted numbers', () => {
    const details = normalizeDetails({
      quoteSummary: {
        result: [
          {
            summaryDetail: { marketCap: { raw: 4e12, fmt: '4T' }, trailingPE: 36.6, bid: 0, ask: 12.6, dividendRate: {} },
            defaultKeyStatistics: { trailingEps: 7.47 },
            calendarEvents: { earnings: { earningsDate: [1_801_170_000, 1_801_500_000] } },
            summaryProfile: { sector: 'Technology', industry: '' },
          },
        ],
      },
    });
    expect(details).toMatchObject({
      marketCap: 4e12,
      peRatio: 36.6,
      eps: 7.47,
      bid: null,
      ask: 12.6,
      dividendRate: null,
      earningsDate: 1_801_170_000,
      sector: 'Technology',
      industry: null,
    });
  });

  it('turns an instrument without fundamentals into empty fields', () => {
    expect(Object.values(normalizeDetails(null)).every((value) => value === null)).toBe(true);
  });
});

describe('normalizeSearch', () => {
  it('keeps what can be charted and drops private companies and options', () => {
    const matches = normalizeSearch({
      quotes: [
        { symbol: 'AAPL', longname: 'Apple Inc.', exchDisp: 'NASDAQ', typeDisp: 'Equity', quoteType: 'EQUITY', isYahooFinance: true },
        { name: 'Apple Rubber', permalink: 'x', isYahooFinance: false },
        { symbol: 'AAPL270115C00300000', quoteType: 'OPTION', isYahooFinance: true },
        { symbol: 'APC.F', shortname: 'APPLE INC', exchange: 'FRA', quoteType: 'EQUITY', isYahooFinance: true },
      ],
    });
    expect(matches).toEqual([
      { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', type: 'Equity' },
      { symbol: 'APC.F', name: 'APPLE INC', exchange: 'FRA', type: 'EQUITY' },
    ]);
  });

  it('answers an unexpected response with no matches', () => {
    expect(normalizeSearch({ error: 'x' })).toEqual([]);
    expect(normalizeSearch(null)).toEqual([]);
  });
});
