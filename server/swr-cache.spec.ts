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

  describe('with values that survive some failures', () => {
    const survives = vi.fn((error: unknown, ageMs: number) => ageMs < 5000 && String(error).includes('down'));
    const lasting = { ...policy, survives };
    const failWith = (message: string) => async () => Promise.reject(new Error(message));
    beforeEach(() => cache.get('a', lasting, async () => 'old'));

    it('returns to them when a new value cannot be had', async () => {
      time = 4999;
      expect(await cache.get('a', lasting, failWith('down'))).toEqual({ value: 'old', state: 'fallback' });
      // It never counts as new, so the next caller asks again.
      expect(await cache.get('a', lasting, async () => 'new')).toEqual({ value: 'new', state: 'miss' });
    });

    it('passes on the failure when they are too old, or when it is of another kind', async () => {
      time = 4999;
      await expect(cache.get('a', lasting, failWith('gone'))).rejects.toThrow('gone');
      time = 5000;
      await expect(cache.get('a', lasting, failWith('down'))).rejects.toThrow('down');
    });

    it('does not offer them to those who want nothing old', async () => {
      time = 2000;
      await expect(cache.get('a', policy, failWith('down'))).rejects.toThrow('down');
    });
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
