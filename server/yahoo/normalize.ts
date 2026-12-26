import type {
  ChartResponse,
  Quote,
  QuoteDetails,
  SearchMatch,
  StockEvents,
} from '../../shared/api.ts';
import { createBars, encodeBars } from '../../shared/bars.ts';
import type { Bars, ClockOffsets } from '../../shared/bars.ts';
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
  const { bars, offsets } = readBars(result, interval, step, offset);
  const price = number(meta['regularMarketPrice']) ?? bars.close.at(-1);
  // Some delisted stocks still have a name, but nothing else.
  if (price === undefined) throw new ApiError('not_found', 'Yahoo has no prices for this symbol.');
  const decimals = shownDecimals(price, number(meta['priceHint']) ?? 2);
  const time = number(meta['regularMarketTime']);
  const marketTime = time === null ? (bars.time.at(-1) ?? 0) : time + offset(time);
  // Prices arrive with 32-bit float noise: 273.55 as 273.54998779296875.
  const round = (value: number) => Number(value.toFixed(decimals));
  const rounded = (value: number | null) => (value === null ? null : round(value));
  const open = openOn(bars, marketTime);
  const before = daily ? closeBefore(bars, marketTime) : null;

  const quote: Quote = {
    symbol,
    name: text(meta['longName']) ?? text(meta['shortName']) ?? symbol,
    exchange: text(meta['fullExchangeName']) ?? text(meta['exchangeName']) ?? '',
    currency: text(meta['currency']) ?? '',
    type: text(meta['instrumentType']) ?? '',
    decimals,
    price: round(price),
    previousClose: rounded(previousClose(meta, price, before, open)),
    open: isFund(meta) ? null : rounded(open),
    dayHigh: rounded(number(meta['regularMarketDayHigh'])),
    dayLow: rounded(number(meta['regularMarketDayLow'])),
    volume: number(meta['regularMarketVolume']),
    yearHigh: rounded(number(meta['fiftyTwoWeekHigh'])),
    yearLow: rounded(number(meta['fiftyTwoWeekLow'])),
    time: marketTime,
    zone: text(meta['timezone']) ?? '',
    session: session(meta),
  };
  const encoded = encodeBars(bars, step, 10 ** priceDecimals(bars, decimals));
  const events = readEvents(object(result['events']), offset);
  return { quote, bars: encoded, ...(!daily && { offsets }), ...(events && { events }) };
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
): { bars: Bars; offsets: ClockOffsets } {
  const meta = object(result['meta']);
  const times = array(result['timestamp']);
  const columns = object(array(object(result['indicators'])['quote'])[0]);
  const open = array(columns['open']);
  const high = array(columns['high']);
  const low = array(columns['low']);
  const close = array(columns['close']);
  const volume = array(columns['volume']);
  const price = number(meta['regularMarketPrice']);
  const sessions = step < DAY ? regularSessions(meta) : [];
  const isRegular = (utc: number) =>
    sessions.length === 0 || sessions.some(([from, to]) => utc >= from && utc <= to);
  const newest = times.findLastIndex((time) => isRegular(number(time) ?? NaN));

  const bars = createBars(times.length);
  const offsets: [number, number][] = [];
  let n = 0;
  for (let i = 0; i <= newest; i++) {
    const utc = number(times[i]);
    // Pre- and post-market bars were not asked for, but may come anyway.
    if (utc === null || !isRegular(utc)) continue;
    let o = number(open[i]);
    let h = number(high[i]);
    let l = number(low[i]);
    let c = number(close[i]);
    let v = number(volume[i]) ?? 0;

    // The bar that starts with the closing bell mixes the closing auction with trades from after
    // hours. On the latest day, the current price tells them apart. Before that, nothing does.
    const isAuction = !isFuture(meta) && sessions.some(([, to]) => utc === to);
    if (isAuction && i < newest) continue;

    // The current numbers are complete hours before the row of the latest day is. Until then,
    // that may lack the close, only repeat the open or, if it belongs to a fund, be empty.
    if (i === newest && price !== null) {
      const isToday = interval === DAY && isDayOfPrice(meta, utc, offset);
      if (isAuction || (isToday && isFund(meta))) {
        o = h = l = c = price;
      } else if (isToday && o !== null) {
        c = price;
        h = Math.max(h ?? c, number(meta['regularMarketDayHigh']) ?? c);
        l = Math.min(l ?? c, number(meta['regularMarketDayLow']) ?? c);
        v = Math.max(v, number(meta['regularMarketVolume']) ?? 0);
      }
    }

    // Gaps, such as a trading halt, are padded with empty rows.
    if (c === null) continue;
    o ??= c;
    h = Math.max(h ?? c, o, c);
    l = Math.min(l ?? c, o, c);
    const shift = offset(utc);
    const time = Math.floor((utc + shift) / step) * step;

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

    if (offsets.at(-1)?.[1] !== shift) offsets.push([n, shift]);
    bars.time[n] = time;
    bars.open[n] = o;
    bars.high[n] = h;
    bars.low[n] = l;
    bars.close[n] = c;
    bars.volume[n] = v;
    n++;
  }

  const filled = {
    time: bars.time.subarray(0, n),
    open: bars.open.subarray(0, n),
    high: bars.high.subarray(0, n),
    low: bars.low.subarray(0, n),
    close: bars.close.subarray(0, n),
    volume: bars.volume.subarray(0, n),
  };
  return { bars: filled, offsets };
}

function readEvents(raw: Json, offset: (time: number) => number): StockEvents | undefined {
  const read = <Value>(kind: string, toValue: (event: Json) => Value | null) =>
    Object.values(object(raw[kind]))
      .flatMap((entry): [day: number, value: Value][] => {
        const event = object(entry);
        const time = number(event['date']);
        const value = toValue(event);
        if (time === null || value === null) return [];
        return [[Math.floor((time + offset(time)) / DAY), value]];
      })
      // Yahoo lists them by time, but those from before 1970 come last.
      .sort(([a], [b]) => a - b);
  const dividends = read('dividends', ({ amount }) => readAmount(number(amount)));
  const splits = read('splits', ({ numerator, denominator }) =>
    readRatio(number(numerator), number(denominator)),
  );
  return dividends.length + splits.length > 0 ? { dividends, splits } : undefined;
}

/** Five digits are enough for all that was ever paid out, and hide the noise of later splits. */
function readAmount(amount: number | null): number | null {
  if (amount === null || amount <= 0) return null;
  return Number(amount.toPrecision(Math.max(5, Math.ceil(Math.log10(amount)))));
}

/** Yahoo also turns spin-offs into splits. A ratio of 1281:1000 is easier to read as 1.281:1. */
function readRatio(numerator: number | null, denominator: number | null): string | null {
  if (!numerator || !denominator || numerator < 0 || denominator < 0) return null;
  const divisor = commonDivisor(numerator, denominator);
  const [after, before] = [numerator / divisor, denominator / divisor];
  const areShort = [after, before].every((count) => Number.isInteger(count) && count <= 100);
  if (areShort) return after === before ? null : `${after}:${before}`;
  const factor = Number((Math.max(after, before) / Math.min(after, before)).toPrecision(4));
  if (factor === 1) return null;
  return after > before ? `${factor}:1` : `1:${factor}`;
}

function commonDivisor(a: number, b: number): number {
  return b === 0 ? a : commonDivisor(b, a % b);
}

/** Funds have a single price per day. It arrives in the evening, first only as the current price. */
function isFund(meta: Json): boolean {
  const type = meta['instrumentType'];
  return type === 'MUTUALFUND' || type === 'MONEYMARKET';
}

/** Futures go on after the closing bell of the stock exchange, which Yahoo counts as theirs. */
function isFuture(meta: Json): boolean {
  return meta['instrumentType'] === 'FUTURE';
}

function isDayOfPrice(meta: Json, utc: number, offset: (time: number) => number): boolean {
  const time = number(meta['regularMarketTime']);
  const dayOf = (moment: number) => Math.floor((moment + offset(moment)) / DAY);
  return time !== null && dayOf(utc) === dayOf(time);
}

/** Start and end of each day's regular trading. */
function regularSessions(meta: Json): [number, number][] {
  const periods = meta['tradingPeriods'];
  // A list of days, or an object with `pre`, `regular` and `post` lists.
  const days = Array.isArray(periods) ? periods : array(object(periods)['regular']);
  return days
    .flat()
    .map((period): [number, number] => [
      number(object(period)['start']) ?? NaN,
      number(object(period)['end']) ?? NaN,
    ])
    .filter(([from, to]) => from < to);
}

function session(meta: Json): Quote['session'] {
  const regular = object(object(meta['currentTradingPeriod'])['regular']);
  const start = number(regular['start']);
  const end = number(regular['end']);
  return start !== null && end !== null ? { start, end } : null;
}

/**
 * What today's change refers to. Yahoo's percentage is right, but rounded, and each of the exact
 * numbers is wrong at times: the bars may lack the day before, currencies have other closes there,
 * and futures repeat the current price.
 */
function previousClose(
  meta: Json,
  price: number,
  before: number | null,
  open: number | null,
): number | null {
  const stated = number(meta['previousClose']);
  // Coins never stop trading, so a day starts where the last one ended. Their percentage is that
  // of the last 24 hours.
  if (meta['instrumentType'] === 'CRYPTOCURRENCY') return stated ?? open;
  const percent = number(meta['regularMarketChangePercent']);
  if (percent === null) return stated ?? before;
  const expected = price / (1 + percent / 100);
  const fullDay = (number(meta['fulldayPrice']) ?? NaN) - (number(meta['fulldayChange']) ?? NaN);
  const agrees = (close: number | null) => close !== null && Math.abs(close / expected - 1) < 1e-4;
  return [stated, before, fullDay].find(agrees) ?? expected;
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
