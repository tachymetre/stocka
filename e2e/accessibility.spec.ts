import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './stocka';

async function expectNoViolations(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const summary = violations.map(({ id, help, nodes }) => ({ id, help, where: nodes.map(({ html }) => html) }));
  expect(summary).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`checked by axe, ${colorScheme}`, () => {
    test.use({ colorScheme });

    test('start page', async ({ page, stocka }) => {
      await stocka.saveWatchlist('AAPL', 'MSFT', 'E500', 'NOPE');
      await stocka.open();
      await expect(stocka.button('Try again')).toBeVisible();
      await expect(stocka.line('AAPL').locator('.change')).toHaveText(/%/);
      await expectNoViolations(page);
    });

    test('a stock', async ({ page, stocka }) => {
      await stocka.open('/?symbol=AAPL');
      await stocka.expectQuote('Apple Inc.', '273.55');
      await expect(stocka.value('Market cap')).toHaveText('4.012T');
      await expectNoViolations(page);
    });

    test('a comparison', async ({ page, stocka }) => {
      await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG+NOPE');
      await stocka.expectQuote('Apple Inc.', '273.55');
      await expect(stocka.value('MSFT')).toContainText('%');
      await expect(stocka.value('NOPE')).toHaveText('no prices');
      await stocka.button('Log scale').click();
      await expectNoViolations(page);
    });

    test('indicators and their menu', async ({ page, stocka }) => {
      await stocka.open('/?symbol=AAPL');
      await stocka.expectQuote('Apple Inc.', '273.55');
      await stocka.showIndicators();
      await stocka.button('Indicators').click();
      await expect(page.getByLabel('Moving average (50)')).toBeVisible();
      await expectNoViolations(page);
    });

    test('suggestions', async ({ page, stocka }) => {
      await stocka.open();
      await stocka.field.fill('inc');
      await expect(stocka.suggestions.first()).toBeVisible();
      await stocka.field.press('ArrowDown');
      await expectNoViolations(page);
    });

    test('an unknown symbol', async ({ page, stocka }) => {
      await stocka.open('/?symbol=APPLE');
      await expect(page.getByRole('heading', { name: 'Did you mean one of these?' })).toBeVisible();
      await expectNoViolations(page);
    });

    test('a time frame without prices and without figures', async ({ page, stocka }) => {
      await page.route('**/api/details/*', (route) => route.abort());
      await stocka.open('/?symbol=VFIAX&range=1d');
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(page.getByText('Some figures could not be loaded.')).toBeVisible();
      await expectNoViolations(page);
    });
  });
}

/** Goes through the page with the Tab key, and collects the names of everything that gets the focus. */
async function tabThrough(page: Page): Promise<string[]> {
  const stops: string[] = [];
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return null;
      const { outlineStyle, outlineWidth } = getComputedStyle(element);
      const [caption] = element instanceof HTMLInputElement ? element.labels! : [];
      const label =
        element.getAttribute('aria-label') ??
        element.getAttribute('aria-labelledby') ??
        caption?.textContent;
      return {
        name: label ?? element.textContent?.trim() ?? '',
        isVisible: outlineStyle !== 'none' && Number.parseFloat(outlineWidth) >= 2,
      };
    });
    if (!stop) break;
    expect.soft(stop.isVisible, `focus on “${stop.name}”`).toBe(true);
    stops.push(stop.name.replace(/\s+/g, ' '));
  }
  return stops;
}

test('every stop of the Tab key on the start page has a name and a visible focus', async ({ page, stocka }) => {
  await stocka.saveWatchlist('AAPL', 'MSFT');
  await stocka.open();
  for (const symbol of ['AAPL', 'MSFT']) await expect(stocka.line(symbol).locator('.change')).toHaveText(/%/);
  await expect(stocka.field).toBeFocused();
  expect(await tabThrough(page)).toEqual([
    'Look up',
    'compare Apple, Microsoft and Alphabet',
    'AAPL AAPL Inc. 273.55 USD ▼ 1.58%',
    'Remove AAPL from the watchlist',
    'MSFT MSFT Inc. 486.21 USD ▲ 0.17%',
    'Remove MSFT from the watchlist',
  ]);
});

test('every stop of the Tab key on a stock’s page has a name and a visible focus', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&compare=MSFT');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.button('Remove MSFT')).toBeVisible();
  await stocka.field.focus();
  expect(await tabThrough(page)).toEqual([
    'Look up',
    '★ Watch',
    '1D',
    '5D',
    '1M',
    '6M',
    'YTD',
    '1Y',
    '5Y',
    'Max',
    'Line',
    // Candles are not available while stocks are compared.
    'Zoom out',
    'Zoom in',
    'Reset',
    'Compare with',
    'Remove MSFT',
    'Price chart of AAPL, compared with MSFT',
    'Log scale',
    'Download CSV',
    'Download CSV',
    'history-title',
  ]);
});

test('a screen reader hears about the new stock', async ({ page, stocka }) => {
  await stocka.open();
  await stocka.lookUp('msft');
  const status = page.locator('app-root > [role=status]');
  await expect(status).toHaveText('Microsoft Corporation, 486.21 USD');
  await stocka.compareWith('aapl');
  await expect(status).toHaveText('Microsoft Corporation, 486.21 USD, compared with AAPL');
});

for (const [name, path, last] of [
  ['the start page', '/', '88,012.40'],
  ['a stock’s page', '/?symbol=AAPL', '4.012T'],
] as const) test(`text on ${name} can grow to twice its size`, async ({ page, stocka }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stocka.open(path);
  await expect(page.getByText(last)).toBeVisible();
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const cutOff = await page.evaluate(() =>
    [...document.querySelectorAll('button, dt, dd, h1, h2, strong, .price, .change')]
      .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline')
      .map((element) => element.textContent?.trim()),
  );
  expect(cutOff).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
