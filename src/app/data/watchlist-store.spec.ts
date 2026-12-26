import { TestBed } from '@angular/core/testing';
import { MAX_OVERVIEWS } from '../../../shared/api';
import { FakeServer, sampleOverview, settle } from '../../testing/fake-server';
import { EXAMPLES, WatchlistStore } from './watchlist-store';

const KEY = 'stocka-watchlist';
const NVIDIA = { symbol: 'NVDA', name: 'NVIDIA Corporation' };
const TOYOTA = { symbol: '7203.T', name: 'Toyota Motor Corporation' };

let server: FakeServer;

beforeEach(() => {
  localStorage.clear();
  server = new FakeServer();
  for (const { symbol } of [...EXAMPLES, NVIDIA]) server.overview(sampleOverview({ symbol }));
});

/** What a visitor gets who opens the page now. */
function open(): WatchlistStore {
  TestBed.resetTestingModule();
  return TestBed.inject(WatchlistStore);
}

const symbolsOf = (store: WatchlistStore) => store.stocks().map(({ symbol }) => symbol);
const examples = EXAMPLES.map(({ symbol }) => symbol);
/** Every list that was asked for. */
const asked = () =>
  server.requests.map((url) =>
    new URL(url, 'http://localhost').searchParams.get('symbols')!.split(','),
  );

/** Only the clock on the wall moves on, as after a computer has slept. */
function pass(seconds: number): void {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + seconds * 1000);
}

describe('the list', () => {
  it('starts with the examples, and saves nothing until someone changes it', () => {
    expect(open().stocks()).toEqual(EXAMPLES);
    expect(localStorage).toHaveLength(0);
  });

  it('puts new stocks on top, and still knows them tomorrow', () => {
    const store = open();
    store.add(NVIDIA);
    store.add(TOYOTA);
    store.add(NVIDIA);
    expect(symbolsOf(store)).toEqual(['7203.T', 'NVDA', ...examples]);
    expect(open().stocks()).toEqual([TOYOTA, NVIDIA, ...EXAMPLES]);
  });

  it('forgets a stock, and even the last one', () => {
    const store = open();
    for (const symbol of examples) store.remove(symbol);
    expect(store.stocks()).toEqual([]);
    expect(open().stocks()).toEqual([]);
  });

  it('brings the examples back', () => {
    const store = open();
    for (const symbol of examples) store.remove(symbol);
    store.restoreExamples();
    expect(store.stocks()).toEqual(EXAMPLES);
    expect(localStorage).toHaveLength(0);
  });

  it('has a limit', () => {
    const store = open();
    for (let i = 0; i < MAX_OVERVIEWS; i++) {
      expect(store.isFull()).toBe(i + EXAMPLES.length >= MAX_OVERVIEWS);
      store.add({ symbol: `S${i}`, name: '' });
    }
    expect(store.stocks()).toHaveLength(MAX_OVERVIEWS);
    expect(symbolsOf(store)).toContain('AAPL');
    store.remove('AAPL');
    expect(store.isFull()).toBe(false);
  });

  it('is the same in all tabs', () => {
    const [store, other] = [open(), open()];
    other.add(NVIDIA);
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
    expect(symbolsOf(store)[0]).toBe('NVDA');
    // Someone deleted the data of the page.
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    expect(store.stocks()).toEqual(EXAMPLES);
  });

  it.each([
    ['half a list', '[{"symbol":"AAPL"'],
    ['something else', '{"theme":"dark"}'],
    ['nothing', 'null'],
  ])('starts with the examples when it finds %s', (_, saved) => {
    localStorage.setItem(KEY, saved);
    expect(open().stocks()).toEqual(EXAMPLES);
  });

  it('only takes what can be a stock from what it finds', () => {
    const saved = [
      NVIDIA,
      { symbol: '<script>', name: 'Attack' },
      { symbol: 'AMZN' },
      null,
      7,
      { ...NVIDIA, name: 'Again' },
      ...Array.from({ length: 40 }, (_, i) => ({
        symbol: `S${i}`,
        name: `Stock ${i}`,
        extra: true,
      })),
    ];
    localStorage.setItem(KEY, JSON.stringify(saved));
    const stocks = open().stocks();
    expect(stocks).toHaveLength(MAX_OVERVIEWS);
    expect(stocks.slice(0, 2)).toEqual([NVIDIA, { symbol: 'S0', name: 'Stock 0' }]);
  });

  it('works for this visit when the browser refuses to save anything', () => {
    const refuse = () => {
      throw new DOMException('Access denied', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
    const store = open();
    store.add(NVIDIA);
    expect(symbolsOf(store)[0]).toBe('NVDA');
    store.restoreExamples();
    expect(store.stocks()).toEqual(EXAMPLES);
  });
});

describe('the prices', () => {
  it('come with one request for all stocks', async () => {
    const store = open();
    await store.load();
    expect(asked()).toEqual([examples]);
    expect(store.overviews().get('MSFT')).toEqual(sampleOverview({ symbol: 'MSFT' }));
    expect(store.overviews().size).toBe(EXAMPLES.length);
    expect(store.problems().size).toBe(0);
  });

  it('are asked for again when they are old, or new to the list', async () => {
    const store = open();
    await store.load();
    await store.load();
    expect(asked()).toHaveLength(1);
    store.add(NVIDIA);
    await store.load();
    expect(asked().at(-1)).toEqual(['NVDA']);
    pass(60);
    await store.load();
    expect(asked().at(-1)).toEqual(['NVDA', ...examples]);
  });

  it('appear one after the other, in whatever pieces they arrive', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    server.useOverviews(
      () => new Response(new ReadableStream({ start: (controller) => void (stream = controller) })),
    );
    const store = open();
    const isDone = store.load();
    const send = async (text: string) => {
      stream.enqueue(new TextEncoder().encode(text));
      await settle();
    };
    const line = (symbol: string) =>
      `${JSON.stringify(sampleOverview({ symbol, currency: '€' }))}\n`;
    const known = () => [...store.overviews().keys()];

    await send(line('MSFT'));
    expect(known()).toEqual(['MSFT']);
    // Cut in the middle of a line, and even in the middle of a character.
    const bytes = new TextEncoder().encode(line('AAPL') + line('GOOG'));
    const cut = bytes.indexOf(0xe2) + 1;
    stream.enqueue(bytes.slice(0, cut));
    await settle();
    expect(known()).toEqual(['MSFT']);
    stream.enqueue(bytes.slice(cut));
    await settle();
    expect(known()).toEqual(['MSFT', 'AAPL', 'GOOG']);
    expect(store.overviews().get('AAPL')!.currency).toBe('€');

    // Someone comes back to the list while the rest is still on its way.
    await store.load();
    expect(asked()).toHaveLength(1);
    stream.close();
    await isDone;
    expect([...store.problems().keys()].sort()).toEqual(['BTC-USD', 'SPY', '^GSPC']);
  });

  it('can fail for one stock without the others, and get another chance', async () => {
    server.failOverview('SPY', 'upstream');
    server.failOverview('^GSPC', 'not_found');
    const store = open();
    await store.load();
    expect(Object.fromEntries(store.problems())).toEqual({ SPY: 'failed', '^GSPC': 'no prices' });
    expect(store.overviews().has('AAPL')).toBe(true);

    server.overview(sampleOverview({ symbol: 'SPY' }));
    await store.load();
    expect(asked().at(-1)).toEqual(['SPY', '^GSPC']);
    expect([...store.problems().keys()]).toEqual(['^GSPC']);
  });

  it('are not given up when an earlier request ends', async () => {
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    server.useOverviews(
      () => new Response(new ReadableStream({ start: (stream) => void streams.push(stream) })),
    );
    const store = open();
    const send = async (stream: number, line: object) => {
      streams[stream].enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
      await settle();
    };
    void store.load();
    await settle();
    await send(0, { symbol: 'SPY', error: { code: 'upstream', message: '' } });
    expect(store.problems().get('SPY')).toBe('failed');

    // “Try again” does not have to wait for the slow ones.
    void store.load();
    await settle();
    expect(asked().at(-1)).toEqual(['SPY']);
    streams[0].close();
    await settle();
    expect(store.problems().has('AAPL')).toBe(true);
    expect(store.problems().has('SPY')).toBe(false);
    await send(1, sampleOverview({ symbol: 'SPY' }));
    expect(store.overviews().has('SPY')).toBe(true);
    expect(store.problems().has('SPY')).toBe(false);
  });

  describe('when someone follows them', () => {
    const NOW = Date.UTC(2026, 11, 23, 16);
    const OPEN = { start: NOW / 1000 - 3_600, end: NOW / 1000 + 3_600 };
    const CLOSED = { start: OPEN.start - 80_000, end: OPEN.end - 80_000 };
    let store: WatchlistStore;

    beforeEach(async () => {
      vi.spyOn(Date, 'now').mockReturnValue(NOW);
      for (const { symbol } of EXAMPLES) {
        server.overview(sampleOverview({ symbol, session: symbol === '^GSPC' ? CLOSED : OPEN }));
      }
      store = open();
      await store.load();
    });

    it('are asked for again at once, but only where the exchange is open', async () => {
      server.overview(sampleOverview({ symbol: 'MSFT', price: 490, session: OPEN }));
      expect(await store.refresh()).toBe(true);
      expect(asked().at(-1)).toEqual(examples.filter((symbol) => symbol !== '^GSPC'));
      expect(server.liveRequests).toHaveLength(1);
      expect(store.overviews().get('MSFT')!.price).toBe(490);
      expect(store.sessions()).toHaveLength(EXAMPLES.length);
    });

    it('stay the same objects when they are the same prices', async () => {
      const before = store.overviews();
      await store.refresh();
      expect(store.overviews()).toBe(before);
    });

    it('are all asked for now and then, because a new day may have begun somewhere', async () => {
      await store.refresh({ withClosed: true });
      expect(asked().at(-1)).toEqual(examples);
      vi.spyOn(Date, 'now').mockReturnValue(NOW + 24 * 3_600_000);
      const before = server.requests.length;
      expect(await store.refresh()).toBe(true);
      expect(server.requests).toHaveLength(before);
    });

    it('say so when that fails, without flickering', async () => {
      server.failOverview('SPY', 'timeout');
      server.failOverview('NVDA', 'timeout');
      store.add(NVIDIA);
      await store.load();
      expect(Object.fromEntries(store.problems())).toEqual({ NVDA: 'failed' });

      const problems = store.problems();
      expect(await store.refresh()).toBe(false);
      expect(store.problems()).toBe(problems);
      // What failed before is asked for as well, and may work this time.
      expect(asked().at(-1)).toContain('NVDA');
      expect(store.overviews().get('SPY')!.price).toBe(273.5);

      server.overview(sampleOverview({ symbol: 'NVDA', session: OPEN }));
      server.overview(sampleOverview({ symbol: 'SPY', session: OPEN }));
      expect(await store.refresh()).toBe(true);
      expect(store.problems().size).toBe(0);
      expect(store.overviews().has('NVDA')).toBe(true);
    });

    it('do not need a request when there is nothing on the list', async () => {
      for (const symbol of examples) store.remove(symbol);
      const before = server.requests.length;
      expect(await store.refresh()).toBe(true);
      expect(server.requests).toHaveLength(before);
    });
  });

  it.each([
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['answers with something else', () => new Response('<html>', { status: 502 })],
    ['sends nonsense', () => new Response('<html>\n')],
    [
      'breaks off',
      () =>
        new Response(
          new ReadableStream({ start: (stream) => stream.error(new TypeError('network error')) }),
        ),
    ],
  ])('stay as they were when the server %s', async (_, answer) => {
    const store = open();
    await store.load();
    store.add(NVIDIA);
    pass(60);
    server.useOverviews(answer);
    await store.load();
    expect(store.overviews().size).toBe(EXAMPLES.length);
    // There is an old price for all but the new one.
    expect(Object.fromEntries(store.problems())).toEqual({ NVDA: 'failed' });
  });
});
