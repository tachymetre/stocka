import type { Dataset } from '../shared/api.ts';
import { decodeBars } from '../shared/bars.ts';
import { ApiError } from '../server/errors.ts';
import { YahooClient } from '../server/yahoo/client.ts';
import { normalizeChart, normalizeDetails, normalizeSearch } from '../server/yahoo/normalize.ts';

/**
 * Asks the real Yahoo for one of everything.
 *
 * Its API is undocumented and can change any day. All other tests use a
 * simulation, so this is the one to run when real prices look wrong.
 */
const yahoo = new YahooClient({
  queryUrl: process.env['YAHOO_QUERY_URL'],
  cookieUrl: process.env['YAHOO_COOKIE_URL'],
});
let failures = 0;

/** Runs one check and prints what came out. A check returns its result, or throws. */
async function check(name: string, run: () => Promise<string>): Promise<void> {
  const startedAt = performance.now();
  let result: string;
  let mark = '✓';
  try {
    result = await run();
  } catch (error) {
    mark = '✗';
    failures++;
    result = explain(error);
  }
  const milliseconds = `${Math.round(performance.now() - startedAt)} ms`;
  console.log(`${mark} ${name.padEnd(22)} ${milliseconds.padStart(8)}  ${result}`);
}

/** The message together with everything that led to it, down to the network error. */
function explain(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const reason = error instanceof AggregateError ? error.errors[0] : error.cause;
  return [error.message, reason && explain(reason)].filter(Boolean).join(' < ');
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const day = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);
const previousCloses = new Map<string, number | null>();

async function chart(symbol: string, dataset: Dataset, minimum: number, maximum = Infinity): Promise<string> {
  const { quote, bars: encoded, events } = normalizeChart(await yahoo.chart(symbol, dataset));
  const bars = decodeBars(encoded);
  const count = bars.time.length;
  expect(quote.symbol === symbol, `answered for ${quote.symbol}`);
  expect(quote.price > 0, `price ${quote.price}`);
  expect(count >= minimum && count <= maximum, `${count} bars, expected ${minimum} to ${maximum}`);
  expect(Math.abs(bars.close[count - 1] - quote.price) <= 10 ** -quote.decimals, `the last bar ends at ${bars.close[count - 1]}, but the price is ${quote.price}`);
  for (let i = 1; i < count; i++) expect(bars.time[i] > bars.time[i - 1], `bar ${i} is not newer than the one before`);
  const { previousClose } = quote;
  const known = previousCloses.get(symbol) ?? previousClose;
  previousCloses.set(symbol, known);
  expect(previousClose === known, `the previous close is ${previousClose}, but ${known} in another time frame`);
  if (dataset === '1y') {
    // A fund has a single price per day.
    const ofDay = quote.type === 'MUTUALFUND' ? [] : (['open', 'dayHigh', 'dayLow'] as const);
    for (const field of ['previousClose', ...ofDay, 'yearHigh', 'yearLow', 'session'] as const) {
      expect(quote[field] !== null, `no ${field}`);
    }
  }
  const paid = events ? `, ${events.dividends.length} dividends, ${events.splits.length} splits` : '';
  return `${count} bars from ${day(bars.time[0])} to ${day(bars.time[count - 1])}, ${quote.price} ${quote.currency}${paid}`;
}

/** The splits of Apple, which will never change, and roughly the dividends that go with them. */
async function events(): Promise<string> {
  const { dividends = [], splits = [] } = normalizeChart(await yahoo.chart('AAPL', 'max')).events ?? {};
  const ratios = splits.map(([, ratio]) => ratio);
  expect(ratios.join().startsWith('2:1,2:1,2:1,7:1,4:1'), `splits ${ratios}`);
  expect(dividends.length >= 93, `${dividends.length} dividends`);
  const [date, amount] = dividends[dividends.length - 1];
  expect(amount > 0.1 && amount < 5, `the last dividend is ${amount}`);
  return `${splits.length} splits, ${dividends.length} dividends, the last one ${amount} on ${day(date * 86_400)}`;
}

await check('AAPL, 1 day', () => chart('AAPL', '1d', 1, 391));
await check('AAPL, 5 days', () => chart('AAPL', '5d', 100, 400));
await check('AAPL, 1 month', () => chart('AAPL', '1mo', 300, 700));
await check('AAPL, 1 year', () => chart('AAPL', '1y', 250, 276));
await check('AAPL, full history', () => chart('AAPL', 'max', 11_000));
await check('dividends and splits', events);
await check('index', () => chart('^GSPC', '1y', 250, 276));
await check('cryptocurrency', () => chart('BTC-USD', '1y', 379, 382));
await check('currency', () => chart('EURUSD=X', '1y', 260, 282));
await check('Tokyo, 1 day', () => chart('7203.T', '1d', 1, 391));
await check('Tokyo, 1 year', () => chart('7203.T', '1y', 240, 276));
await check('fund, 5 days', () => chart('VFIAX', '5d', 4, 5));
await check('fund, 1 year', () => chart('VFIAX', '1y', 250, 276));
await check('unknown symbol', async () => {
  const error = await yahoo.chart('NOSUCHSYMBOL', '1y').then(() => null, (reason: unknown) => reason);
  expect(error instanceof ApiError && error.code === 'not_found', `expected not_found, got ${error}`);
  return 'not found, as it should be';
});
await check('search', async () => {
  const matches = normalizeSearch(await yahoo.search('apple'));
  expect(matches.some(({ symbol }) => symbol === 'AAPL'), `no AAPL among ${matches.map(({ symbol }) => symbol)}`);
  return `${matches.length} matches for “apple”`;
});
await check('key figures', async () => {
  const details = normalizeDetails(await yahoo.details('AAPL'));
  const missing = Object.entries(details).filter(([name, value]) => value === null && name !== 'bid' && name !== 'ask');
  expect(missing.length === 0, `no ${missing.map(([name]) => name).join(', ')}`);
  return `market cap ${(details.marketCap! / 1e12).toFixed(3)}T, P/E ${details.peRatio}`;
});

console.log(failures === 0 ? '\nYahoo works as expected.' : `\n${failures} of these checks failed.`);
process.exitCode = failures === 0 ? 0 : 1;
