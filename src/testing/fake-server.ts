import { encodeBars } from '../../shared/bars';
import type { Bars, ClockOffsets } from '../../shared/bars';
import type {
  ChartResponse,
  Dataset,
  ErrorCode,
  ErrorResponse,
  Overview,
  OverviewLine,
  Quote,
  QuoteDetails,
  SearchMatch,
  StockEvents,
} from '../../shared/api';
import { at, barsAt, tradingMinutes, weekdays } from './sample-bars';

const HISTORY = weekdays('2016-01-04', '2026-12-23');
const DAYS: Record<Dataset, readonly number[]> = {
  '1d': tradingMinutes(['2026-12-23'], 5),
  '5d': tradingMinutes(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'], 30),
  '1mo': weekdays('2026-11-23', '2026-12-23'),
  '1y': weekdays('2025-12-23', '2026-12-23'),
  max: HISTORY,
};

export function sampleQuote(quote: Partial<Quote> = {}): Quote {
  return {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NasdaqGS',
    currency: 'USD',
    type: 'EQUITY',
    decimals: 2,
    price: 273.5,
    previousClose: 270,
    open: 271,
    dayHigh: 275,
    dayLow: 269,
    volume: 59_554_756,
    yearHigh: 300,
    yearLow: 200,
    time: at('2026-12-23 16:00'),
    zone: 'EST',
    session: null,
    ...quote,
  };
}

export function sampleDetails(details: Partial<QuoteDetails> = {}): QuoteDetails {
  return {
    bid: 273.4,
    ask: 273.6,
    marketCap: 4_012_345_000_000,
    averageVolume: 48_210_000,
    peRatio: 36.62,
    eps: 7.47,
    beta: 1.107,
    dividendRate: 1.04,
    dividendYield: 0.0038,
    targetPrice: 287.71,
    earningsDate: at('2027-01-28'),
    exDividendDate: at('2026-11-09'),
    sector: 'Technology',
    industry: 'Consumer Electronics',
    ...details,
  };
}

export function sampleOverview(overview: Partial<Overview> = {}): Overview {
  return {
    symbol: 'AAPL',
    currency: 'USD',
    decimals: 2,
    price: 273.5,
    previousClose: 270,
    session: null,
    trend: [20, 0, 60, 100, 80],
    ...overview,
  };
}

type Answer = () => Response | Promise<Response>;

/** Answers `fetch` in place of the API server, in the same format. */
export class FakeServer {
  /** Every URL that was asked for, in order. */
  readonly requests: string[] = [];
  /** Those of them that asked for news instead of what somebody remembers. */
  readonly liveRequests: string[] = [];
  readonly #answers = new Map<string, Answer>();
  readonly #overviews = new Map<string, OverviewLine>();
  #answerOverviews: Answer | null = null;

  constructor() {
    vi.stubGlobal('fetch', async (url: string, { cache }: RequestInit = {}) => {
      this.requests.push(url);
      if (cache === 'no-cache') this.liveRequests.push(url);
      if (url.startsWith('/api/overview?')) {
        return this.#answerOverviews?.() ?? this.#sendOverviews(url);
      }
      const answer = this.#answers.get(url);
      return answer ? answer() : failure('not_found', 404);
    });
  }

  countOf(url: string): number {
    return this.requests.filter((request) => request === url).length;
  }

  /** Publishes a stock with prices in every time frame and all details. */
  stock(quote: Partial<Quote> = {}, details = sampleDetails()): void {
    const full = sampleQuote(quote);
    for (const [dataset, times] of Object.entries(DAYS)) {
      this.chart(full, dataset as Dataset, barsAt(times));
    }
    this.answer(`/api/details/${encodeURIComponent(full.symbol)}`, details);
    const { symbol, currency, decimals, price, previousClose } = full;
    this.overview(sampleOverview({ symbol, currency, decimals, price, previousClose }));
  }

  /** Publishes a line for lists of stocks. */
  overview(overview: Overview): void {
    this.#overviews.set(overview.symbol, overview);
  }

  failOverview(symbol: string, code: ErrorCode): void {
    this.#overviews.set(symbol, { symbol, error: { code, message: `Message for ${code}.` } });
  }

  /** Any other way to answer whoever asks for a list. */
  useOverviews(answer: Answer): void {
    this.#answerOverviews = answer;
  }

  #sendOverviews(url: string): Response {
    const symbols = new URL(url, 'http://localhost').searchParams.get('symbols')!.split(',');
    const lines = symbols.map((symbol): OverviewLine => {
      const error = { code: 'not_found', message: 'Message for not_found.' } as const;
      return this.#overviews.get(symbol) ?? { symbol, error };
    });
    return new Response(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  }

  chart(
    quote: Quote,
    dataset: Dataset,
    bars: Bars,
    offsets?: ClockOffsets,
    events?: StockEvents,
  ): void {
    const encoded = encodeBars(bars, 60, 10 ** quote.decimals);
    const body: ChartResponse = { quote, bars: encoded, offsets, events };
    this.answer(chartUrl(quote.symbol, dataset), body);
  }

  matches(text: string, matches: readonly SearchMatch[]): void {
    this.answer(`/api/search?q=${encodeURIComponent(text)}`, matches);
  }

  /** Gives the same answer at a second address. */
  alias(url: string, original: string): void {
    this.#answers.set(url, () => this.#answers.get(original)!());
  }

  answer(url: string, body: unknown): void {
    // Any text that only is the same when the content is.
    const etag = `"${btoa(encodeURIComponent(JSON.stringify(body)))}"`;
    this.#answers.set(url, () => Response.json(body, { headers: { etag } }));
  }

  fail(url: string, code: ErrorCode = 'upstream', status = 502): void {
    this.#answers.set(url, () => failure(code, status));
  }

  /** Any other way to answer, or not to answer at all. */
  use(url: string, answer: Answer): void {
    this.#answers.set(url, answer);
  }

  /** Keeps an answer back until the returned function is called. */
  hold(url: string): () => void {
    const answer = this.#answers.get(url)!;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    this.#answers.set(url, async () => {
      await released;
      return answer();
    });
    return release;
  }
}

export function chartUrl(symbol: string, dataset: Dataset): string {
  return `/api/chart/${encodeURIComponent(symbol)}?range=${dataset}`;
}

function failure(code: ErrorCode, status: number): Response {
  const body: ErrorResponse = { error: { code, message: `Message for ${code}.` } };
  return Response.json(body, { status });
}

/** Lets everything happen that does not wait for a timer or for a held answer. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve));
}
