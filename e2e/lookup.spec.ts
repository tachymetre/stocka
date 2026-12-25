import { Stocka, expect, test } from './stocka';

test.describe('looking up a stock', () => {
  test('type a ticker, press Enter, and see everything about it', async ({ page, stocka }) => {
    await stocka.open();
    await page.keyboard.type('aapl');
    await page.keyboard.press('Enter');

    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(page).toHaveURL('/?symbol=AAPL');
    await expect(page.getByTestId('change')).toHaveText('▼ 4.40 (1.58%)');
    await expect(page.getByText('Market closed · Dec 23, 2026, 4:00 PM EST')).toBeVisible();
    await expect(page.getByText('AAPL · Simulated')).toBeVisible();

    const figures = {
      'Previous close': '277.95',
      Open: '276.99',
      'Day low – high': '271.38 – 278.45',
      '52-week low – high': '250.19 – 313.62',
      Bid: '273.40',
      Ask: '273.62',
      Volume: '59,554,756',
      'Average volume': '48,210,000',
      'Market cap': '4.012T',
      Beta: '1.11',
      'P/E ratio (12 months)': '36.62',
      'EPS (12 months)': '7.47',
      'Dividend (yield)': '1.04 (0.38%)',
      'Ex-dividend date': 'Nov 9, 2026',
      'Next earnings': 'Jan 28, 2027',
      '1-year target': '287.71',
      Sector: 'Technology',
      Industry: 'Consumer Electronics',
    };
    for (const [label, value] of Object.entries(figures)) {
      await expect(stocka.value(label), label).toHaveText(value);
    }
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
    await expect(stocka.value('High')).toHaveText('313.62');
    await expect(stocka.value('Low')).toHaveText('250.19');
  });

  test('finds the page for the first quote ready, which nobody could notice before', async ({ page, stocka }) => {
    await stocka.open();
    const quotePage = page.locator('app-quote-page');
    await expect(quotePage).toHaveCount(1);
    await expect(quotePage).toBeHidden();
    // Nothing to scroll to, and nothing for the Tab key to get lost in.
    const [content, scrollable] = await page.evaluate(() => [
      document.querySelector('footer')!.getBoundingClientRect().bottom,
      document.documentElement.scrollHeight,
    ]);
    expect(scrollable).toBeCloseTo(content, -1);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await quotePage.evaluate((element) => element.contains(document.activeElement))).toBe(false);
    }

    const canvas = page.locator('.chart-plot canvas').first();
    const before = await canvas.evaluate((element) => (element as HTMLCanvasElement).width);
    await stocka.lookUp('aapl');
    await stocka.expectQuote('Apple Inc.', '273.55');
    expect(before, 'the chart already had its size').toBe(1088);
    await expect(stocka.heading).toHaveCount(1);
  });

  test('works with the button as well', async ({ stocka }) => {
    await stocka.open();
    await stocka.field.fill('msft');
    await stocka.button('Look up').click();
    await stocka.expectQuote('Microsoft Corporation', '486.21');
  });

  test('understands the way brokers write share classes', async ({ page, stocka }) => {
    await stocka.open();
    await stocka.lookUp(' brk.b ');
    await stocka.expectQuote('Berkshire Hathaway Inc.', '502.30');
    await expect(page).toHaveURL('/?symbol=BRK-B');
  });

  test('one stock after the other, without touching the mouse', async ({ page, stocka }) => {
    await stocka.open();
    // The box keeps the focus and its text is selected, so typing replaces it.
    for (const [symbol, name, price] of [
      ['aapl', 'Apple Inc.', '273.55'],
      ['msft', 'Microsoft Corporation', '486.21'],
      ['goog', 'Alphabet Inc.', '311.04'],
      ['aapl', 'Apple Inc.', '273.55'],
    ]) {
      await page.keyboard.type(symbol);
      await page.keyboard.press('Enter');
      await stocka.expectQuote(name, price);
      await expect(stocka.history.getByRole('rowheader').first()).toHaveText('Dec 23, 2026');
    }
  });

  test('by company name, with the arrow keys', async ({ page, stocka }) => {
    await stocka.open();
    await page.keyboard.type('micro');
    await expect(stocka.suggestions).toHaveText([/MSFT\s*Microsoft Corporation/]);
    await page.keyboard.press('ArrowDown');
    await expect(stocka.suggestions.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    await expect(stocka.suggestions).toHaveCount(0);
  });

  test('by company name, with the mouse', async ({ page, stocka }) => {
    await stocka.open();
    await page.keyboard.type('inc');
    await stocka.suggestions.filter({ hasText: 'Alphabet' }).click();
    await stocka.expectQuote('Alphabet Inc.', '311.04');
    await expect(stocka.field).toHaveValue('GOOG');
  });

  test('Enter means what was typed, even if the mouse rests on a suggestion', async ({ page, stocka }) => {
    await stocka.open();
    const box = (await stocka.field.boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + box.height + 60);
    await page.keyboard.type('goog');
    await expect(stocka.suggestions.first()).toBeVisible();
    await page.keyboard.type('');
    await page.keyboard.press('Enter');
    await stocka.expectQuote('Alphabet Inc.', '311.04');
  });
});

test.describe('links and history', () => {
  test('a link opens the stock in its time frame, also after a reload', async ({ page, stocka }) => {
    await stocka.open('/?symbol=MSFT&range=5d');
    for (let visit = 0; visit < 2; visit++) {
      await stocka.expectQuote('Microsoft Corporation', '486.21');
      await expect(stocka.button('5D')).toHaveAttribute('aria-pressed', 'true');
      await expect(stocka.value('Range')).toHaveText('Dec 17, 2026 – Dec 23, 2026');
      await page.reload();
    }
  });

  test('Back and Forward move between stocks, not between time frames', async ({ page, stocka }) => {
    await stocka.open();
    await stocka.lookUp('AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.button('6M').click();
    await stocka.button('Max').click();
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');

    await page.goBack();
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(page).toHaveURL('/?symbol=AAPL&range=max');
    await expect(stocka.field).toHaveValue('AAPL');
    await page.goBack();
    await expect(stocka.heading).toHaveText('Look up a stock');
    await expect(stocka.field).toHaveValue('');
    await page.goForward();
    await page.goForward();
    await stocka.expectQuote('Microsoft Corporation', '486.21');
  });

  test('an example also opens in a new tab', async ({ context, page, stocka }) => {
    await stocka.open();
    const newTab = context.waitForEvent('page');
    await page.getByRole('link', { name: 'AAPL Apple' }).click({ modifiers: ['ControlOrMeta'] });
    await expect((await newTab).getByTestId('price')).toHaveText('273.55');
    await expect(stocka.heading).toHaveText('Look up a stock');
  });
});

test.describe('before the application has loaded', () => {
  test('Enter already works', async ({ page, stocka }) => {
    // The script arrives late, as on a slow connection.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/main-*.js', async (route) => {
      await released;
      await route.continue().catch(() => {});
    });
    await page.goto('/', { waitUntil: 'commit' });
    await stocka.field.fill('msft');
    await stocka.field.press('Enter');
    await expect(page).toHaveURL('/?symbol=msft');
    release();
    await stocka.expectQuote('Microsoft Corporation', '486.21');
  });

  test('what was typed stays in the box', async ({ page, stocka }) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/main-*.js', async (route) => {
      await released;
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    await stocka.field.fill('micro');
    release();
    await page.waitForFunction(() => performance.getEntriesByName('interactive').length > 0);
    await expect(stocka.field).toHaveValue('micro');
    await expect(stocka.field).toBeFocused();
    // The suggestions for it appear as if the application had been there all along.
    await expect(stocka.suggestions).toHaveCount(1);
  });
});

test.describe('all kinds of instruments', () => {
  test('an index has no fundamentals', async ({ stocka }) => {
    await stocka.open('/?symbol=%5EGSPC');
    await stocka.expectQuote('S&P 500', '6,901.45');
    await expect(stocka.value('Market cap')).toHaveText('–');
    await expect(stocka.page.getByText('Some figures could not be loaded.')).toHaveCount(0);
  });

  test('a currency has four decimals and no volume', async ({ stocka }) => {
    await stocka.open('/?symbol=EURUSD%3DX');
    await stocka.expectQuote('EUR/USD', '1.1782');
    await expect(stocka.value('Previous close')).toHaveText('1.1740');
  });

  test('a fund has one price per day, even in five days', async ({ page, stocka }) => {
    await stocka.open('/?symbol=VFIAX&range=5d');
    await stocka.expectQuote('Vanguard 500 Index Admiral', '636.20');
    await expect(stocka.value('Range')).toHaveText('Dec 17, 2026 – Dec 23, 2026');
    await expect(page.getByText('5 days in the chart')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Date' })).toBeVisible();
  });

  test('a cryptocurrency trades around the clock', async ({ stocka }) => {
    await stocka.open('/?symbol=BTC-USD&range=1d');
    await stocka.expectQuote('Bitcoin USD', '88,012.40');
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2026, 12:00 AM – 8:59 PM');
  });

  test('today has the same change everywhere, even if yesterday is missing', async ({ page, stocka }) => {
    await stocka.open('/?symbol=BTC-USD');
    await stocka.expectQuote('Bitcoin USD', '88,012.40');
    const [, percent] = /\((.+)\)/.exec(await page.getByTestId('change').innerText())!;
    await expect(stocka.history.locator('tbody tr').filter({ hasText: 'Dec 23, 2026' })).toContainText(percent);
    await expect(page).toHaveTitle(new RegExp(`${percent} · Stocka$`));
    await expect(stocka.history.getByText('Dec 22, 2026')).toHaveCount(0);
  });

  test('a foreign stock keeps its own currency and time', async ({ page, stocka }) => {
    await stocka.open('/?symbol=7203.T&range=1d');
    await stocka.expectQuote('Toyota Motor Corporation', '3,321.00');
    await expect(page.getByText('JPY', { exact: true })).toBeVisible();
    await expect(page.getByText('Market closed · Dec 23, 2026, 3:30 PM JST')).toBeVisible();
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2026, 9:00 AM – 3:30 PM');
  });

  test('times are those of the exchange, wherever the reader is', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, timezoneId: 'Pacific/Auckland', locale: 'de-DE' });
    const stocka = new Stocka(await context.newPage());
    await stocka.open('/?symbol=AAPL&range=1d');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.page.getByText('Dec 23, 2026, 4:00 PM EST')).toBeVisible();
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2026, 9:30 AM – 4:00 PM');
    await context.close();
  });

  test('an open market is announced as open', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-23T18:00:00Z'));
    await page.goto('/?symbol=AAPL');
    await expect(page.getByText(/^Market open · Dec 23, 2026/)).toBeVisible();
  });

  test('a new listing shows the few days it has', async ({ stocka }) => {
    await stocka.open('/?symbol=NEWCO&range=5y');
    await stocka.expectQuote('Newly Listed Co.', '24.80');
    await expect(stocka.value('Range')).toHaveText('Dec 10, 2026 – Dec 23, 2026');
    await expect(stocka.page.getByText('10 days in the chart')).toBeVisible();
  });
});
