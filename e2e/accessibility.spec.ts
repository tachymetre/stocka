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
      await stocka.open();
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

test('every stop of the Tab key has a name and a visible focus', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&compare=MSFT');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.button('Remove MSFT')).toBeVisible();
  await stocka.field.focus();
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
    stops.push(stop.name);
  }
  expect(stops).toEqual([
    'Look up',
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

test('text can grow to twice its size', async ({ page, stocka }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
  const cutOff = await page.evaluate(() =>
    [...document.querySelectorAll('button, dt, dd, h1, h2, [data-testid=price]')]
      .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== 'inline')
      .map((element) => element.textContent?.trim()),
  );
  expect(cutOff).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
