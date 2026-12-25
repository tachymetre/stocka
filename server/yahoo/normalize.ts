import type { ChartResponse, Quote, QuoteDetails, SearchMatch } from '../../shared/api.ts';
import { createBars, encodeBars } from '../../shared/bars.ts';
import type { Bars } from '../../shared/bars.ts';
import { ApiError } from '../errors.ts';
import { ZoneClock } from './zone-clock.ts';

const DAY = 86_400;
const HOUR = 3_600;
const MINUTE = 60;

type Json = Record<string, unknown>;

/** The API is undocumented, so nothing about its shape is taken for granted. */
function object(value: unknown): Json {
  return typeof value === 'object' && value !== null ? (value as Json) : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Accepts plain numbers and Yahoo's `{ raw, fmt }` pairs. */
function number(value: unknown): number | null {
  const raw = typeof value === 'object' && value !== null ? (value as Json)['raw'] : value;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
}

/** The first clock takes over ten milliseconds, so it is made before anyone waits for it. */
const clocks = new Map([['America/New_York', new ZoneClock('America/New_York')]]);

function offsetIn(zone: string | null, fallback: number): (time: number) => number {
  if (!zone) return () => fallback;
  try {
    let clock = clocks.get(zone);
    if (!clock) clocks.set(zone, (clock = new ZoneClock(zone)));
    const known = clock;
    return (time) => known.offsetAt(time);
  } catch {
    // A zone this Node build does not know.
    return () => fallback;
  }
}

export function normalizeChart(raw: unknown): ChartResponse {
  const result = object(array(object(object(raw)['chart'])['result'])[0]);
  const meta = object(result['meta']);
  const symbol = text(meta['symbol']);
  if (!symbol) throw new ApiError('upstream', 'Yahoo sent a chart in an unexpected format.');

  const interval = readInterval(text(meta['dataGranularity']));
  const daily = interval === DAY;
  const step = daily ? DAY : MINUTE;
  const offset = offsetIn(text(meta['exchangeTimezoneName']), number(meta['gmtoffset']) ?? 0);
  const bars = readBars(result, interval, step, offset);
  const price = number(meta['regularMarketPrice']) ?? bars.close.at(-1);
  // Some delisted stocks still have a name, but nothing else.
  if (price === undefined) throw new ApiError('not_found', 'Yahoo has no prices for this symbol.');
  const decimals = shownDecimals(price, number(meta['priceHint']) ?? 2);
  const time = number(meta['regularMarketTime']);
  const marketTime = time === null ? (bars.time.at(-1) ?? 0) : time + offset(time);
  // Prices arrive with 32-bit float noise: 273.55 as 273.54998779296875.
  const round = (value: number) => Number(value.toFixed(decimals));
  const rounded = (value: number | null) => (value === null ? null : round(value));

  const quote: Quote = {
    symbol,
    name: text(meta['longName']) ?? text(meta['shortName']) ?? symbol,
    exchange: text(meta['fullExchangeName']) ?? text(meta['exchangeName']) ?? '',
    currency: text(meta['currency']) ?? '',
    type: text(meta['instrumentType']) ?? '',
    decimals,
    price: round(price),
    previousClose: rounded(
      number(meta['previousClose']) ?? (daily ? closeBefore(bars, marketTime) : null),
    ),
    open: rounded(openOn(bars, marketTime)),
    dayHigh: rounded(number(meta['regularMarketDayHigh'])),
    dayLow: rounded(number(meta['regularMarketDayLow'])),
    volume: number(meta['regularMarketVolume']),
    yearHigh: rounded(number(meta['fiftyTwoWeekHigh'])),
    yearLow: rounded(number(meta['fiftyTwoWeekLow'])),
    time: marketTime,
    zone: text(meta['timezone']) ?? '',
    session: session(meta),
  };
  return { quote, bars: encodeBars(bars, step, 10 ** priceDecimals(bars, decimals)) };
}

/** Seconds per bar. '1m', '5m' and '1h' are intraday; '1d' and the coarser '1wk' and '1mo' are not. */
function readInterval(granularity: string | null): number {
  const [, count, unit] = /^(\d+)([mh])$/.exec(granularity ?? '') ?? [];
  return count ? Number(count) * (unit === 'h' ? HOUR : MINUTE) : DAY;
}

function readBars(
  result: Json,
  interval: number,
  step: number,
  offset: (time: number) => number,
): Bars {
  const times = array(result['timestamp']);
  const columns = object(array(object(result['indicators'])['quote'])[0]);
  const open = array(columns['open']);
  const high = array(columns['high']);
  const low = array(columns['low']);
  const close = array(columns['close']);
  const volume = array(columns['volume']);
  const sessions = step < DAY ? regularSessions(object(result['meta'])) : [];

  const bars = createBars(times.length);
  let n = 0;
  for (let i = 0; i < times.length; i++) {
    const utc = number(times[i]);
    const c = number(close[i]);
    // Yahoo pads gaps, such as a trading halt, with null rows.
    if (utc === null || c === null) continue;
    // It also leaks pre- and post-market bars that were not asked for.
    if (sessions.length > 0 && !sessions.some(([from, to]) => utc >= from && utc < to)) continue;

    const time = Math.floor((utc + offset(utc)) / step) * step;
    const o = number(open[i]) ?? c;
    const h = Math.max(number(high[i]) ?? c, o, c);
    const l = Math.min(number(low[i]) ?? c, o, c);
    const v = number(volume[i]) ?? 0;

    // While the market is open, the latest price comes as one more row. It belongs
    // to the bar that is still running, and repeats that bar when it is a whole day.
    const last = n - 1;
    if (n > 0 && time < bars.time[last] + interval) {
      bars.high[last] = Math.max(bars.high[last], h);
      bars.low[last] = Math.min(bars.low[last], l);
      bars.close[last] = c;
      bars.volume[last] = Math.max(bars.volume[last], v);
      continue;
    }

    bars.time[n] = time;
    bars.open[n] = o;
    bars.high[n] = h;
    bars.low[n] = l;
    bars.close[n] = c;
    bars.volume[n] = v;
    n++;
  }

  return {
    time: bars.time.subarray(0, n),
    open: bars.open.subarray(0, n),
    high: bars.high.subarray(0, n),
    low: bars.low.subarray(0, n),
    close: bars.close.subarray(0, n),
    volume: bars.volume.subarray(0, n),
  };
}

function regularSessions(meta: Json): [number, number][] {
  const periods = meta['tradingPeriods'];
  // A list of days, or an object with `pre`, `regular` and `post` lists.
  const days = Array.isArray(periods) ? periods : array(object(periods)['regular']);
  return days
    .flat()
    .map((period): [number, number] => [
      number(object(period)['start']) ?? NaN,
      // The closing auction is stamped with the closing time itself.
      (number(object(period)['end']) ?? NaN) + 1,
    ])
    .filter(([from, to]) => from < to);
}

function session(meta: Json): Quote['session'] {
  const regular = object(object(meta['currentTradingPeriod'])['regular']);
  const start = number(regular['start']);
  const end = number(regular['end']);
  return start !== null && end !== null ? { start, end } : null;
}

/** Close of the last day before the one `marketTime` falls on. */
function closeBefore(bars: Bars, marketTime: number): number | null {
  const today = Math.floor(marketTime / DAY) * DAY;
  for (let i = bars.time.length - 1; i >= 0; i--) {
    if (bars.time[i] < today) return bars.close[i];
  }
  return null;
}

/** First trade of the day `marketTime` falls on. */
function openOn(bars: Bars, marketTime: number): number | null {
  const today = Math.floor(marketTime / DAY) * DAY;
  let open: number | null = null;
  for (let i = bars.time.length - 1; i >= 0 && bars.time[i] >= today; i--) open = bars.open[i];
  return open;
}

/** Decimals to show. Whatever the hint says, a coin at 0.0000081 must not cost 0.00. */
function shownDecimals(price: number, hint: number): number {
  const needed = price > 0 && price < 1 ? Math.ceil(3 - Math.log10(price)) : 0;
  return Math.min(8, Math.max(0, hint, needed));
}

/**
 * Decimals worth sending. Split-adjusted prices get tiny (Apple in 1982 is about
 * $0.04), and two decimals would turn such a history into a staircase.
 */
function priceDecimals(bars: Bars, shown: number): number {
  let lowest = Infinity;
  for (const low of bars.low) if (low > 0 && low < lowest) lowest = low;
  if (lowest === Infinity) return shown;
  return Math.min(8, Math.max(shown, Math.ceil(3 - Math.log10(lowest))));
}

export function normalizeDetails(raw: unknown): QuoteDetails {
  const result = object(array(object(object(raw)['quoteSummary'])['result'])[0]);
  const summary = object(result['summaryDetail']);
  const statistics = object(result['defaultKeyStatistics']);
  const financial = object(result['financialData']);
  const calendar = object(result['calendarEvents']);
  const profile = object(result['summaryProfile']);
  return {
    bid: positive(summary['bid']),
    ask: positive(summary['ask']),
    marketCap: number(summary['marketCap']),
    averageVolume: number(summary['averageVolume']),
    peRatio: number(summary['trailingPE']),
    eps: number(statistics['trailingEps']),
    beta: number(summary['beta']) ?? number(statistics['beta3Year']),
    dividendRate: number(summary['dividendRate']),
    dividendYield: number(summary['dividendYield']) ?? number(summary['yield']),
    targetPrice: number(financial['targetMeanPrice']),
    earningsDate: number(array(object(calendar['earnings'])['earningsDate'])[0]),
    exDividendDate: number(summary['exDividendDate']) ?? number(calendar['exDividendDate']),
    sector: text(profile['sector']),
    industry: text(profile['industry']),
  };
}

/** Outside market hours Yahoo reports a bid and ask of zero. */
function positive(value: unknown): number | null {
  const parsed = number(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

export function normalizeSearch(raw: unknown): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const item of array(object(raw)['quotes'])) {
    const entry = object(item);
    const symbol = text(entry['symbol']);
    // Private companies come without a symbol, and options have no chart worth drawing.
    if (!symbol || entry['isYahooFinance'] === false || entry['quoteType'] === 'OPTION') continue;
    matches.push({
      symbol,
      name: text(entry['longname']) ?? text(entry['shortname']) ?? symbol,
      exchange: text(entry['exchDisp']) ?? text(entry['exchange']) ?? '',
      type: text(entry['typeDisp']) ?? text(entry['quoteType']) ?? '',
    });
  }
  return matches;
}
