import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Quote } from '../../../shared/api';
import { LivePrices } from './live-prices';
import { QuoteStore } from './quote-store';
import { WatchlistStore } from './watchlist-store';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const NOON = Date.UTC(2026, 11, 23, 17);

type Session = Quote['session'];
/** Trading hours, relative to noon. */
const session = (from: number, to: number): Session => ({
  start: (NOON + from) / 1000,
  end: (NOON + to) / 1000,
});
const OPEN = session(-2 * HOUR, 4 * HOUR);
const CLOSED = session(-10 * HOUR, -4 * HOUR);

/** Stands for one of the two stores: what it shows, and how often it was asked to refresh. */
function fakeStore(sessions: Session[]) {
  return {
    lookup: signal<object | null>(null),
    isLoading: signal(false),
    sessions: signal(sessions),
    refresh: vi.fn(async (_: { withClosed: boolean }) => true),
  };
}

let page: ReturnType<typeof fakeStore>;
let list: ReturnType<typeof fakeStore>;
let live: LivePrices;
let isHidden: boolean;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOON - SECOND, toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  isHidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden);
  page = fakeStore([]);
  list = fakeStore([OPEN]);
  TestBed.configureTestingModule({
    providers: [
      { provide: QuoteStore, useValue: page },
      { provide: WatchlistStore, useValue: list },
    ],
  });
  live = TestBed.inject(LivePrices);
  live.start();
  TestBed.tick();
  // The first look at a new page comes early. From then on, it is noon.
  await pass(SECOND);
  expect(list.refresh).toHaveBeenCalledOnce();
  list.refresh.mockClear();
});

/** Lets time go by, and everything happen that is due. */
async function pass(milliseconds: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(milliseconds);
  TestBed.tick();
}

/** How often a store was asked to refresh while time went by. */
async function refreshesIn(milliseconds: number, store = list): Promise<number> {
  const before = store.refresh.mock.calls.length;
  await pass(milliseconds);
  return store.refresh.mock.calls.length - before;
}

function setHidden(hidden: boolean): void {
  isHidden = hidden;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('LivePrices', () => {
  it('asks for news every 15 seconds while an exchange is open', async () => {
    expect(await refreshesIn(15 * SECOND - 1)).toBe(0);
    expect(await refreshesIn(1)).toBe(1);
    expect(await refreshesIn(MINUTE)).toBe(4);
    expect(live.isOpen()).toBe(true);
  });

  it('is about what is on the screen', async () => {
    await pass(10 * SECOND);
    page.sessions.set([OPEN]);
    page.lookup.set({});
    TestBed.tick();
    expect(await refreshesIn(MINUTE, page)).toBe(4);
    expect(list.refresh).not.toHaveBeenCalled();
    page.lookup.set(null);
    TestBed.tick();
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('looks early at a new page, because the server may only remember old prices', async () => {
    page.sessions.set([OPEN]);
    // Another stock, and then another time frame.
    for (let i = 0; i < 2; i++) {
      page.lookup.set({});
      TestBed.tick();
      expect(await refreshesIn(SECOND - 1, page)).toBe(0);
      expect(await refreshesIn(1, page)).toBe(1);
      expect(await refreshesIn(15 * SECOND - 1, page)).toBe(0);
      expect(await refreshesIn(1, page)).toBe(1);
    }
  });

  it('waits for a slow page to arrive', async () => {
    page.sessions.set([OPEN]);
    page.lookup.set({});
    page.isLoading.set(true);
    TestBed.tick();
    // Until then, there is still the last stock on the screen.
    expect(live.isOpen()).toBe(true);
    expect(await refreshesIn(20 * SECOND, page)).toBe(0);
    page.isLoading.set(false);
    TestBed.tick();
    expect(await refreshesIn(SECOND - 1, page)).toBe(0);
    expect(await refreshesIn(1, page)).toBe(1);
  });

  it('knows an exchange is open as soon as the first price arrives', async () => {
    page.lookup.set({});
    TestBed.tick();
    expect(live.isOpen()).toBe(false);
    await pass(4 * SECOND);
    page.sessions.set([OPEN]);
    TestBed.tick();
    expect(live.isOpen()).toBe(true);
    expect(await refreshesIn(0, page)).toBe(1);
  });

  it('asks less often for longer lists', async () => {
    const often = async (count: number) => {
      list.sessions.set(Array.from({ length: count }, () => OPEN));
      TestBed.tick();
      await pass(2 * MINUTE);
      return refreshesIn(6 * MINUTE);
    };
    expect(await often(5)).toBe(24);
    expect(await often(10)).toBe(12);
    expect(await often(30)).toBe(4);
    // Only those that are traded count.
    list.sessions.set([OPEN, ...Array.from({ length: 29 }, () => CLOSED)]);
    TestBed.tick();
    await pass(2 * MINUTE);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('rests while nobody can see the page, and catches up right after', async () => {
    setHidden(true);
    expect(await refreshesIn(HOUR)).toBe(0);
    setHidden(false);
    expect(await refreshesIn(0)).toBe(1);
    expect(await refreshesIn(MINUTE)).toBe(4);
    // A short look at something else changes nothing.
    await pass(5 * SECOND);
    setHidden(true);
    await pass(2 * SECOND);
    setHidden(false);
    expect(await refreshesIn(8 * SECOND - 1)).toBe(0);
    expect(await refreshesIn(1)).toBe(1);
  });

  it('can be paused', async () => {
    live.toggle();
    TestBed.tick();
    expect(live.isPaused()).toBe(true);
    expect(await refreshesIn(HOUR)).toBe(0);
    // Not even a look at another window changes that.
    setHidden(true);
    setHidden(false);
    expect(await refreshesIn(HOUR)).toBe(0);
    live.toggle();
    TestBed.tick();
    expect(await refreshesIn(0)).toBe(1);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('stays awake for half an hour after the closing bell', async () => {
    list.sessions.set([session(-6 * HOUR, 20 * SECOND)]);
    TestBed.tick();
    expect(await refreshesIn(MINUTE)).toBe(4);
    expect(live.isOpen()).toBe(false);
    await pass(28 * MINUTE);
    expect(await refreshesIn(MINUTE)).toBe(4);
    await pass(2 * MINUTE);
    expect(await refreshesIn(20 * MINUTE)).toBe(2);
  });

  it('looks every ten minutes whether a new day has begun', async () => {
    list.sessions.set([CLOSED, null]);
    TestBed.tick();
    // The page was opened one second before noon.
    expect(await refreshesIn(10 * MINUTE - SECOND - 1)).toBe(0);
    expect(await refreshesIn(1)).toBe(1);
    expect(await refreshesIn(HOUR)).toBe(6);
    // It has.
    list.sessions.set([session(HOUR, 8 * HOUR)]);
    TestBed.tick();
    expect(await refreshesIn(MINUTE)).toBeGreaterThanOrEqual(3);
  });

  it('also looks at closed exchanges every ten minutes while others are open', async () => {
    // Bitcoin never sleeps, but that is no reason to miss the next morning in New York.
    list.sessions.set([OPEN, CLOSED]);
    TestBed.tick();
    const looks = () => list.refresh.mock.calls.filter(([{ withClosed }]) => withClosed).length;
    expect(await refreshesIn(10 * MINUTE - 1)).toBe(39);
    expect(looks()).toBe(0);
    expect(await refreshesIn(1)).toBe(1);
    expect(looks()).toBe(1);
    await pass(HOUR);
    expect(looks()).toBe(7);
    // The page of a stock has just asked for everything itself.
    page.sessions.set([OPEN]);
    page.lookup.set({});
    TestBed.tick();
    await pass(10 * MINUTE);
    expect(page.refresh).not.toHaveBeenCalledWith({ withClosed: true });
    await pass(SECOND);
    expect(page.refresh).toHaveBeenLastCalledWith({ withClosed: true });
  });

  it('does not look at closed exchanges more often when that fails', async () => {
    list.sessions.set([CLOSED]);
    list.refresh.mockImplementation(async () => false);
    TestBed.tick();
    expect(await refreshesIn(HOUR)).toBe(6);
  });

  it('is there for the opening bell when it knows the time', async () => {
    list.sessions.set([session(4 * MINUTE, 6 * HOUR)]);
    TestBed.tick();
    expect(await refreshesIn(4 * MINUTE - 1)).toBe(0);
    expect(live.isOpen()).toBe(false);
    expect(await refreshesIn(1)).toBe(1);
    expect(live.isOpen()).toBe(true);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('waits longer and longer while nobody answers', async () => {
    list.refresh.mockImplementation(async () => false);
    const pauses: number[] = [];
    for (let last = NOON; pauses.length < 7; ) {
      const calls = list.refresh.mock.calls.length;
      while (list.refresh.mock.calls.length === calls) await pass(SECOND);
      pauses.push((Date.now() - last) / SECOND);
      last = Date.now();
    }
    expect(pauses).toEqual([15, 30, 60, 120, 240, 300, 300]);
    list.refresh.mockImplementation(async () => true);
    await pass(5 * MINUTE);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('tries again at once when the connection is back', async () => {
    list.refresh.mockImplementation(async () => false);
    await pass(31 * MINUTE);
    expect(await refreshesIn(MINUTE)).toBe(0);
    list.refresh.mockImplementation(async () => true);
    window.dispatchEvent(new Event('online'));
    expect(await refreshesIn(0)).toBe(1);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it('goes on after an error that nobody expected', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const surprise = new Error('A bug');
    list.refresh.mockImplementationOnce(() => Promise.reject(surprise));
    expect(await refreshesIn(15 * SECOND)).toBe(1);
    expect(report).toHaveBeenCalledWith(surprise);
    expect(await refreshesIn(30 * SECOND)).toBe(1);
    expect(await refreshesIn(MINUTE)).toBe(4);
  });

  it.each(['focus', 'online'])('catches up at once after a computer has slept (%s)', async (type) => {
    list.sessions.set([CLOSED]);
    TestBed.tick();
    // Pauses do not get shorter while a computer sleeps, but the clock on the wall goes on.
    vi.setSystemTime(NOON + 20 * HOUR);
    window.dispatchEvent(new Event(type));
    expect(await refreshesIn(0)).toBe(1);
    window.dispatchEvent(new Event(type));
    expect(await refreshesIn(MINUTE)).toBe(0);
  });

  it('does not ask again before it has an answer', async () => {
    let answer = (_: boolean) => {};
    list.refresh.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    expect(await refreshesIn(2 * MINUTE)).toBe(1);
    setHidden(true);
    setHidden(false);
    expect(await refreshesIn(2 * MINUTE)).toBe(0);
    answer(true);
    expect(await refreshesIn(15 * SECOND - 1)).toBe(0);
    expect(await refreshesIn(1)).toBe(1);
  });

  it('does not blame the next stock for the problems of the last one', async () => {
    let answer = (_: boolean) => {};
    page.sessions.set([OPEN]);
    page.refresh.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    page.lookup.set({});
    TestBed.tick();
    await pass(SECOND);
    page.lookup.set({});
    TestBed.tick();
    await pass(SECOND / 2);
    answer(false);
    expect(await refreshesIn(SECOND / 2 - 1, page)).toBe(0);
    expect(await refreshesIn(1, page)).toBe(1);
    answer(true);
    expect(await refreshesIn(15 * SECOND, page)).toBe(1);
  });

  it('has nothing to do without any stocks', async () => {
    list.sessions.set([]);
    TestBed.tick();
    expect(await refreshesIn(HOUR)).toBe(0);
    expect(live.isOpen()).toBe(false);
  });
});
