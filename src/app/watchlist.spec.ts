import { TestBed } from '@angular/core/testing';
import { FakeServer, chartUrl, sampleOverview, settle } from '../testing/fake-server';
import { find, render, textOf } from '../testing/render';
import { QuoteStore } from './data/quote-store';
import { EXAMPLES, WatchlistStore } from './data/watchlist-store';
import { Watchlist } from './watchlist';

let server: FakeServer;
let page: ReturnType<typeof render<Watchlist>>;

beforeEach(() => {
  history.replaceState(null, '', '/');
  server = new FakeServer();
  for (const { symbol } of EXAMPLES) server.overview(sampleOverview({ symbol }));
});

async function open(): Promise<void> {
  page = render(Watchlist);
  await update();
}

async function update(): Promise<void> {
  await settle();
  await page.whenStable();
}

const lines = () => [...page.nativeElement.querySelectorAll('li')] as HTMLElement[];
const line = (symbol: string) =>
  lines().find((line) => textOf(line.querySelector('strong')) === symbol)!;
const symbols = () => lines().map((line) => textOf(line.querySelector('strong')));
const removeButton = (symbol: string) =>
  find(page, 'button', `Remove ${symbol} from the watchlist`);

describe('Watchlist', () => {
  it('shows every stock with its price, the change of the day and the past year', async () => {
    server.overview(
      sampleOverview({ symbol: 'MSFT', price: 1_486.2, previousClose: 1_500, trend: [100, 50, 0] }),
    );
    server.overview(sampleOverview({ symbol: 'GOOG', previousClose: null, trend: [50, 50] }));
    server.overview(
      sampleOverview({
        symbol: 'BTC-USD',
        price: 0.0712,
        previousClose: 0.0712,
        decimals: 4,
        currency: 'EUR',
        trend: [],
      }),
    );
    await open();
    expect(textOf(line('AAPL').querySelector('a'))).toBe('AAPL Apple Inc. 273.50 USD ▲ 1.30%');
    expect(textOf(line('MSFT').querySelector('a'))).toBe(
      'MSFT Microsoft Corporation 1,486.20 USD ▼ 0.92%',
    );
    expect(textOf(line('GOOG').querySelector('a'))).toBe('GOOG Alphabet Inc. 273.50 USD –');
    expect(textOf(line('BTC-USD').querySelector('a'))).toBe(
      'BTC-USD Bitcoin USD 0.0712 EUR ■ 0.00%',
    );
    expect(
      ['AAPL', 'MSFT', 'GOOG'].map((symbol) => line(symbol).querySelector('.change')!.className),
    ).toEqual(['change up', 'change down', 'change']);

    const trendOf = (symbol: string) =>
      line(symbol).querySelector('svg')?.getAttribute('aria-label');
    expect(trendOf('AAPL')).toBe('Up in one year');
    expect(trendOf('MSFT')).toBe('Down in one year');
    expect(trendOf('GOOG')).toBe('No change in one year');
    expect(trendOf('BTC-USD')).toBeUndefined();
    expect(line('AAPL').querySelector('path')!.getAttribute('d')).toBe(
      'M0.0 80L25.0 100L50.0 40L75.0 0L100.0 20',
    );
  });

  it('shows that it follows the market while one of the exchanges is open', async () => {
    const now = Date.now() / 1000;
    const liveButton = () => page.nativeElement.querySelector('app-live-button button');
    server.overview(sampleOverview({ symbol: 'SPY', session: { start: now - 60, end: now + 60 } }));
    page = render(Watchlist);
    expect(liveButton()).toBeNull();
    await update();
    TestBed.tick();
    expect(textOf(liveButton())).toBe('Live');
    vi.spyOn(Date, 'now').mockReturnValue((now + 61) * 1000);
    page.destroy();
    TestBed.resetTestingModule();
    await open();
    expect(liveButton()).toBeNull();
  });

  it('has a place for every price before the first one arrives', () => {
    page = render(Watchlist);
    expect(symbols()).toEqual(EXAMPLES.map(({ symbol }) => symbol));
    expect(textOf(line('AAPL').querySelector('a'))).toBe('AAPL Apple Inc.');
    expect(line('AAPL').querySelectorAll('.price, .change')).toHaveLength(2);
    expect(() => find(page, 'button', 'Try again')).toThrow();
  });

  it('leads to the stock, and gets its chart ready as soon as someone aims at it', async () => {
    server.stock();
    await open();
    const link = line('AAPL').querySelector('a')!;
    expect(link.getAttribute('href')).toBe('/?symbol=AAPL');
    link.dispatchEvent(new PointerEvent('pointerenter'));
    expect(server.countOf(chartUrl('AAPL', '1y'))).toBe(1);
    link.click();
    expect(TestBed.inject(QuoteStore).lookup()!.symbol).toBe('AAPL');
    await update();
  });

  it('says what is missing, and offers another try where that can help', async () => {
    server.failOverview('SPY', 'not_found');
    await open();
    expect(textOf(line('SPY').querySelector('.price'))).toBe('no prices');
    expect(() => find(page, 'button', 'Try again')).toThrow();

    page.destroy();
    TestBed.resetTestingModule();
    server.failOverview('SPY', 'timeout');
    await open();
    expect(textOf(line('SPY').querySelector('.price'))).toBe('failed');
    server.overview(sampleOverview({ symbol: 'SPY' }));
    find(page, 'button', 'Try again').click();
    await update();
    expect(textOf(line('SPY').querySelector('.price'))).toBe('273.50 USD');
    expect(() => find(page, 'button', 'Try again')).toThrow();
  });

  it('removes a stock, and leads the keyboard on to the next one', async () => {
    await open();
    const byKeyboard = (symbol: string) => {
      const button = removeButton(symbol);
      button.focus();
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      return page.whenStable();
    };
    await byKeyboard('MSFT');
    expect(symbols()).toEqual(['AAPL', 'GOOG', 'SPY', '^GSPC', 'BTC-USD']);
    expect(document.activeElement).toBe(removeButton('GOOG'));
    // There is no next one behind the last.
    await byKeyboard('BTC-USD');
    expect(document.activeElement).toBe(removeButton('^GSPC'));

    removeButton('AAPL').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    await page.whenStable();
    expect(symbols()).toEqual(['GOOG', 'SPY', '^GSPC']);
    expect(document.activeElement).toBe(removeButton('^GSPC'));
  });

  it('explains itself when it is empty, and can bring the examples back', async () => {
    await open();
    for (const symbol of symbols()) removeButton(symbol).click();
    await update();
    expect(lines()).toEqual([]);
    expect(textOf(page.nativeElement)).toContain('press “Watch” to find it here');
    find(page, 'button', 'Bring the examples back').click();
    await update();
    expect(symbols()).toHaveLength(EXAMPLES.length);
    expect(textOf(line('AAPL').querySelector('.price'))).toBe('273.50 USD');
  });

  it('gets the prices of a stock that was added in another tab', async () => {
    await open();
    server.overview(sampleOverview({ symbol: 'NVDA', price: 999 }));
    localStorage.setItem('stocka-watchlist', JSON.stringify([{ symbol: 'NVDA', name: 'NVIDIA' }]));
    window.dispatchEvent(new StorageEvent('storage', { key: 'stocka-watchlist' }));
    await update();
    expect(lines().map((line) => textOf(line.querySelector('a')))).toEqual([
      'NVDA NVIDIA 999.00 USD ▲ 270.00%',
    ]);
  });

  it('writes a name from the storage into the page as text, never as HTML', async () => {
    const name = '<img src=x onerror=alert(1)>';
    localStorage.setItem('stocka-watchlist', JSON.stringify([{ symbol: 'AAPL', name }]));
    await open();
    expect(textOf(line('AAPL').querySelector('.name'))).toBe(name);
    expect(page.nativeElement.querySelector('img')).toBeNull();
    expect(TestBed.inject(WatchlistStore).has('AAPL')).toBe(true);
  });
});
