import { Service } from '@angular/core';
import type {
  ChartResponse,
  Dataset,
  ErrorCode,
  ErrorResponse,
  OverviewLine,
  Quote,
  QuoteDetails,
  SearchMatch,
} from '../../../shared/api';
import { decodeBars } from '../../../shared/bars';
import type { Bars, ClockOffsets } from '../../../shared/bars';

export interface Chart {
  readonly quote: Quote;
  readonly bars: Bars;
  readonly offsets?: ClockOffsets;
}

/** A failure that can be explained to the person in front of the screen. */
export class MarketError extends Error {
  constructor(
    readonly code: ErrorCode | 'offline',
    message: string,
  ) {
    super(message);
  }
}

/** In places where there is only room for a word or two. Only what failed can work next time. */
export type Problem = 'no prices' | 'failed';

export function describeProblem(code: MarketError['code']): Problem {
  return code === 'not_found' || code === 'bad_request' ? 'no prices' : 'failed';
}

/** What the server sent, before anyone has looked at it. */
interface Answer {
  readonly ok: boolean;
  readonly text: string;
}

declare global {
  interface Window {
    /** The price request that index.html sends before any of this code has arrived. */
    earlyChart?: {
      readonly url: string;
      readonly answer: Promise<Answer>;
      /** The same answer, as soon as it is complete. */
      readonly arrived?: Answer;
    };
    /** The same for the stocks on the start page. Its lines are read as they come. */
    earlyList?: { readonly url: string; readonly answer: Promise<Response> };
  }
}

/** The server has a cache of its own, so this one mostly saves the trip. */
const FRESH_MS = 30_000;
/** A full history takes about half a megabyte once it is decoded. */
const MAX_ENTRIES = 60;
const TIMEOUT_MS = 20_000;

interface Entry {
  readonly value: unknown;
  /** By `Date`, because `performance.now()` stands still while a computer sleeps. */
  readonly receivedAt: number;
}

/**
 * Fetches market data and remembers it.
 *
 * `peek` methods answer immediately with whatever is in memory, however old. The
 * others return a promise for data that is at most half a minute old. Requests
 * for the same thing share one trip, so prefetching never costs a second one.
 */
@Service()
export class MarketApi {
  readonly #entries = new Map<string, Entry>();
  readonly #pending = new Map<string, Promise<unknown>>();

  constructor() {
    // There is no window during prerendering.
    const early = globalThis.window?.earlyChart;
    if (!early?.arrived) return;
    try {
      // Prices that were faster than this code can be part of the first picture.
      this.#remember(early.url, read(early.arrived, toChart));
      delete window.earlyChart;
    } catch {
      // Whoever asks for the chart gets to know why there is none.
    }
  }

  chart(symbol: string, dataset: Dataset): Promise<Chart> {
    return this.#load(chartUrl(symbol, dataset), toChart);
  }

  peekChart(symbol: string, dataset: Dataset): Chart | undefined {
    return this.#peek(chartUrl(symbol, dataset));
  }

  details(symbol: string): Promise<QuoteDetails> {
    return this.#load(detailsUrl(symbol));
  }

  peekDetails(symbol: string): QuoteDetails | undefined {
    return this.#peek(detailsUrl(symbol));
  }

  search(text: string): Promise<readonly SearchMatch[]> {
    return this.#load(searchUrl(text));
  }

  peekSearch(text: string): readonly SearchMatch[] | undefined {
    return this.#peek(searchUrl(text));
  }

  /** Hands on a line for each of these stocks, as soon as it is there. */
  async overviews(
    symbols: readonly string[],
    onLine: (line: OverviewLine) => void,
  ): Promise<void> {
    const url = `/api/overview?symbols=${encodeURIComponent(symbols.join(','))}`;
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const { ok, body } = await (takeEarlyList(url) ?? fetch(url, { signal }));
    if (ok && body) await readLines(body, (line) => onLine(JSON.parse(line)));
  }

  /** Gets a chart ready because it will probably be wanted next. */
  prefetchChart(symbol: string, dataset: Dataset): void {
    // Whoever really wants the chart will ask again and get to see the error.
    this.chart(symbol, dataset).catch(() => {});
  }

  #peek<T>(url: string): T | undefined {
    return this.#entries.get(url)?.value as T | undefined;
  }

  #load<Received, T = Received>(
    url: string,
    parse = (body: Received) => body as unknown as T,
  ): Promise<T> {
    const known = this.#entries.get(url);
    if (known && Date.now() - known.receivedAt < FRESH_MS) {
      return Promise.resolve(known.value as T);
    }
    let pending = this.#pending.get(url);
    if (!pending) {
      pending = request(url, parse)
        .then((value) => {
          this.#remember(url, value);
          return value;
        })
        .finally(() => this.#pending.delete(url));
      this.#pending.set(url, pending);
    }
    return pending as Promise<T>;
  }

  #remember(url: string, value: unknown): void {
    // A map keeps insertion order, so the first key is the oldest entry.
    this.#entries.delete(url);
    this.#entries.set(url, { value, receivedAt: Date.now() });
    if (this.#entries.size > MAX_ENTRIES) {
      this.#entries.delete(this.#entries.keys().next().value!);
    }
  }
}

function chartUrl(symbol: string, dataset: Dataset): string {
  return `/api/chart/${encodeURIComponent(symbol)}?range=${dataset}`;
}

function detailsUrl(symbol: string): string {
  return `/api/details/${encodeURIComponent(symbol)}`;
}

function searchUrl(text: string): string {
  return `/api/search?q=${encodeURIComponent(text.trim().toLowerCase())}`;
}

function toChart({ quote, bars, offsets }: ChartResponse): Chart {
  return { quote, bars: decodeBars(bars), offsets };
}

async function request<Received, T>(url: string, parse: (body: Received) => T): Promise<T> {
  let answer: Answer;
  try {
    answer = await (takeEarlyAnswer(url) ?? ask(url));
  } catch (error) {
    throw error instanceof DOMException && error.name === 'TimeoutError'
      ? new MarketError('timeout', 'The server took too long to answer.')
      : new MarketError('offline', 'The server cannot be reached.');
  }
  return read(answer, parse);
}

async function ask(url: string): Promise<Answer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { ok: response.ok, text: await response.text() };
}

function read<Received, T>({ ok, text }: Answer, parse: (body: Received) => T): T {
  let problem: ErrorResponse['error'] | undefined;
  try {
    const body = JSON.parse(text);
    if (ok) return parse(body);
    problem = (body as ErrorResponse).error;
  } catch {
    // Not JSON, or not what was expected. `ng serve` answers like this when the API is not running.
  }
  throw new MarketError(
    problem?.code ?? 'upstream',
    problem?.message ?? 'The server sent an answer that makes no sense.',
  );
}

/** The pieces of a stream end anywhere, even in the middle of a character. */
async function readLines(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  onLine: (line: string) => void,
): Promise<void> {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    lines.forEach(onLine);
  }
}

function takeEarlyList(url: string): Promise<Response> | null {
  const early = window.earlyList;
  // It can only be read once, and nobody else will want another list.
  delete window.earlyList;
  return early?.url === url ? early.answer : null;
}

function takeEarlyAnswer(url: string): Promise<Answer> | null {
  const early = window.earlyChart;
  if (early?.url !== url) return null;
  delete window.earlyChart;
  return early.answer;
}
