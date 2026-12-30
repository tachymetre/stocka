import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

/**
 * A stand-in for the Yahoo endpoints, for tests and for working offline.
 *
 * It speaks Yahoo's format, including its bad habits (null rows, a doubled last
 * bar, cookies and crumbs), and makes up prices that are the same on every run.
 * The exchange name it reports is "Simulated", so that the page always shows
 * where the numbers come from.
 */

const DAY = 86_400;
const MINUTE = 60;
/** Dividends come four times a year. */
const QUARTER = 91 * DAY;

/** The simulated clock stands still: Wednesday, 23 December 2026, 4:00 PM in New York. */
const FAKE_NOW = Date.UTC(2026, 11, 23, 21) / 1000;

interface Instrument {
  readonly symbol: string;
  readonly name: string;
  /** What everyone calls it. Only the search knows. */
  readonly nickname?: string;
  readonly type: string;
  readonly currency: string;
  readonly zone: string;
  readonly zoneName: string;
  /** Standard-time offset from UTC in seconds. */
  readonly offset: number;
  readonly summerTime: boolean;
  /** Session in seconds after local midnight. */
  readonly opens: number;
  readonly closes: number;
  readonly weekends: boolean;
  /** Date of the first bar, `YYYY-MM-DD`. */
  readonly since: string;
  readonly from: number;
  readonly to: number;
  readonly volume: number;
  readonly priceHint: number;
  readonly intraday: boolean;
  /** What the daily prices lack for hours after a closing bell, or after midnight. */
  readonly missing?: 'yesterday' | 'today' | 'close of today';
  readonly details: Record<string, unknown> | null;
}

const NEW_YORK = {
  type: 'EQUITY',
  currency: 'USD',
  zone: 'America/New_York',
  zoneName: 'EST',
  offset: -5 * 3600,
  summerTime: true,
  opens: 9.5 * 3600,
  closes: 16 * 3600,
  weekends: false,
  priceHint: 2,
  intraday: true,
} as const;

const APPLE_DETAILS = {
  summaryDetail: {
    bid: 273.4,
    ask: 273.62,
    marketCap: 4_012_345_000_000,
    averageVolume: 48_210_000,
    trailingPE: 36.62,
    beta: 1.107,
    dividendRate: 1.04,
    dividendYield: 0.0038,
    exDividendDate: Date.UTC(2026, 10, 9) / 1000,
  },
  defaultKeyStatistics: { trailingEps: 7.47 },
  financialData: { targetMeanPrice: 287.71 },
  calendarEvents: { earnings: { earningsDate: [Date.UTC(2027, 0, 28, 21) / 1000] } },
  summaryProfile: { sector: 'Technology', industry: 'Consumer Electronics' },
};

const INSTRUMENTS: readonly Instrument[] = [
  { ...NEW_YORK, symbol: 'AAPL', name: 'Apple Inc.', since: '1980-12-12', from: 0.128, to: 273.55, volume: 6e7, details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'MSFT', name: 'Microsoft Corporation', since: '1986-03-13', from: 0.097, to: 486.21, volume: 2.4e7, missing: 'close of today', details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'GOOG', name: 'Alphabet Inc.', nickname: 'Google', since: '2004-08-19', from: 2.49, to: 311.04, volume: 2e7, details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'BRK-A', name: 'Berkshire Hathaway Inc.', since: '1980-03-17', from: 290, to: 753_450, volume: 500, details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'BRK-B', name: 'Berkshire Hathaway Inc.', since: '1996-05-09', from: 22.2, to: 502.3, volume: 4e6, details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'SPY', name: 'SPDR S&P 500 ETF', type: 'ETF', since: '1993-01-29', from: 43.94, to: 689.12, volume: 7e7, details: APPLE_DETAILS },
  // Listed ten trading days ago.
  { ...NEW_YORK, symbol: 'NEWCO', name: 'Newly Listed Co.', since: '2026-12-10', from: 21, to: 24.8, volume: 9e6, details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: '^GSPC', name: 'S&P 500', type: 'INDEX', since: '1970-01-02', from: 93, to: 6_901.45, volume: 4e9, details: null },
  { ...NEW_YORK, symbol: 'VFIAX', name: 'Vanguard 500 Index Admiral', type: 'MUTUALFUND', since: '2000-11-13', from: 124.9, to: 636.2, volume: 0, intraday: false, missing: 'today', details: APPLE_DETAILS },
  { ...NEW_YORK, symbol: 'NODETAIL', name: 'No Details Inc.', since: '2015-06-01', from: 12, to: 41.7, volume: 1e6, details: APPLE_DETAILS },
  { symbol: 'BTC-USD', name: 'Bitcoin USD', type: 'CRYPTOCURRENCY', currency: 'USD', zone: 'UTC', zoneName: 'UTC', offset: 0, summerTime: false, opens: 0, closes: DAY, weekends: true, since: '2014-09-17', from: 457.33, to: 88_012.4, volume: 3e10, priceHint: 2, intraday: true, missing: 'yesterday', details: null },
  { symbol: 'EURUSD=X', name: 'EUR/USD', type: 'CURRENCY', currency: 'USD', zone: 'Europe/London', zoneName: 'GMT', offset: 0, summerTime: true, opens: 0, closes: DAY, weekends: false, since: '2003-12-01', from: 1.1965, to: 1.1782, volume: 0, priceHint: 4, intraday: true, details: null },
  { symbol: '7203.T', name: 'Toyota Motor Corporation', type: 'EQUITY', currency: 'JPY', zone: 'Asia/Tokyo', zoneName: 'JST', offset: 9 * 3600, summerTime: false, opens: 9 * 3600, closes: 15.5 * 3600, weekends: false, since: '1999-05-06', from: 710, to: 3_321, volume: 2e7, priceHint: 2, intraday: true, missing: 'yesterday', details: APPLE_DETAILS },
];

/** Dividends that rise from one amount to another, every 13 weeks until the last one. */
interface Payouts {
  readonly since: string;
  readonly last: string;
  readonly from: number;
  readonly to: number;
}

/** What happened to whom. The splits of Alphabet, Apple and Toyota are real. */
const PAYOUTS: Readonly<Record<string, readonly Payouts[]>> = {
  AAPL: [
    { since: '1987-05-11', last: '1995-11-20', from: 0.000536, to: 0.001071 },
    { since: '2012-08-09', last: '2026-11-09', from: 0.094643, to: 0.27 },
  ],
  MSFT: [{ since: '2003-02-19', last: '2026-11-18', from: 0.08, to: 0.91 }],
  GOOG: [{ since: '2024-06-10', last: '2026-12-07', from: 0.2, to: 0.22 }],
  SPY: [{ since: '1993-03-19', last: '2026-12-18', from: 0.213, to: 1.99 }],
  VFIAX: [{ since: '2001-03-23', last: '2026-12-21', from: 0.297, to: 1.96 }],
  NODETAIL: [{ since: '2026-12-23', last: '2026-12-23', from: 0.15, to: 0.15 }],
  '7203.T': [{ since: '2016-09-28', last: '2021-09-29', from: 20, to: 24 }],
};

const SPLITS: Readonly<Record<string, readonly (readonly [string, number, number])[]>> = {
  AAPL: [['1987-06-16', 2, 1], ['2000-06-21', 2, 1], ['2005-02-28', 2, 1], ['2014-06-09', 7, 1], ['2020-08-31', 4, 1]],
  // On a Sunday, when nobody trades.
  MSFT: [['1999-03-28', 2, 1], ['2003-02-18', 2, 1]],
  GOOG: [['2014-03-27', 2002, 1000], ['2015-04-27', 10_027_455, 10_000_000], ['2022-07-18', 20, 1]],
  // On the same day as a dividend.
  '7203.T': [['2021-09-29', 5, 1]],
};

interface Day {
  /** Midnight of the calendar day as if it were UTC. */
  readonly date: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
}

/** Small seeded generator (mulberry32), so that every run sees the same prices. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function seedOf(value: string): number {
  let hash = 2_166_136_261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return hash;
}

/** A random walk that starts at `from` and arrives exactly at `to`. */
function walk(steps: number, from: number, to: number, spread: number, next: () => number): number[] {
  const path = [0];
  for (let i = 1; i <= steps; i++) path.push(path[i - 1] + (next() + next() + next() - 1.5) * spread);
  const drift = Math.log(to / from) - path[steps];
  return path.map((value, i) => from * Math.exp(value + (steps === 0 ? 0 : (drift * i) / steps)));
}

const histories = new Map<string, Day[]>();

function history(instrument: Instrument): Day[] {
  const cached = histories.get(instrument.symbol);
  if (cached) return cached;

  const dates: number[] = [];
  const now = FAKE_NOW + instrument.offset;
  // In Tokyo it is already tomorrow, but the exchange has not opened yet.
  for (let date = Date.parse(instrument.since) / 1000; date + instrument.opens < now; date += DAY) {
    const weekday = new Date(date * 1000).getUTCDay();
    if (instrument.weekends || (weekday !== 0 && weekday !== 6)) dates.push(date);
  }

  const next = random(seedOf(instrument.symbol));
  const closes = walk(dates.length - 1, instrument.from, instrument.to, 0.022, next);
  const days = dates.map((date, i): Day => {
    const close = closes[i];
    // Funds have one price per day.
    if (instrument.type === 'MUTUALFUND') return { date, open: close, high: close, low: close, close, volume: 0 };
    // Coins never stop trading, so there is nothing between a close and the next open.
    const overnight = i === 0 || instrument.type === 'CRYPTOCURRENCY' ? 0 : (next() - 0.5) * 0.01;
    const open = i === 0 ? close * 0.99 : closes[i - 1] * (1 + overnight);
    return {
      date,
      open,
      close,
      high: Math.max(open, close) * (1 + next() * 0.008),
      low: Math.min(open, close) * (1 - next() * 0.008),
      volume: Math.round(instrument.volume * (0.5 + next() * 1.2)),
    };
  });
  histories.set(instrument.symbol, days);
  return days;
}

/** The nth given weekday of a month, as a day count; `n = -1` is the last one. */
function sunday(year: number, month: number, n: number): number {
  if (n < 0) {
    const last = Date.UTC(year, month + 1, 0) / 1000;
    return last - new Date(last * 1000).getUTCDay() * DAY;
  }
  const first = Date.UTC(year, month, 1) / 1000;
  return first + (((7 - new Date(first * 1000).getUTCDay()) % 7) + (n - 1) * 7) * DAY;
}

/** Deliberately not `Intl`: the code under test uses that, and must not check itself. */
function utcOffset(instrument: Instrument, date: number): number {
  if (!instrument.summerTime) return instrument.offset;
  const year = new Date(date * 1000).getUTCFullYear();
  const [starts, ends] =
    instrument.zone === 'America/New_York'
      ? [sunday(year, 2, 2), sunday(year, 10, 1)]
      : [sunday(year, 2, -1), sunday(year, 9, -1)];
  return instrument.offset + (date >= starts && date < ends ? 3600 : 0);
}

/** Dividends and splits between two moments, by the time when the exchange opened that day. */
function eventsBetween(instrument: Instrument, from: number, to: number): Record<string, unknown> {
  const opening = (date: number) => date + instrument.opens - utcOffset(instrument, date);
  const during = <Event extends { readonly date: number }>(events: Event[]) =>
    Object.fromEntries(
      events.filter(({ date }) => date >= from && date <= to).map((event) => [event.date, event]),
    );
  const dividends = (PAYOUTS[instrument.symbol] ?? []).flatMap(({ since, last, from, to }) => {
    const [start, end] = [since, last].map((day) => Date.parse(day) / 1000);
    const count = Math.floor((end - start) / QUARTER);
    return Array.from({ length: count + 1 }, (_, before) => {
      const amount = to - (count > 0 ? ((to - from) * before) / count : 0);
      return {
        amount: round(amount, amount < 0.1 ? 6 : 2),
        date: opening(end - before * QUARTER),
      };
    });
  });
  const splits = (SPLITS[instrument.symbol] ?? []).map(([day, numerator, denominator]) => ({
    date: opening(Date.parse(day) / 1000),
    numerator,
    denominator,
    splitRatio: `${numerator}:${denominator}`,
  }));
  const events = { dividends: during(dividends), splits: during(splits) };
  // What there is nothing of is not even mentioned.
  return Object.fromEntries(Object.entries(events).filter(([, all]) => Object.keys(all).length > 0));
}

/** Yahoo's prices carry 32-bit float noise: 273.55 arrives as 273.54998779296875. */
const float32 = Math.fround;

function chart(instrument: Instrument, query: URLSearchParams, price = instrument.to): unknown {
  const days = history(instrument);
  // Whatever was asked for, a fund only has whole days.
  const interval = instrument.intraday ? (query.get('interval') ?? '1d') : '1d';
  const range = query.get('range');
  const count = { '1d': 1, '5d': 5, '1mo': 22 }[range ?? ''];
  const last = days[days.length - 1];
  const rows: (readonly [time: number, day: Day | null])[] = [];
  const periods: { start: number; end: number; gmtoffset: number; timezone: string }[][] = [];
  const at = (day: Day, seconds: number) => day.date + seconds - utcOffset(instrument, day.date);

  if (interval === '1d') {
    // As this clock stands still, a start date only says how long ago it is.
    const asked = Number(query.get('period2')) - Number(query.get('period1'));
    // After the closing bell, Yahoo's year begins a day later than it did before.
    const since = range === '1y' ? last.date - 364 * DAY : FAKE_NOW + DAY - asked;
    for (const day of count ? days.slice(-count) : days.filter(({ date }) => date >= since)) {
      rows.push([at(day, instrument.opens), day]);
    }
    const today = rows.length - 1;
    if (instrument.missing === 'today') rows[today] = [rows[today][0], null];
    if (instrument.missing === 'yesterday') rows[today - 1] = [rows[today - 1][0], null];
    // Yahoo repeats today's bar with the time of the latest trade, once it knows that day.
    if (instrument.missing === undefined || instrument.missing === 'yesterday') {
      rows.push([Math.min(FAKE_NOW, at(last, instrument.closes)), { ...last, volume: last.volume + 100 }]);
    }
  } else {
    const minutes = Number.parseInt(interval, 10);
    for (const day of days.slice(-(count ?? 1))) {
      const start = at(day, instrument.opens);
      const end = Math.min(FAKE_NOW, at(day, instrument.closes));
      const steps = Math.max(1, Math.round((end - start) / (minutes * MINUTE)));
      const next = random(seedOf(`${instrument.symbol}${day.date}${interval}`));
      const closes = walk(steps, day.open, day.close, 0.0018, next);
      for (let i = 0; i < steps; i++) {
        const open = closes[i];
        const close = closes[i + 1];
        rows.push([
          start + i * minutes * MINUTE,
          // A gap a few bars in, as after a trading halt.
          i === 7
            ? null
            : {
                date: day.date,
                open,
                close,
                high: Math.max(open, close) * (1 + next() * 0.0006),
                low: Math.min(open, close) * (1 - next() * 0.0006),
                volume: Math.round((day.volume / steps) * (0.4 + next() * 1.2)),
              },
        ]);
      }
      // While the market is open, the latest price comes as an extra row at an odd time.
      if (end === FAKE_NOW && end < at(day, instrument.closes)) {
        const { date, close } = day;
        rows.push([end - 17, { date, open: close, high: close, low: close, close, volume: 0 }]);
      }
      // The closing auction. Its bar also has the trades that follow, if there are any after hours.
      if (day === last && end === at(day, instrument.closes)) {
        const { date, close, volume } = day;
        const late = instrument.zone === 'America/New_York' && minutes > 1 ? close * 0.996 : close;
        rows.push([end, { date, open: close, high: close, low: late, close: late, volume: volume * 0.1 }]);
      }
      // A stray after-hours bar.
      if (instrument.closes < DAY) rows.push([at(day, instrument.closes) + 1800, day]);
      periods.push([{ start, end: at(day, instrument.closes), gmtoffset: utcOffset(instrument, day.date), timezone: instrument.zoneName }]);
    }
  }

  const column = (field: 'open' | 'high' | 'low' | 'close') =>
    rows.map(([, day]) => (day ? float32(day[field]) : null));
  const close = column('close');
  if (interval === '1d' && instrument.missing === 'close of today') close[close.length - 1] = null;
  const year = days.slice(-252);
  const yesterday = days[Math.max(0, days.length - 2)];
  const events = query.has('events') ? eventsBetween(instrument, rows[0][0], FAKE_NOW) : {};
  const isCoin = instrument.type === 'CRYPTOCURRENCY';
  // Coins are compared with the price of 24 hours ago, and everything else with the previous close.
  const change = price - (isCoin ? yesterday.open : yesterday.close);
  return {
    chart: {
      result: [
        {
          meta: {
            currency: instrument.currency,
            symbol: instrument.symbol,
            exchangeName: 'SIM',
            fullExchangeName: 'Simulated',
            instrumentType: instrument.type,
            firstTradeDate: days[0].date,
            regularMarketTime: Math.min(FAKE_NOW, at(last, instrument.closes)),
            hasPrePostMarketData: instrument.zone === 'America/New_York',
            gmtoffset: utcOffset(instrument, last.date),
            timezone: instrument.zoneName,
            exchangeTimezoneName: instrument.zone,
            regularMarketPrice: price,
            regularMarketChangePercent: round((change / (price - change)) * 100, 3),
            fulldayPrice: price,
            fulldayChange: round(change, 4),
            fiftyTwoWeekHigh: round(Math.max(...year.map((day) => day.high)), instrument.priceHint),
            fiftyTwoWeekLow: round(Math.min(...year.map((day) => day.low)), instrument.priceHint),
            ...(instrument.type !== 'MUTUALFUND' && {
              regularMarketDayHigh: round(last.high, instrument.priceHint),
              regularMarketDayLow: round(last.low, instrument.priceHint),
              regularMarketVolume: last.volume + 100,
            }),
            longName: instrument.name,
            shortName: instrument.name,
            chartPreviousClose: yesterday.close,
            ...(interval !== '1d' && { previousClose: yesterday.close }),
            priceHint: instrument.priceHint,
            currentTradingPeriod: {
              regular: { timezone: instrument.zoneName, start: at(last, instrument.opens), end: at(last, instrument.closes), gmtoffset: instrument.offset },
            },
            ...(periods.length > 0 && { tradingPeriods: periods }),
            dataGranularity: interval,
            range: range ?? '',
            validRanges: ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'ytd', 'max'],
          },
          timestamp: rows.map(([time]) => time),
          ...(Object.keys(events).length > 0 && { events }),
          indicators: {
            quote: [
              { open: column('open'), high: column('high'), low: column('low'), close, volume: rows.map(([, day]) => day?.volume ?? null) },
            ],
          },
        },
      ],
      error: null,
    },
  };
}

function withoutRows(meta: Record<string, unknown>): unknown {
  return { chart: { result: [{ meta, indicators: { quote: [{}] } }], error: null } };
}

function round(value: number, decimals: number): number {
  return Number(value.toFixed(decimals));
}

function search(text: string): unknown {
  const query = text.toLowerCase();
  const quotes = INSTRUMENTS.filter(
    ({ symbol, name, nickname = '' }) =>
      symbol.toLowerCase().startsWith(query) || `${name}\n${nickname}`.toLowerCase().includes(query),
  ).map((instrument) => ({
    exchange: 'SIM',
    exchDisp: 'Simulated',
    shortname: instrument.name,
    longname: instrument.name,
    quoteType: instrument.type,
    typeDisp: instrument.type === 'EQUITY' ? 'Equity' : instrument.type,
    symbol: instrument.symbol,
    isYahooFinance: true,
  }));
  return {
    quotes: [
      ...quotes,
      // Yahoo mixes in private companies, which have no ticker.
      { index: 'crunchbase', name: `${text} Private Labs`, permalink: 'private', isYahooFinance: false },
    ],
  };
}

export interface FakeYahoo {
  readonly server: Server;
  /** Path and query of every request so far. */
  readonly requests: string[];
  /** From now on, this is the latest price of a stock. */
  trade(symbol: string, price: number): void;
  /** From now on, nobody finds this stock any more. */
  delist(symbol: string): void;
  /** Makes the current crumb invalid, as happens after a while with the real one. */
  expireCrumb(): void;
  /** From now on nobody gets a crumb, which is how Yahoo treats clients it does not trust. */
  refuseSessions(): void;
}

export function createFakeYahoo(): FakeYahoo {
  const requests: string[] = [];
  const failedOnce = new Set<string>();
  const trades = new Map<string, number>();
  const delisted = new Set<string>();
  let crumbNumber = 1;
  let isRefusing = false;

  const json = (response: ServerResponse, status: number, body: unknown, headers = {}) => {
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };
  const notFound = (response: ServerResponse) =>
    json(response, 404, {
      chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } },
    });

  /** Symbols that trigger one particular kind of trouble. Returns true when handled. */
  const misbehave = (symbol: string, response: ServerResponse): boolean => {
    if (symbol === 'E500') json(response, 500, { error: 'internal' });
    else if (symbol === 'EHTML') response.writeHead(200, { 'content-type': 'text/html' }).end('<html>');
    else if (symbol === 'ESHAPE') json(response, 200, { chart: { result: [{}], error: null } });
    // Delisted long ago: the name is still there, but no prices.
    else if (symbol === 'GONE') json(response, 200, withoutRows({ symbol, longName: 'Gone Inc.' }));
    // Yahoo keeps minute bars for a month, and refuses to look further back.
    else if (symbol === 'E422') {
      json(response, 422, { chart: { result: null, error: { code: 'Unprocessable Entity', description: '1m data not available' } } });
    } else if (symbol === 'EPAST') {
      json(response, 400, { chart: { result: null, error: { code: 'Bad Request', description: "Data doesn't exist for startDate = 1, endDate = 2" } } });
    } else if (symbol === 'E400') {
      // What would happen to every symbol if Yahoo changed its API.
      json(response, 400, { chart: { result: null, error: { code: 'Bad Request', description: 'Invalid input - interval=1d is not supported.' } } });
    } else if (symbol === 'E429') json(response, 429, 'Too Many Requests', { 'retry-after': '1' });
    else if (/^EHANG\d*$/.test(symbol)) return true;
    else if (symbol === 'ESTALL') response.writeHead(200).write('{"chart":{"result":[');
    else if (symbol === 'ECUT') response.writeHead(200).write('{"chart":', () => response.destroy());
    else if (symbol.startsWith('FLAKY') && !failedOnce.has(symbol)) {
      failedOnce.add(symbol);
      json(response, 503, { error: 'unavailable' });
    } else return false;
    return true;
  };

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    requests.push(url.pathname + url.search);
    // Yahoo gives this answer to everyone who does not look like a browser.
    if (!request.headers['user-agent']?.startsWith('Mozilla/')) {
      response.writeHead(429).end('Too Many Requests');
      return;
    }
    const [, , , resource, lastSegment = ''] = url.pathname.split('/');
    const symbol = decodeURIComponent(lastSegment);
    const instrument = INSTRUMENTS.find(
      (known) => known.symbol === (symbol.startsWith('FLAKY') ? 'AAPL' : symbol),
    );

    if (url.pathname === '/') {
      response.writeHead(404, { 'set-cookie': ['A3=fake-session; Path=/; Secure', 'A1=other; Path=/'] }).end();
    } else if (url.pathname === '/v1/test/getcrumb') {
      if (isRefusing) response.writeHead(429).end('Too Many Requests');
      else if (request.headers.cookie?.includes('A3=fake-session')) response.end(`crumb/${crumbNumber}`);
      else response.writeHead(401).end('');
    } else if (url.pathname === '/v1/finance/search') {
      json(response, 200, search(url.searchParams.get('q') ?? ''));
    } else if (resource === 'chart') {
      if (misbehave(symbol, response)) return;
      if (!instrument || delisted.has(symbol)) return notFound(response);
      if (!instrument.intraday && url.searchParams.get('range') === '1d') {
        const { symbol, name, to } = instrument;
        json(response, 200, withoutRows({ symbol, longName: name, regularMarketPrice: to, dataGranularity: '1d' }));
        return;
      }
      json(response, 200, chart(instrument, url.searchParams, trades.get(symbol)));
    } else if (resource === 'quoteSummary') {
      const authorized =
        request.headers.cookie?.includes('A3=fake-session') &&
        url.searchParams.get('crumb') === `crumb/${crumbNumber}`;
      if (!authorized) {
        json(response, 401, { finance: { result: null, error: { code: 'Unauthorized', description: 'Invalid Crumb' } } });
      } else if (symbol === 'NODETAIL') json(response, 500, { error: 'internal' });
      else if (!instrument?.details) {
        json(response, 404, { quoteSummary: { result: null, error: { code: 'Not Found', description: 'No fundamentals data found' } } });
      } else json(response, 200, { quoteSummary: { result: [instrument.details], error: null } });
    } else response.writeHead(404).end();
  };

  return {
    server: createServer(handle),
    requests,
    trade: (symbol, price) => void trades.set(symbol, price),
    delist: (symbol) => void delisted.add(symbol),
    expireCrumb: () => void crumbNumber++,
    refuseSessions: () => void (isRefusing = true),
  };
}
