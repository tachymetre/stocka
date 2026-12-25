import { Service, computed, inject, signal } from '@angular/core';
import { MAX_OVERVIEWS, SYMBOL_PATTERN } from '../../../shared/api';
import type { Overview, OverviewLine } from '../../../shared/api';
import { MarketApi, describeProblem } from './market-api';
import type { Problem } from './market-api';
import { tradedNow } from './trading-hours';

export interface Watched {
  readonly symbol: string;
  readonly name: string;
}

/** What everyone starts with. These lines are already part of the prerendered page. */
export const EXAMPLES: readonly Watched[] = [
  { symbol: 'AAPL', name: 'Apple Inc.' },
  { symbol: 'MSFT', name: 'Microsoft Corporation' },
  { symbol: 'GOOG', name: 'Alphabet Inc.' },
  { symbol: 'SPY', name: 'S&P 500 ETF' },
  { symbol: '^GSPC', name: 'S&P 500' },
  { symbol: 'BTC-USD', name: 'Bitcoin USD' },
];

/** Other applications under development use the same `localhost`. index.html knows this name, too. */
const KEY = 'stocka-watchlist';
const FRESH_MS = 30_000;

/**
 * The stocks on the start page.
 *
 * The list is saved in this browser and nowhere else, and is the same in all of its tabs. The
 * server only gets to know it when someone asks for the prices.
 */
@Service()
export class WatchlistStore {
  readonly #api = inject(MarketApi);
  readonly #stocks = signal(readSaved());
  readonly #overviews = signal<ReadonlyMap<string, Overview>>(new Map());
  readonly #problems = signal<ReadonlyMap<string, Problem>>(new Map());
  readonly #receivedAt = new Map<string, number>();
  /** Asked for, but not answered yet. */
  readonly #awaited = new Set<string>();

  /** The latest addition comes first. */
  readonly stocks = this.#stocks.asReadonly();
  readonly isFull = computed(() => this.#stocks().length >= MAX_OVERVIEWS);
  /** The latest known prices by symbol. */
  readonly overviews = this.#overviews.asReadonly();
  /** Why there are no prices, by symbol. */
  readonly problems = this.#problems.asReadonly();
  /** The trading hours of every stock, as far as they are known. */
  readonly sessions = computed(() => this.#stocks().map(({ symbol }) => this.#sessionOf(symbol)));

  constructor() {
    // Another tab has changed the list, or everything was deleted.
    globalThis.window?.addEventListener('storage', ({ key }) => {
      if (key === KEY || key === null) this.#stocks.set(readSaved());
    });
  }

  has(symbol: string): boolean {
    return this.#stocks().some((stock) => stock.symbol === symbol);
  }

  add({ symbol, name }: Watched): void {
    if (!this.has(symbol) && !this.isFull()) this.#save([{ symbol, name }, ...this.#stocks()]);
  }

  remove(symbol: string): void {
    this.#save(this.#stocks().filter((stock) => stock.symbol !== symbol));
  }

  restoreExamples(): void {
    this.#save(EXAMPLES);
  }

  /** Asks for all prices that are missing or old. */
  async load(): Promise<void> {
    const symbols = this.#symbols().filter((symbol) => this.#isOld(symbol));
    if (symbols.length === 0) return;
    this.#problems.update((problems) => without(problems, symbols));
    await this.#ask(symbols);
  }

  /**
   * Asks for news about everything that is traded right now, and changes nothing else. Returns
   * false when that fails.
   */
  refresh(): Promise<boolean> {
    const symbols = this.#symbols();
    const traded = tradedNow(symbols, (symbol) => this.#sessionOf(symbol), Date.now() / 1000);
    const failed = symbols.filter((symbol) => this.#problems().get(symbol) === 'failed');
    const asked = [...traded, ...failed];
    // When all exchanges are closed, a new day may have begun without anyone knowing its hours.
    return this.#ask(asked.length > 0 ? asked : symbols, { isLive: true });
  }

  #symbols(): string[] {
    return this.#stocks().map(({ symbol }) => symbol);
  }

  #sessionOf(symbol: string): Overview['session'] {
    return this.#overviews().get(symbol)?.session ?? null;
  }

  /** Returns false when an answer is missing. */
  async #ask(wanted: readonly string[], options?: { isLive: boolean }): Promise<boolean> {
    const symbols = wanted.filter((symbol) => !this.#awaited.has(symbol));
    if (symbols.length === 0) return true;
    const unanswered = new Set(symbols);
    let isComplete = true;
    for (const symbol of symbols) this.#awaited.add(symbol);
    const receive = (line: OverviewLine) => {
      unanswered.delete(line.symbol);
      if (!('error' in line)) {
        this.#receive(line);
        return;
      }
      const problem = describeProblem(line.error.code);
      if (problem === 'failed') isComplete = false;
      this.#miss(line.symbol, problem);
    };
    await this.#api.overviews(symbols, receive, options).catch(() => {});
    // The answer has ended. Whoever is not part of it would wait forever.
    for (const symbol of unanswered) this.#miss(symbol, 'failed');
    return isComplete && unanswered.size === 0;
  }

  #isOld(symbol: string): boolean {
    return Date.now() - (this.#receivedAt.get(symbol) ?? 0) >= FRESH_MS;
  }

  #receive(line: Overview): void {
    const { symbol } = line;
    this.#awaited.delete(symbol);
    this.#receivedAt.set(symbol, Date.now());
    if (this.#problems().has(symbol)) {
      this.#problems.update((problems) => without(problems, [symbol]));
    }
    // Most of the time, only some of the prices are new.
    if (JSON.stringify(line) === JSON.stringify(this.#overviews().get(symbol))) return;
    this.#overviews.update((overviews) => new Map(overviews).set(symbol, line));
  }

  #miss(symbol: string, problem: Problem): void {
    this.#awaited.delete(symbol);
    // An old price is better than none.
    if (this.#overviews().has(symbol) || this.#problems().get(symbol) === problem) return;
    this.#problems.update((problems) => new Map(problems).set(symbol, problem));
  }

  #save(stocks: readonly Watched[]): void {
    this.#stocks.set(stocks);
    try {
      if (stocks === EXAMPLES) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, JSON.stringify(stocks));
    } catch {
      // Then the list only lasts as long as this visit.
    }
  }
}

function readSaved(): readonly Watched[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (Array.isArray(saved)) {
      const stocks = new Map<string, Watched>();
      for (const { symbol, name } of saved.filter(isWatched)) {
        if (!stocks.has(symbol)) stocks.set(symbol, { symbol, name });
      }
      return [...stocks.values()].slice(0, MAX_OVERVIEWS);
    }
  } catch {
    // There is no storage, the browser keeps it back, or this is not what was saved there.
  }
  return EXAMPLES;
}

function isWatched(value: unknown): value is Watched {
  const { symbol, name } = (value ?? {}) as Partial<Record<keyof Watched, unknown>>;
  return typeof symbol === 'string' && SYMBOL_PATTERN.test(symbol) && typeof name === 'string';
}

function without<T>(map: ReadonlyMap<string, T>, keys: readonly string[]): Map<string, T> {
  return new Map([...map].filter(([key]) => !keys.includes(key)));
}
