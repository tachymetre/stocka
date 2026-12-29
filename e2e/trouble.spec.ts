import type { Page } from '@playwright/test';
import { expect, test } from './stocka';

const alert = (page: Page) => page.getByRole('alert');

test.describe('a symbol that does not exist', () => {
  test('is explained, with a way out', async ({ page, stocka }) => {
    await stocka.open();
    await stocka.lookUp('apple');
    await expect(alert(page)).toContainText('Nothing found for APPLE');
    await expect(alert(page)).toContainText('Yahoo has no data for this symbol.');
    await expect(page.getByRole('heading', { name: 'Did you mean one of these?' })).toBeVisible();
    // Trying the same again would not help.
    await expect(stocka.button('Try again')).toHaveCount(0);

    await page.getByRole('link', { name: 'AAPL Apple Inc.' }).click();
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(alert(page)).toHaveCount(0);
  });

  test('leaves nothing of the stock before on screen', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.lookUp('ZZZZ');
    await expect(alert(page)).toContainText('Nothing found for ZZZZ');
    await expect(page).toHaveTitle('Stocka');
    await expect(stocka.price).toHaveCount(0);
    await expect(page.getByText('Did you mean')).toHaveCount(0);

    await page.goBack();
    await stocka.expectQuote('Apple Inc.', '273.55');
  });

  test('can also come from a link', async ({ page, stocka }) => {
    await stocka.open('/?symbol=ZZZZ');
    await expect(alert(page)).toContainText('Nothing found for ZZZZ');
    await expect(stocka.field).toHaveValue('ZZZZ');
  });
});

test.describe('input that makes no sense', () => {
  test('nothing at all does nothing', async ({ page, stocka }) => {
    await stocka.open();
    for (const text of ['', '   ']) {
      await stocka.lookUp(text);
      await expect(page).toHaveURL('/');
      await expect(stocka.heading).toHaveText('Look up a stock');
    }
  });

  test('a sentence is no ticker, and Yahoo is not asked for its price', async ({ page, stocka }) => {
    const requests: string[] = [];
    page.on('request', (request) => requests.push(new URL(request.url()).pathname));
    await stocka.open();
    await stocka.lookUp('what is a good stock?');
    await expect(alert(page)).toContainText('“WHAT IS A GOOD STOCK?” is not a ticker symbol.');
    expect(requests.filter((path) => path.startsWith('/api/chart'))).toEqual([]);
  });

  for (const attack of [
    '<img src=x onerror=alert(1)>',
    '<script>alert(1)</script>',
    '"><svg onload=alert(1)>',
    "javascript:alert('1')",
    '../../etc/passwd',
    '%00',
    '__proto__',
  ]) {
    test(`${attack} is only text`, async ({ page, stocka }) => {
      page.on('dialog', () => expect.soft('a dialog', 'a script ran').toBe('nothing'));
      await stocka.open(`/?symbol=${encodeURIComponent(attack)}`);
      await expect(alert(page)).toContainText(`Nothing found for ${attack.toUpperCase()}`);
      await expect(page.locator('main img, main svg, main script')).toHaveCount(0);
    });
  }

  test('a time frame that does not exist becomes one year', async ({ stocka }) => {
    await stocka.open('/?symbol=AAPL&range=17y');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.button('1Y')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('when Yahoo has a bad day', () => {
  for (const [symbol, message] of [
    ['E400', 'Yahoo did not understand the request.'],
    ['E500', 'Yahoo answered with status 500.'],
    ['EHTML', 'Yahoo sent a response that is not JSON.'],
    ['ESHAPE', 'Yahoo sent a chart in an unexpected format.'],
    ['EHANG', 'Yahoo took too long to answer.'],
    ['ESTALL', 'Yahoo took too long to answer.'],
    ['ECUT', 'Yahoo could not be reached.'],
  ]) {
    test(`${symbol}: ${message}`, async ({ page, stocka }) => {
      await stocka.open();
      await stocka.lookUp(symbol);
      await expect(alert(page)).toContainText(`Could not load ${symbol}`);
      await expect(alert(page)).toContainText(message);
      await expect(stocka.button('Try again')).toBeVisible();
      // The rest of the page still works.
      await stocka.lookUp('MSFT');
      await stocka.expectQuote('Microsoft Corporation', '486.21');
    });
  }

  test('trying again helps when it was only a hiccup', async ({ page, stocka }) => {
    // The simulator fails the first request for each symbol that starts like this.
    const symbol = `FLAKY${Date.now() % 1_000_000}`;
    await stocka.open();
    await stocka.lookUp(symbol);
    await expect(alert(page)).toContainText('Yahoo answered with status 503.');
    await stocka.button('Try again').click();
    await stocka.expectQuote('Apple Inc.', '273.55');
  });

  test('too many requests are explained', async ({ page, stocka }) => {
    const message = 'Yahoo is limiting requests. Try again in a minute.';
    await page.route('**/api/chart/AAPL?*', (route) =>
      route.fulfill({ status: 429, json: { error: { code: 'rate_limited', message } } }),
    );
    await stocka.open('/?symbol=AAPL');
    await expect(alert(page)).toContainText(message);
    await page.unroute('**/api/chart/AAPL?*');
    await stocka.button('Try again').click();
    await stocka.expectQuote('Apple Inc.', '273.55');
  });

  test('missing key figures do not take the chart away', async ({ page, stocka }) => {
    await stocka.open('/?symbol=NODETAIL');
    await stocka.expectQuote('No Details Inc.', '41.70');
    await expect(page.getByText('Some figures could not be loaded.')).toBeVisible();
    await expect(stocka.value('Previous close')).toHaveText(/\d+\.\d\d/);
    await expect(stocka.value('Market cap')).toHaveText('–');

    await page.route('**/api/details/NODETAIL', async (route) => {
      const response = await route.fetch({ url: route.request().url().replace('NODETAIL', 'AAPL') });
      await route.fulfill({ response });
    });
    await stocka.button('Try again').click();
    await expect(stocka.value('Market cap')).toHaveText('4.012T');
    await expect(page.getByText('Some figures could not be loaded.')).toHaveCount(0);
  });

  test('a stock that was delisted long ago is not found', async ({ page, stocka }) => {
    await stocka.open('/?symbol=GONE');
    await expect(alert(page)).toContainText('Nothing found for GONE');
    await expect(alert(page)).toContainText('Yahoo has no prices for this symbol.');
  });

  test('a fund without minute prices offers the year instead', async ({ page, stocka }) => {
    await stocka.open('/?symbol=VFIAX');
    await stocka.expectQuote('Vanguard 500 Index Admiral', '636.20');
    await stocka.button('1D').click();
    await expect(stocka.button('1D')).toHaveAttribute('aria-pressed', 'true');
    await expect(alert(page)).toContainText('There are no prices for this time frame.');
    await expect(stocka.price).toHaveText('636.20');
    await expect(stocka.value('Market cap')).toHaveText('4.012T');
    await stocka.button('Show one year').click();
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
    await expect(alert(page)).toHaveCount(0);
  });

  test('a price below zero has no logarithm, but still a place', async ({ stocka }) => {
    // On April 20, 2020, sellers of oil had to pay 37.63 dollars per barrel.
    const oil = Array.from({ length: 200 }, (_, i) => (i > 97 && i < 103 ? -37.63 : 20 + i / 10));
    await stocka.rewriteHistory('AAPL', oil);
    await stocka.open('/?symbol=AAPL');
    await expect(stocka.value('Low')).toHaveText('-37.63');
    await stocka.button('Log scale').click();
    // The other days fill the chart, and those are at its bottom.
    const heights = () => stocka.lineAt('#2370cd', 0.02, 0.475, 0.92);
    await expect.poll(async () => (await heights())[0] - (await heights())[2]).toBeGreaterThan(200);
    const [first, below] = await heights();
    expect(below).toBeGreaterThan(first);
    await stocka.button('Zoom in').click();
    expect(await stocka.isDrawn()).toBe(true);
  });

  test('a stock whose price stands still does not freeze the page', async ({ stocka }) => {
    await stocka.rewriteHistory('AAPL', new Array<number>(300).fill(12.34));
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    // Averages of the same price differ from it by their rounding errors.
    await stocka.showIndicators();
    await expect(stocka.value('MA 50')).toHaveText('12.34');
    await stocka.button('Zoom in').click();
    await expect.poll(async () => (await stocka.range()).days).toBeLessThan(200);
  });
});

test.describe('when the connection is the problem', () => {
  test('what was seen before still opens, and the rest once it is back', async ({ context, page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');

    await context.setOffline(true);
    await stocka.lookUp('AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.lookUp('GOOG');
    await expect(alert(page)).toContainText('Could not load GOOG');
    await expect(alert(page)).toContainText('The server cannot be reached.');

    await context.setOffline(false);
    await stocka.button('Try again').click();
    await stocka.expectQuote('Alphabet Inc.', '311.04');
  });

  test('a server that is not running is explained', async ({ page, stocka }) => {
    await page.route('**/api/**', (route) => route.abort());
    await stocka.open('/?symbol=AAPL');
    await expect(alert(page)).toContainText('The server cannot be reached.');
  });

  test('an answer from something else than our server is explained', async ({ page, stocka }) => {
    await page.route('**/api/chart/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Welcome to Hotel WiFi</h1>' }),
    );
    await stocka.open('/?symbol=AAPL');
    await expect(alert(page)).toContainText('The server sent an answer that makes no sense.');
  });

  test('no request waits for longer than 20 seconds', async ({ page, stocka }) => {
    const limits: [path: string, limit: number | undefined][] = [];
    await page.exposeFunction('report', (url: string, limit?: number) => {
      limits.push([url.split(/[?/]/)[2], limit]);
    });
    await page.addInitScript(() => {
      const { fetch } = window;
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const known = new WeakMap<AbortSignal, number>();
      AbortSignal.timeout = (limit) => {
        const signal = timeout(limit);
        known.set(signal, limit);
        return signal;
      };
      window.fetch = (url, options) => {
        const limit = options?.signal ? known.get(options.signal) : undefined;
        void (window as unknown as { report: (...args: unknown[]) => void }).report(url, limit);
        return fetch(url, options);
      };
    });
    // Both pages send their first request before the application has loaded.
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.open();
    await stocka.field.fill('micro');
    await expect(stocka.suggestions).toBeVisible();
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    expect(new Set(limits.map(([path]) => path))).toEqual(new Set(['chart', 'details', 'overview', 'search']));
    for (const [path, limit] of limits) expect(limit, path).toBe(20_000);
  });

  test('looking up works without suggestions', async ({ page, stocka }) => {
    await page.route('**/api/search?*', (route) => route.abort());
    await stocka.open();
    await stocka.lookUp('goog');
    await stocka.expectQuote('Alphabet Inc.', '311.04');
  });
});

test.describe('when things happen in the wrong order', () => {
  test('the last lookup wins, even if an earlier one answers later', async ({ page, stocka }) => {
    await stocka.open();
    const release = await stocka.hold('**/api/chart/MSFT?*');
    const late = page.waitForResponse('**/api/chart/MSFT?range=1y');
    await stocka.lookUp('MSFT');
    await expect(page.locator('app-quote-page')).toHaveAttribute('aria-busy', 'true');
    await stocka.lookUp('AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    release();
    await (await late).finished();
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(page).toHaveURL('/?symbol=AAPL');
    await expect(stocka.field).toHaveValue('AAPL');
  });

  test('the stock before stays until the next one is complete', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    const release = await stocka.hold('**/api/chart/BRK-B?*');
    await stocka.lookUp('BRK-B');
    await expect(page.locator('app-quote-page')).toHaveAttribute('aria-busy', 'true');
    await expect(stocka.heading).toHaveText('Apple Inc.');
    await expect(stocka.price).toHaveText('273.55');
    expect(await stocka.isDrawn()).toBe(true);
    release();
    await stocka.expectQuote('Berkshire Hathaway Inc.', '502.30');
  });

  test('clicking through all time frames ends with the last one', async ({ page, stocka }) => {
    await stocka.open('/?symbol=GOOG');
    for (const name of ['1D', 'Max', '5D', '1M', '6M', '1D', '5D']) {
      await stocka.button(name).click({ delay: 0 });
    }
    await expect(stocka.value('Range')).toHaveText('Dec 17, 2026 – Dec 23, 2026');
    await expect(page).toHaveURL('/?symbol=GOOG&range=5d');
    await expect(stocka.button('5D')).toHaveAttribute('aria-pressed', 'true');
  });
});
