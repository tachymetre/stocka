export interface CachePolicy {
  /** Served without asking anyone. */
  readonly freshMs: number;
  /** After that, still served at once while a refresh runs in the background. */
  readonly staleMs: number;
  /** Whether a value that is even older is better than this failure to get a new one. */
  readonly survives?: (error: unknown, ageMs: number) => boolean;
}

export type CacheState = 'hit' | 'stale' | 'miss' | 'fallback';

interface Entry<T> {
  readonly value: T;
  readonly storedAt: number;
}

/**
 * Stale-while-revalidate cache.
 *
 * Callers wait for the upstream only when there is nothing usable in memory, and
 * simultaneous callers for the same key share a single upstream request.
 */
export class SwrCache<T> {
  readonly #entries = new Map<string, Entry<T>>();
  readonly #loading = new Map<string, Promise<T>>();
  readonly #maxEntries: number;
  readonly #now: () => number;

  constructor(maxEntries: number, now: () => number = Date.now) {
    this.#maxEntries = maxEntries;
    this.#now = now;
  }

  async get(
    key: string,
    policy: CachePolicy,
    load: () => Promise<T>,
  ): Promise<{ value: T; state: CacheState }> {
    const entry = this.#entries.get(key);
    if (entry) {
      const age = this.#now() - entry.storedAt;
      if (age < policy.freshMs + policy.staleMs) {
        // Re-inserting moves the key to the end: a Map iterates oldest first.
        this.#entries.delete(key);
        this.#entries.set(key, entry);
        if (age < policy.freshMs) return { value: entry.value, state: 'hit' };
        // A failed refresh keeps the old value; the next caller tries again.
        this.#load(key, load).catch(() => undefined);
        return { value: entry.value, state: 'stale' };
      }
    }
    try {
      return { value: await this.#load(key, load), state: 'miss' };
    } catch (error) {
      if (!entry || !policy.survives?.(error, this.#now() - entry.storedAt)) throw error;
      return { value: entry.value, state: 'fallback' };
    }
  }

  #load(key: string, load: () => Promise<T>): Promise<T> {
    const running = this.#loading.get(key);
    if (running) return running;

    const promise = load()
      .then((value) => {
        this.#store(key, value);
        return value;
      })
      .finally(() => this.#loading.delete(key));
    this.#loading.set(key, promise);
    return promise;
  }

  #store(key: string, value: T): void {
    this.#entries.delete(key);
    this.#entries.set(key, { value, storedAt: this.#now() });
    if (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }
}
