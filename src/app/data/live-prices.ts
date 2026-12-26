import { Injector, Service, computed, effect, inject, signal, untracked } from '@angular/core';
import { QuoteStore } from './quote-store';
import { isOpen, tradedNow } from './trading-hours';
import { WatchlistStore } from './watchlist-store';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** A page begins with what the server remembers, and that can be some minutes old. */
const FIRST_PAUSE = SECOND;
/** Yahoo has a new price every few seconds. This is often enough to see how a stock moves. */
const PAUSE = 15 * SECOND;
/** Yahoo gets twenty questions a minute at most, no matter how much is on the screen. */
const PAUSE_PER_STOCK = 3 * SECOND;
/** The pause doubles with every failure, up to this. */
const LONGEST_PAUSE = 5 * MINUTE;
/** How often to look at closed exchanges as well, because a new day may have begun there. */
const PAUSE_WHEN_CLOSED = 10 * MINUTE;

/**
 * Keeps the prices on the screen up to date while an exchange is open and somebody can see them.
 *
 * It only decides when that has to happen. What there is to ask for is up to the stores.
 */
@Service()
export class LivePrices {
  readonly #injector = inject(Injector);
  readonly #page = inject(QuoteStore);
  readonly #watchlist = inject(WatchlistStore);

  readonly #isPaused = signal(false);
  readonly #now = signal(Date.now() / 1000);
  readonly #shown = computed(() => (this.#page.lookup() ? this.#page : this.#watchlist));
  #timer = 0;
  #refreshedAt = 0;
  /** The last time that this included closed exchanges. */
  #lookedAt = 0;
  /** Nothing has been refreshed since this page was opened. */
  #isNew = true;
  #failures = 0;
  #isRefreshing = false;

  /** Someone wants to look at the prices in peace. */
  readonly isPaused = this.#isPaused.asReadonly();
  /** The time in UTC seconds, for everything that depends on trading hours. It ticks with the prices. */
  readonly now = this.#now.asReadonly();
  /** Whether anything on the screen can be traded right now. */
  readonly isOpen = computed(() =>
    this.#shown()
      .sessions()
      .some((session) => isOpen(session, this.#now())),
  );

  /** Begins to follow the market. There is none during prerendering. */
  start(): void {
    const options = { injector: this.#injector };
    // Begins again with every page, and once more when a slow one has arrived.
    effect(() => {
      this.#page.lookup();
      this.#page.isLoading();
      this.#refreshedAt = this.#lookedAt = Date.now();
      this.#isNew = true;
      this.#failures = 0;
      untracked(() => this.#plan());
    }, options);
    effect(() => {
      this.#shown().sessions();
      this.#isPaused();
      untracked(() => this.#plan());
    }, options);
    document.addEventListener('visibilitychange', () => this.#plan());
    // While a computer sleeps, no pause gets shorter. This is how it wakes up.
    window.addEventListener('focus', () => this.#plan());
    window.addEventListener('online', () => {
      this.#failures = 0;
      this.#plan();
    });
  }

  toggle(): void {
    this.#isPaused.update((isPaused) => !isPaused);
  }

  #plan(): void {
    clearTimeout(this.#timer);
    this.#now.set(Date.now() / 1000);
    const sessions = this.#shown().sessions();
    const isWaiting = this.#page.isLoading() || sessions.length === 0;
    const isIdle = this.#isPaused() || document.hidden || isWaiting;
    // After a refresh, there will be a new plan anyway.
    if (isIdle || this.#isRefreshing) return;

    const traded = tradedNow(sessions, (session) => session, this.#now()).length;
    const pause = Math.max(PAUSE, traded * PAUSE_PER_STOCK) * 2 ** this.#failures;
    const next = this.#isNew ? FIRST_PAUSE : Math.min(pause, LONGEST_PAUSE);
    const openings = sessions.map((session) => (session?.start ?? 0) * SECOND);
    const due =
      traded > 0
        ? this.#refreshedAt + next
        : Math.min(
            this.#lookedAt + PAUSE_WHEN_CLOSED,
            ...openings.filter((opening) => opening > Date.now()),
          );
    this.#timer = window.setTimeout(() => void this.#refresh(), Math.max(0, due - Date.now()));
  }

  async #refresh(): Promise<void> {
    const lookup = this.#page.lookup();
    const withClosed = Date.now() >= this.#lookedAt + PAUSE_WHEN_CLOSED;
    this.#isRefreshing = true;
    const isFine = await this.#shown()
      .refresh({ withClosed })
      .catch((error: unknown) => {
        // A bug, but no reason to stop following the prices.
        console.error(error);
        return false;
      });
    this.#isRefreshing = false;
    // By now, someone may be looking at something else, and that begins with a pause of its own.
    if (lookup === this.#page.lookup()) {
      this.#isNew = false;
      // On a slow connection, there is a pause between an answer and the next question as well.
      this.#refreshedAt = Date.now();
      if (withClosed) this.#lookedAt = this.#refreshedAt;
      this.#failures = isFine ? 0 : this.#failures + 1;
    }
    this.#plan();
  }
}
