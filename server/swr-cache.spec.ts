import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SwrCache } from './swr-cache.ts';

const policy = { freshMs: 100, staleMs: 1000 };

describe('SwrCache', () => {
  let time: number;
  let cache: SwrCache<string>;
  beforeEach(() => {
    time = 0;
    cache = new SwrCache<string>(3, () => time);
  });

  it('loads once and then answers from memory while fresh', async () => {
    const load = vi.fn(async () => 'v1');
    expect(await cache.get('a', policy, load)).toEqual({ value: 'v1', state: 'miss' });
    time = 99;
    expect(await cache.get('a', policy, load)).toEqual({ value: 'v1', state: 'hit' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('answers with the stale value at once and refreshes behind it', async () => {
    await cache.get('a', policy, async () => 'old');
    time = 150;
    let finish = (_: string) => {};
    const slow = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    expect(await cache.get('a', policy, slow)).toEqual({ value: 'old', state: 'stale' });
    // Still refreshing: nobody waits and nothing is requested twice.
    expect(await cache.get('a', policy, slow)).toEqual({ value: 'old', state: 'stale' });
    expect(slow).toHaveBeenCalledTimes(1);

    finish('new');
    await vi.waitFor(async () =>
      expect(await cache.get('a', policy, slow)).toEqual({ value: 'new', state: 'hit' }),
    );
  });

  it('waits for a new value once the stale one is too old', async () => {
    await cache.get('a', policy, async () => 'old');
    time = 1100;
    expect(await cache.get('a', policy, async () => 'new')).toEqual({ value: 'new', state: 'miss' });
  });

  it('shares one request between simultaneous callers', async () => {
    const load = vi.fn(async () => 'v');
    await Promise.all([1, 2, 3].map(() => cache.get('a', policy, load)));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps the stale value when a refresh fails', async () => {
    await cache.get('a', policy, async () => 'old');
    time = 150;
    const failing = async () => Promise.reject(new Error('down'));
    expect((await cache.get('a', policy, failing)).value).toBe('old');
    await Promise.resolve();
    expect((await cache.get('a', policy, failing)).value).toBe('old');
  });

  it('passes on a failure and does not remember it', async () => {
    await expect(cache.get('a', policy, async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect((await cache.get('a', policy, async () => 'back')).value).toBe('back');
  });

  it('drops the least recently used entry when full', async () => {
    for (const key of ['a', 'b', 'c']) await cache.get(key, policy, async () => key);
    await cache.get('a', policy, async () => 'unused');
    await cache.get('d', policy, async () => 'd');

    const reload = vi.fn(async () => 'again');
    expect((await cache.get('a', policy, reload)).state).toBe('hit');
    expect((await cache.get('b', policy, reload)).state).toBe('miss');
  });
});
