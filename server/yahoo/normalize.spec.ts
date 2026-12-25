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
    const { bars } = normalizeChart(
      yahooChart({
        meta: { dataGranularity: '15m', regularMarketTime: utc('2026-11-02T15:00:00Z') },
        result: { timestamp: [utc('2026-10-30T13:30:00Z'), utc('2026-11-02T14:30:00Z'), utc('2026-11-02T14:45:00Z')] },
      }),
    );
    expect([...decodeBars(bars).time]).toEqual(
      ['2026-10-30T09:30:00Z', '2026-11-02T09:30:00Z', '2026-11-02T09:45:00Z'].map(utc),
    );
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
