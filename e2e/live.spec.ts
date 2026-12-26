import type { Page, Route } from '@playwright/test';
import { TRADING, expect, test } from './stocka';

/** The stocks whose prices the page asks for from now on, or `list` for the whole watchlist. */
function watchRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const [, kind, symbol] = /\/api\/(chart|overview)(?:\/([^?]+))?/.exec(request.url()) ?? [];
    if (kind) requests.push(symbol ?? 'list');
  });
  return requests;
}

/** What happens when someone switches to another tab, or back. */
function setHidden(page: Page, isHidden: boolean): Promise<void> {
  return page.evaluate((isHidden) => {
    Object.defineProperty(document, 'hidden', { value: isHidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, isHidden);
}

test.describe('while the market is open', () => {
  test.beforeEach(({ stocka }) => stocka.setClock(TRADING));

  test('the whole page of a stock follows it', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.live).toHaveAttribute('aria-pressed', 'true');
    const before = await stocka.fingerprint();

    await stocka.trade({ AAPL: 280 });
    // What the server remembers can be old, so the first look comes early.
    await stocka.skip(1);
    await expect(stocka.price).toHaveText('280.00');
    await expect(page.getByTestId('change')).toHaveText('▲ 2.05 (0.74%)');
    await expect(page).toHaveTitle('AAPL 280.00 ▲ 0.74% · Stocka');
    await expect(stocka.history.getByRole('row').nth(1).getByRole('cell').nth(3)).toHaveText('280.00');
    expect(await stocka.fingerprint()).not.toBe(before);

    await stocka.trade({ AAPL: 270 });
    await stocka.skip(15);
    await expect(stocka.price).toHaveText('270.00');
    await expect(page.getByTestId('change')).toHaveText('▼ 7.95 (2.86%)');
    // Nobody wants to have every single price read out.
    await expect(page.getByRole('status')).toHaveText('Apple Inc., 273.55 USD');
  });

  test('so does a chart of today, together with the stocks in it', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=MSFT&range=1d');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.value('MSFT')).toHaveText(/%/);
    await page.waitForLoadState('networkidle');
    const requests = watchRequests(page);
    await stocka.trade({ AAPL: 291.85, MSFT: 509.66 });
    await stocka.skip(15);
    await expect(stocka.price).toHaveText('291.85');
    // Measured from the closing prices of the day before, 277.95 and 485.39.
    await expect(stocka.value('AAPL')).toHaveText('▲ 5.00%');
    await expect(stocka.value('MSFT')).toHaveText('▲ 5.00%');
    expect(requests.sort()).toEqual(['AAPL', 'MSFT']);
  });

  test('and the watchlist', async ({ page, stocka }) => {
    await stocka.open();
    await expect(stocka.line('BTC-USD').locator('.change')).toHaveText(/%/);
    await expect(stocka.live).toBeVisible();
    await stocka.trade({ AAPL: 280, MSFT: 480 });
    // Six stocks at three seconds each.
    await stocka.skip(18);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/280\.00/);
    await expect(stocka.line('AAPL').locator('.change')).toHaveText('▲ 0.74%');
    await expect(stocka.line('MSFT').locator('.price')).toHaveText(/480\.00/);
    await expect(stocka.line('GOOG').locator('.price')).toHaveText(/311\.04/);
  });

  test('nothing but the prices moves, and nobody loses their place', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&range=5d');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.button('Zoom in').click();
    await stocka.button('Zoom in').click();
    const { x, y } = await stocka.pointOnChart(0.3);
    await page.mouse.move(x, y);
    await stocka.compare.focus();
    const state = async () => ({
      time: await stocka.value('Time').innerText(),
      close: await stocka.value('Close').innerText(),
      focus: await page.evaluate(() => document.activeElement?.id),
      chart: await stocka.chart.boundingBox(),
      scroll: await page.evaluate(() => scrollY),
    });
    const before = await state();
    await page.evaluate(() => {
      const shifts = ((window as unknown as { shifts: number[] }).shifts = [] as number[]);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) shifts.push((entry as unknown as { value: number }).value);
      }).observe({ type: 'layout-shift' });
    });
    for (const price of ['280.00', '268.10', '281.25']) {
      await stocka.trade({ AAPL: Number(price) });
      await stocka.skip(15);
      await expect(stocka.price).toHaveText(price);
    }
    expect(await state()).toEqual(before);
    expect(await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts)).toEqual([]);
  });

  test('the price never goes back when someone changes the time frame', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&range=1d');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.trade({ AAPL: 280 });
    await stocka.skip(1);
    await expect(stocka.price).toHaveText('280.00');
    await page.evaluate(() => {
      const prices = ((window as unknown as { prices: unknown[] }).prices = [] as unknown[]);
      const price = document.querySelector('[data-testid=price]')!;
      const note = () => prices.push(price.textContent);
      new MutationObserver(note).observe(price, { characterData: true, subtree: true });
    });
    // The browser only remembers the year from the time before that.
    await stocka.button('1Y').click();
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
    await stocka.expectQuote('Apple Inc.', '280.00');
    const latest = stocka.history.getByRole('row').nth(1).getByRole('cell').nth(3);
    await expect(latest).toHaveText('280.00');
    expect(await page.evaluate(() => (window as unknown as { prices: unknown[] }).prices)).toEqual([]);
  });

  test('someone can drag the chart right through it', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&range=6m');
    await stocka.expectQuote('Apple Inc.', '273.55');
    const drag = async (whileDragging: () => Promise<unknown>) => {
      const [from, to] = [await stocka.pointOnChart(0.3), await stocka.pointOnChart(0.7)];
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 5 });
      await whileDragging();
      await page.mouse.move(to.x, to.y, { steps: 5 });
      await page.mouse.up();
      await page.mouse.move(5, 5);
      const range = await stocka.value('Range').innerText();
      await stocka.button('Reset').click();
      return range;
    };
    const undisturbed = await drag(async () => {});
    await stocka.trade({ AAPL: 280 });
    const disturbed = await drag(async () => {
      await stocka.skip(15);
      await expect(stocka.price).toHaveText('280.00');
    });
    expect(disturbed).toBe(undisturbed);
  });

  test('it can be paused, for every stock', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await page.waitForLoadState('networkidle');
    const requests = watchRequests(page);
    await stocka.live.click();
    await expect(stocka.live).toHaveAttribute('aria-pressed', 'false');
    await stocka.trade({ AAPL: 280, MSFT: 480 });
    await stocka.skip(120);
    expect(requests).toEqual([]);
    // A lookup is not a refresh, but it does not end the pause either.
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '480.00');
    await page.waitForLoadState('networkidle');
    requests.length = 0;
    await stocka.skip(120);
    expect(requests).toEqual([]);

    await stocka.trade({ MSFT: 481 });
    await stocka.live.click();
    await expect(stocka.price).toHaveText('481.00');
  });

  test('it rests in the background, and catches up right after', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await page.waitForLoadState('networkidle');
    const requests = watchRequests(page);
    await setHidden(page, true);
    await stocka.trade({ AAPL: 280 });
    await stocka.skip(600);
    expect(requests).toEqual([]);
    await setHidden(page, false);
    await expect(stocka.price).toHaveText('280.00');
    expect(requests).toEqual(['AAPL']);
  });

  test('a server that fails is not bothered, and nothing gets lost', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.trade({ AAPL: 274 });
    await stocka.skip(1);
    await expect(stocka.price).toHaveText('274.00');
    const requests = watchRequests(page);
    const fail = (route: Route) => route.abort();
    await page.route('**/api/chart/**', fail);
    // Each pause is twice as long as the one before.
    for (const seconds of [15, 30, 60, 120]) {
      requests.length = 0;
      await stocka.skip(seconds - 2);
      expect(requests).toEqual([]);
      const failure = page.waitForEvent('requestfailed');
      await stocka.skip(2);
      await failure;
      expect(requests).toEqual(['AAPL']);
    }
    await stocka.expectQuote('Apple Inc.', '274.00');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.unroute('**/api/chart/**', fail);
    await stocka.trade({ AAPL: 280 });
    await stocka.skip(240);
    await expect(stocka.price).toHaveText('280.00');
    // Everything is as before, and so is the pause.
    await stocka.trade({ AAPL: 281 });
    await stocka.skip(15);
    await expect(stocka.price).toHaveText('281.00');
  });
});

test.describe('when the market is closed', () => {
  test('a page that stays open overnight is up to date in the morning', async ({ stocka }) => {
    await stocka.setClock(new Date('2026-12-24T01:00:00Z'));
    // Bitcoin never sleeps, so the page has something to do all night.
    await stocka.trade({ 'BTC-USD': 88_100 }, ['2026-12-24T00:00Z', '2026-12-24T23:59Z']);
    await stocka.open();
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,100\.00/);
    await expect(stocka.live).toBeVisible();
    await stocka.trade({ 'BTC-USD': 88_200 });
    await stocka.skip(15);
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,200\.00/);

    // A minute after the opening bell in New York.
    await stocka.trade({ AAPL: 275 }, ['2026-12-24T14:30Z', '2026-12-24T18:00Z']);
    await stocka.trade({ 'BTC-USD': 88_300 });
    await stocka.skip(13.5 * 3_600 + 60);
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,300\.00/);
    await stocka.skip(15);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/275\.00/);
    // From now on, it follows both.
    await stocka.trade({ AAPL: 276 });
    await stocka.skip(15);
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/276\.00/);
  });

  test('those who have paused the prices can still go on', async ({ page, stocka }) => {
    await stocka.setClock(new Date('2026-12-23T20:59:50Z'));
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.live.click();
    await expect(stocka.live).toHaveAttribute('aria-pressed', 'false');
    await stocka.trade({ AAPL: 274 });
    await stocka.skip(3_600);
    // Someone comes back, and the page looks at the clock again.
    await setHidden(page, true);
    await setHidden(page, false);
    await expect(stocka.live).toHaveAttribute('aria-pressed', 'false');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.live.click();
    await expect(page.getByText('Market closed · Dec 23, 2026, 4:00 PM EST')).toBeVisible();
    await expect(stocka.live).toHaveCount(0);
    await expect(stocka.price).toHaveText('274.00');
  });

  test('nothing pretends to be live', async ({ page, stocka }) => {
    await stocka.setClock(new Date('2026-12-24T01:00:00Z'));
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(page.getByText('Market closed · Dec 23, 2026, 4:00 PM EST')).toBeVisible();
    await expect(stocka.live).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    const requests = watchRequests(page);
    await stocka.skip(590);
    expect(requests).toEqual([]);
    // Maybe a new day has begun.
    await stocka.skip(10);
    await expect.poll(() => requests).toEqual(['AAPL']);
  });

  test('the last price of the day still arrives after the bell', async ({ page, stocka }) => {
    await stocka.setClock(new Date('2026-12-23T20:59:50Z'));
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.live).toBeVisible();
    await stocka.trade({ AAPL: 273.7 });
    await stocka.skip(15);
    await expect(stocka.price).toHaveText('273.70');
    await expect(page.getByText('Market closed · Dec 23, 2026, 4:00 PM EST')).toBeVisible();
    await expect(stocka.live).toHaveCount(0);
  });
});
