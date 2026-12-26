import { TestBed } from '@angular/core/testing';
import { installFakeCanvas, resizeTo } from '../testing/fake-canvas';
import { FakeServer, chartUrl, settle } from '../testing/fake-server';
import { find, readList, render, textOf } from '../testing/render';
import { at } from '../testing/sample-bars';
import { App } from './app';
import { QuoteStore } from './data/quote-store';

let server: FakeServer;
let page: ReturnType<typeof render<App>>;

beforeEach(() => {
  installFakeCanvas();
  history.replaceState(null, '', '/');
  server = new FakeServer();
  server.stock();
  server.stock({ symbol: 'MSFT', name: 'Microsoft Corporation', price: 486.2, previousClose: 490 });
  page = render(App);
});

async function open(path: string): Promise<void> {
  history.replaceState(null, '', path);
  TestBed.inject(QuoteStore).openLocation();
  await update();
}

async function update(): Promise<void> {
  await settle();
  resizeTo(800, 400);
  page.detectChanges();
}

async function lookUp(text: string): Promise<void> {
  const field = find<HTMLInputElement>(page, '#symbol');
  field.value = text;
  field.form!.requestSubmit();
  await update();
}

function has(selector: string): boolean {
  return page.nativeElement.querySelector(selector) !== null;
}

describe('App', () => {
  it('starts with examples', () => {
    expect(textOf(find(page, 'h1'))).toBe('Look up a stock');
    const links = [...page.nativeElement.querySelectorAll('main a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/?symbol=AAPL&compare=MSFT+GOOG',
      '/?symbol=AAPL',
      '/?symbol=MSFT',
      '/?symbol=GOOG',
      '/?symbol=SPY',
      '/?symbol=%5EGSPC',
      '/?symbol=BTC-USD',
    ]);
    expect(document.title).toBe('Stocka');
  });

  it('remembers a stock, and goes back to the list without loading the page again', async () => {
    server.stock({ symbol: 'NVDA', name: 'NVIDIA Corporation', price: 180.5, previousClose: 190 });
    await lookUp('nvda');
    find(page, 'button', '☆ Watch').click();
    const visits = history.length;
    find(page, 'a', 'Stocka').click();
    await update();
    expect(location.pathname + location.search).toBe('/');
    expect(history.length).toBe(visits + 1);
    expect(textOf(find(page, 'h1'))).toBe('Look up a stock');
    expect(textOf(find(page, '.watchlist li a'))).toBe('NVDA NVIDIA Corporation 180.50 USD ▼ 5.00%');
    // Ready for the next symbol, and nothing of the last one is left.
    const field = find<HTMLInputElement>(page, '#symbol');
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('');
    expect(document.title).toBe('Stocka');
  });

  it('leaves the way home to the browser in a new tab, and on the start page itself', async () => {
    const isLeftToBrowser = (options: MouseEventInit = {}) => {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true, ...options });
      let wasPrevented = false;
      const catchIt = (event: Event) => {
        wasPrevented = event.defaultPrevented;
        event.preventDefault();
      };
      document.addEventListener('click', catchIt, { once: true });
      find(page, 'a', 'Stocka').dispatchEvent(click);
      return !wasPrevented;
    };
    expect(isLeftToBrowser()).toBe(true);
    await lookUp('aapl');
    expect(isLeftToBrowser({ ctrlKey: true })).toBe(true);
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
  });

  it('tells screen readers about a new stock, but not about every new price', async () => {
    const status = () => textOf(find(page, '[role=status]'));
    await lookUp('aapl');
    expect(status()).toBe('Apple Inc., 273.50 USD');
    server.stock({ price: 274, time: at('2026-12-23 16:01') });
    await TestBed.inject(QuoteStore).refresh({ withClosed: true });
    await update();
    expect(textOf(find(page, '[data-testid=price]'))).toBe('274.00');
    expect(document.title).toContain('AAPL 274.00');
    expect(status()).toBe('Apple Inc., 273.50 USD');
  });

  it('goes from a typed symbol to chart, figures and history', async () => {
    await lookUp('aapl');
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    expect(textOf(find(page, '[data-testid=price]'))).toBe('273.50');
    expect(has('.chart-plot canvas')).toBe(true);
    expect(readList(page)).toMatchObject({ Range: 'Dec 23, 2025 – Dec 23, 2026', 'Market cap': '4.012T' });
    expect(textOf(find(page, 'app-history-table'))).toContain('262 days in the chart');
    expect(has('app-welcome')).toBe(false);
    expect(textOf(find(page, '[data-testid=timing]'))).toMatch(
      /^From lookup to chart in \d+ ms\. Last frame drawn in \d+\.\d ms\.$/,
    );
  });

  it('names the stock and its price in the tab and to screen readers', async () => {
    await lookUp('MSFT');
    expect(document.title).toBe('MSFT 486.20 ▼ 0.78% · Stocka');
    expect(textOf(find(page, '[role=status]'))).toBe('Microsoft Corporation, 486.20 USD');
  });

  it('claims no change in the tab without a previous close', async () => {
    server.stock({ symbol: 'NEWCO', price: 12.5, previousClose: null });
    await lookUp('NEWCO');
    expect(document.title).toBe('NEWCO 12.50 · Stocka');
  });

  it('lets the table follow another time frame', async () => {
    await lookUp('AAPL');
    find(page, 'button', '5D').click();
    await update();
    expect(location.search).toBe('?symbol=AAPL&range=5d');
    expect(textOf(find(page, 'app-history-table'))).toContain('65 bars in the chart');
  });

  it('shows that it is busy, but leaves the previous stock in place', async () => {
    await lookUp('AAPL');
    const release = server.hold(chartUrl('MSFT', '1y'));
    await lookUp('MSFT');
    const quotePage = find(page, 'app-quote-page');
    expect(quotePage.getAttribute('aria-busy')).toBe('true');
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    release();
    await update();
    expect(quotePage.getAttribute('aria-busy')).toBe('false');
    expect(textOf(find(page, 'h1'))).toBe('Microsoft Corporation');
  });

  it('builds the page for the first quote before anyone asks for it', async () => {
    expect(has('app-quote-page')).toBe(false);
    await vi.waitFor(() => expect(has('app-quote-page.ahead')).toBe(true));
    const quotePage = find(page, 'app-quote-page');
    expect(textOf(find(page, 'h1'))).toBe('Look up a stock');

    await lookUp('AAPL');
    expect(find(page, 'app-quote-page:not(.ahead)')).toBe(quotePage);
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');

    await lookUp('NOPE');
    expect(textOf(find(page, 'h1'))).toBe('Nothing found for NOPE');
    expect(find(page, 'app-quote-page.ahead')).toBe(quotePage);
    // Nothing of the old stock may show up with the next one.
    expect(quotePage.textContent).not.toMatch(/Apple|273\.50|2026/);
  });

  it('suggests other symbols for an unknown one, and follows the suggestion', async () => {
    server.matches('apple', [{ symbol: 'AAPL', name: 'Apple Inc.', exchange: '', type: 'EQUITY' }]);
    await lookUp('apple');
    expect(textOf(find(page, '[role=alert]'))).toContain('Nothing found for APPLE');
    expect(has('app-quote-page:not(.ahead)')).toBe(false);
    expect(() => find(page, 'button', 'Try again')).toThrow();
    find(page, '.examples a', 'AAPL Apple Inc.').click();
    await update();
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
  });

  it('recovers from a failure with one click', async () => {
    server.fail(chartUrl('AAPL', '1y'));
    await lookUp('AAPL');
    expect(textOf(find(page, '[role=alert] h1'))).toBe('Could not load AAPL');
    expect(textOf(find(page, '[role=alert] p'))).toBe('Message for upstream.');
    server.stock();
    find(page, 'button', 'Try again').click();
    await update();
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    expect(has('[role=alert]')).toBe(false);
  });

  it('writes a symbol into the page as text, never as HTML', async () => {
    await open('/?symbol=' + encodeURIComponent('<img src=x onerror=alert(1)>'));
    expect(textOf(find(page, 'h1'))).toBe('Nothing found for <IMG SRC=X ONERROR=ALERT(1)>');
    expect(has('main img')).toBe(false);
  });

  it('opens links and leads back to the start', async () => {
    await open('/?symbol=MSFT&range=max');
    expect(textOf(find(page, 'h1'))).toBe('Microsoft Corporation');
    expect(find(page, 'button', 'Max').getAttribute('aria-pressed')).toBe('true');
    await open('/');
    expect(textOf(find(page, 'h1'))).toBe('Look up a stock');
    expect(document.title).toBe('Stocka');
  });

  it('keeps the rest of the page when one time frame is missing', async () => {
    server.fail(chartUrl('AAPL', '1d'), 'not_found', 404);
    await open('/?symbol=AAPL&range=1d');
    expect(textOf(find(page, '[data-testid=price]'))).toBe('273.50');
    find(page, 'button', 'Show one year').click();
    await update();
    expect(readList(page)['Range']).toBe('Dec 23, 2025 – Dec 23, 2026');
  });

  it('compares two stocks from the typed symbol to the line in the chart', async () => {
    await lookUp('aapl');
    const compare = find<HTMLInputElement>(page, '#compare');
    compare.value = 'msft';
    compare.form!.requestSubmit();
    await update();
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    expect(Object.keys(readList(page)).slice(0, 3)).toEqual(['Range', 'AAPL', 'MSFT']);
    expect(textOf(find(page, '[role=status]'))).toBe('Apple Inc., 273.50 USD, compared with MSFT');

    // Someone who works with the keyboard goes on where new stocks are added.
    find(page, 'button', 'Remove MSFT').click();
    await update();
    expect(document.activeElement).toBe(compare);
    expect(readList(page)).toHaveProperty('High');
    expect(textOf(find(page, '[role=status]'))).toBe('Apple Inc., 273.50 USD');
  });

  it('tells everyone when there are no prices for another stock', async () => {
    await open('/?symbol=AAPL&compare=NOPE');
    expect(readList(page)).toMatchObject({ NOPE: 'no prices' });
    expect(textOf(find(page, '[role=status]'))).toBe('Apple Inc., 273.50 USD, compared with NOPE (no prices)');
  });
});
