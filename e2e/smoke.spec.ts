import { expect, test } from './stocka';

test('opens with a search box that is ready for typing', async ({ page, stocka }) => {
  await stocka.open();
  await expect(page).toHaveTitle('Stocka');
  await expect(stocka.heading).toHaveText('Look up a stock');
  await expect(stocka.field).toBeFocused();
});

const EXAMPLES = [
  ['AAPL', 'Apple Inc.', '273.55'],
  ['MSFT', 'Microsoft Corporation', '486.21'],
  ['GOOG', 'Alphabet Inc.', '311.04'],
  ['SPY', 'SPDR S&P 500 ETF', '689.12'],
  ['^GSPC', 'S&P 500', '6,901.45'],
  ['BTC-USD', 'Bitcoin USD', '88,012.40'],
] as const;

for (const [symbol, name, price] of EXAMPLES) {
  test(`the example ${symbol} opens with prices, chart, figures and history`, async ({ page, stocka }) => {
    await stocka.open();
    const example = page.getByRole('link').filter({ has: page.getByText(symbol, { exact: true }) });
    await example.click();
    await stocka.expectQuote(name, price);
    await expect(stocka.field).toHaveValue(symbol);
    await expect(page).toHaveTitle(/ [▲▼] \d+\.\d\d% · Stocka$/);
    expect((await page.title()).startsWith(`${symbol} ${price} `)).toBe(true);
    await expect(stocka.value('52-week low – high')).toHaveText(/[\d,.]+ – [\d,.]+/);
    await expect(stocka.history.getByRole('rowheader').first()).toHaveText('Dec 23, 2026');
  });
}

test('the example with three stocks opens as a comparison', async ({ page, stocka }) => {
  await stocka.open();
  await page.getByRole('link', { name: 'compare Apple, Microsoft and Alphabet' }).click();
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.value('MSFT')).toContainText('%');
  await expect(stocka.value('GOOG')).toContainText('%');
  await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT+GOOG');
});

test('needs nothing but its own server', async ({ page, stocka, baseURL }) => {
  const others: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(baseURL!) && !request.url().startsWith('data:')) others.push(request.url());
  });
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  expect(others).toEqual([]);
});

test('only allows scripts that were part of the build', async ({ page, problems }) => {
  const response = (await page.goto('/'))!;
  const policy = response.headers()['content-security-policy'];
  expect(policy).toContain("default-src 'none'");
  expect(policy).toMatch(/script-src 'self' 'sha256-[^']+'/);
  expect(policy).not.toMatch(/script-src[^;]*unsafe/);

  const isBlocked = await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.head.append(script);
    return !('injected' in window);
  });
  expect(isBlocked).toBe(true);
  expect(problems.splice(0)).toEqual([expect.stringContaining('Content Security Policy')]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('already shows the search box and the examples', async ({ page, stocka }) => {
    await page.goto('/');
    await expect(stocka.heading).toHaveText('Look up a stock');
    await expect(stocka.field).toBeVisible();
    await expect(page.getByRole('link', { name: 'AAPL Apple' })).toHaveAttribute('href', '/?symbol=AAPL');
    // The styles are part of the page as well.
    await expect(page.getByRole('button', { name: 'Look up' })).toHaveCSS('background-color', 'rgb(35, 112, 205)');
  });
});
