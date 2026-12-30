import type { Page } from '@playwright/test';
import type { ChartResponse } from '../shared/api';
import { decodeBars, toRealTime } from '../shared/bars';
import { expect, test } from './stocka';
import type { Stocka } from './stocka';

const FRAMES = ['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'Max'] as const;
const AMBER = '#d28e05';

/** Prices in real time, straight from the server. */
async function pricesOf(page: Page, symbol: string, range: string) {
  const answer = await page.request.get(`/api/chart/${encodeURIComponent(symbol)}?range=${range}`);
  const { quote, bars, offsets } = (await answer.json()) as ChartResponse;
  const { time, close } = decodeBars(bars);
  return { time: toRealTime(time, offsets), close, previousClose: quote.previousClose! };
}

/** Changes per time frame, as the page of the stock itself shows them. */
async function changesOf(stocka: Stocka, symbol: string, name: string): Promise<Record<string, string>> {
  await stocka.open(`/?symbol=${symbol}`);
  await expect(stocka.heading).toHaveText(name);
  const changes: Record<string, string> = {};
  for (const frame of FRAMES) {
    await stocka.button(frame).click();
    await expect(stocka.page.locator('app-quote-page')).toHaveAttribute('aria-busy', 'false');
    await expect(stocka.button(frame)).toHaveAttribute('aria-pressed', 'true');
    changes[frame] = await stocka.value('Change').innerText();
  }
  return changes;
}

test.describe('comparing stocks', () => {
  test('a typed symbol becomes a line', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    expect(await stocka.hasColor(AMBER)).toBe(false);
    await stocka.compareWith('msft');
    await expect(stocka.value('MSFT')).toHaveText(/▲ \d+\.\d\d%/);
    await expect.poll(() => stocka.hasColor(AMBER)).toBe(true);
    await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT');
    // The page is still about Apple, and the box is ready for the next one.
    await expect(stocka.heading).toHaveText('Apple Inc.');
    await expect(stocka.compare).toBeFocused();
    await expect(stocka.compare).toHaveValue('');
  });

  test('several typed symbols become as many lines, now and after a reload', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.compareWith('msft, goog');
    await expect(stocka.value('MSFT')).toContainText('%');
    await expect(stocka.value('GOOG')).toContainText('%');
    await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT+GOOG');
    const before = await page.locator('.chart-readout').innerText();
    await page.reload();
    await expect(page.locator('.chart-readout')).toHaveText(before, { useInnerText: true });
  });

  test('says the same as the pages of the stocks, in every time frame', async ({ stocka }) => {
    const apple = await changesOf(stocka, 'AAPL', 'Apple Inc.');
    const microsoft = await changesOf(stocka, 'MSFT', 'Microsoft Corporation');
    expect(new Set(Object.values(microsoft)).size).toBe(FRAMES.length);
    await stocka.open('/?symbol=AAPL&compare=MSFT');
    for (const frame of FRAMES) {
      await stocka.button(frame).click();
      await expect(stocka.value('AAPL'), frame).toHaveText(apple[frame]);
      await expect(stocka.value('MSFT'), frame).toHaveText(microsoft[frame]);
    }
  });

  test('a company name leads to its line, too', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.compare.pressSequentially('micro');
    await expect(stocka.suggestions).toHaveCount(1);
    await stocka.suggestions.first().click();
    await expect(stocka.value('MSFT')).toContainText('%');
    await expect(stocka.suggestions).toHaveCount(0);
    await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT');
  });

  test('a link brings back everything', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=GOOG+SPY&range=5y');
    await expect(stocka.value('GOOG')).toContainText('%');
    await expect(stocka.value('SPY')).toContainText('%');
    const before = await stocka.page.locator('.chart-readout').innerText();
    await page.reload();
    await expect(page.locator('.chart-readout')).toHaveText(before, { useInnerText: true });

    // Back and Forward do the same.
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    await expect(stocka.value('GOOG')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('.chart-readout')).toHaveText(before, { useInnerText: true });
  });

  test('all lines start from zero, wherever the chart begins', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG');
    await expect(stocka.value('GOOG')).toContainText('%');
    const year = await stocka.value('MSFT').innerText();
    const atLeftEdge = async () => {
      const { x, y } = await stocka.pointOnChart(0);
      await page.mouse.move(x + 1, y);
      await expect(stocka.value('Date')).toBeVisible();
      return Promise.all(['AAPL', 'MSFT', 'GOOG'].map((name) => stocka.value(name).innerText()));
    };
    expect(await atLeftEdge()).toEqual(['■ 0.00%', '■ 0.00%', '■ 0.00%']);
    await stocka.button('Zoom in').click();
    await page.mouse.move(0, 0);
    await expect(stocka.value('MSFT')).not.toHaveText(year);
    expect(await atLeftEdge()).toEqual(['■ 0.00%', '■ 0.00%', '■ 0.00%']);
  });

  test('adding a stock does not move the chart', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await page.waitForLoadState('networkidle');
    await stocka.button('Zoom in').click();
    await stocka.button('Zoom in').click();
    await expect.poll(async () => (await stocka.range()).days).toBeLessThan(200);
    const { from, to } = await stocka.range();
    await stocka.compareWith('MSFT');
    await expect(stocka.value('MSFT')).toContainText('%');
    expect(await stocka.range()).toMatchObject({ from, to });
  });

  test('stocks can go again, and candles come back', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.button('Candles').click();
    await stocka.compareWith('MSFT');
    await stocka.compareWith('GOOG');
    await expect(stocka.value('GOOG')).toContainText('%');
    await expect(stocka.button('Candles')).toBeDisabled();
    const google = await stocka.value('GOOG').innerText();

    await stocka.button('Remove MSFT').click();
    await expect(stocka.value('MSFT')).toHaveCount(0);
    await expect(stocka.value('GOOG')).toHaveText(google);
    expect(await stocka.hasColor(AMBER)).toBe(false);
    // Without a mouse, the focus moves on to where the next stock can be added.
    await stocka.button('Remove GOOG').press('Enter');
    await expect(stocka.compare).toBeFocused();
    await expect(page).toHaveURL('/?symbol=AAPL');
    await expect(stocka.button('Candles')).toHaveAttribute('aria-pressed', 'true');
    await expect(stocka.value('High')).toBeVisible();
  });

  test('four stocks are enough for one chart', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG+SPY+BRK-B');
    await expect(stocka.value('SPY')).toContainText('%');
    await expect(stocka.value('BRK-B')).toHaveCount(0);
    await expect(stocka.compare).not.toBeEditable();
    await expect(stocka.compare).toHaveAttribute('placeholder', 'No more than 4 stocks');
    await stocka.button('Remove GOOG').click();
    await stocka.compareWith('BRK-B');
    await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT+SPY+BRK-B');
  });
});

test.describe('across time zones', () => {
  test('Bitcoin has the price of the same moment', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=BTC-USD&range=1d');
    await expect(stocka.value('BTC-USD')).toContainText('%');
    const { time, close, previousClose } = await pricesOf(page, 'BTC-USD', '1d');
    await stocka.chart.focus();
    await stocka.chart.press('Home');
    await expect(stocka.value('Time')).toHaveText('Dec 23, 9:30 AM');
    // Half past nine in New York is half past two in the afternoon in UTC.
    const index = time.indexOf(Date.UTC(2026, 11, 23, 14, 30) / 1000);
    const change = close[index] / previousClose - 1;
    const text = `${change > 0 ? '▲' : '▼'} ${(Math.abs(change) * 100).toFixed(2)}%`;
    await expect(stocka.value('BTC-USD')).toHaveText(text);
  });

  test('five days are the same days for all of them', async ({ stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=BTC-USD+7203.T+VFIAX&range=5d');
    await expect(stocka.value('Range')).toHaveText('Dec 17, 2026 – Dec 23, 2026');
    await stocka.chart.focus();
    await stocka.chart.press('Home');
    // Bitcoin's own five days begin on the weekend in between.
    for (const symbol of ['AAPL', 'BTC-USD', '7203.T', 'VFIAX']) {
      await expect(stocka.value(symbol), symbol).toHaveText('■ 0.00%');
    }
  });
});

test.describe('when a comparison goes wrong', () => {
  test('an unknown symbol says so and can be removed', async ({ page, stocka }) => {
    await stocka.open('/?symbol=AAPL');
    await stocka.compareWith('MSFT');
    await stocka.compareWith('nonsense');
    await expect(stocka.value('NONSENSE')).toHaveText('no prices');
    await expect(stocka.value('MSFT')).toContainText('%');
    await expect(stocka.heading).toHaveText('Apple Inc.');
    await stocka.button('Remove NONSENSE').click();
    await expect(page).toHaveURL('/?symbol=AAPL&compare=MSFT');
  });

  test('markup from a link stays text', async ({ page, stocka }) => {
    await stocka.open(`/?symbol=AAPL&compare=${encodeURIComponent('<img/src/onerror=alert(1)>')}`);
    await expect(page.getByRole('button', { name: /^Remove <IMG/ })).toBeVisible();
    await expect(page.locator('.chart-readout img')).toHaveCount(0);
  });

  test('one stock can fail without the others', async ({ page, stocka }) => {
    await page.route('**/api/chart/GOOG?*', (route) => route.abort());
    await stocka.open('/?symbol=AAPL&compare=GOOG+MSFT');
    await expect(stocka.value('GOOG')).toHaveText('failed');
    await expect(stocka.value('MSFT')).toContainText('%');
    await stocka.expectQuote('Apple Inc.', '273.55');
    // Another time frame is another chance.
    await page.unroute('**/api/chart/GOOG?*');
    await stocka.button('5D').click();
    await expect(stocka.value('GOOG')).toContainText('%');
  });

  test('a slow stock keeps nobody waiting', async ({ stocka }) => {
    const release = await stocka.hold('**/api/chart/MSFT?*');
    await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.value('GOOG')).toContainText('%');
    await expect(stocka.value('MSFT')).toHaveText('…');
    release();
    await expect(stocka.value('MSFT')).toContainText('%');
  });
});
