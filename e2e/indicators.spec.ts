import type { Page } from '@playwright/test';
import type { ChartResponse } from '../shared/api';
import { decodeBars } from '../shared/bars';
import { expect, test } from './stocka';

const AMBER = '#d28e05';
const VIOLET = '#9887ef';

/** Every closing price of a stock, straight from the server. */
async function closesOf(page: Page, symbol: string, range = 'max'): Promise<number[]> {
  const answer = await page.request.get(`/api/chart/${symbol}?range=${range}`);
  return [...decodeBars(((await answer.json()) as ChartResponse).bars).close];
}

const average = (prices: number[]) => prices.reduce((sum, price) => sum + price, 0) / prices.length;

/** The relative strength as in the book: with averages that are kept separately. */
function strengthOf(closes: number[]): number {
  const changes = closes.slice(1).map((price, i) => price - closes[i]);
  const smooth = (moves: number[]) =>
    moves.slice(14).reduce((before, move) => (before * 13 + move) / 14, average(moves.slice(0, 14)));
  const gain = smooth(changes.map((change) => Math.max(change, 0)));
  const loss = smooth(changes.map((change) => Math.max(-change, 0)));
  return 100 - 100 / (1 + gain / loss);
}

test('the averages are those of the last 50 and 200 days', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.showIndicators('Moving average (50)', 'Moving average (200)');
  const closes = await closesOf(page, 'AAPL');
  await expect(stocka.value('MA 50')).toHaveText(average(closes.slice(-50)).toFixed(2));
  await expect(stocka.value('MA 200')).toHaveText(average(closes.slice(-200)).toFixed(2));
  expect(await stocka.hasColor(AMBER)).toBe(true);
  expect(await stocka.hasColor(VIOLET)).toBe(true);

  // On the first visible day, too, because there are older prices behind the left edge.
  const { x, y } = await stocka.pointOnChart(0);
  await page.mouse.move(x + 1, y);
  await expect(stocka.value('Date')).toHaveText('Dec 23, 2025');
  const first = closes.length - 262;
  await expect(stocka.value('MA 200')).toHaveText(average(closes.slice(first - 199, first + 1)).toFixed(2));
});

test('the relative strength has a pane of its own', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const before = (await stocka.chart.boundingBox())!.height;
  await stocka.showIndicators('Relative strength (14)');
  await expect(stocka.value('RSI 14')).toHaveText(strengthOf(await closesOf(page, 'AAPL')).toFixed(1));
  expect((await stocka.chart.boundingBox())!.height).toBe(before + 94);
  expect(await stocka.isDrawn()).toBe(true);

  await stocka.button('Indicators').click();
  await page.getByLabel('Relative strength (14)').uncheck();
  await expect(stocka.value('RSI 14')).toHaveCount(0);
  expect((await stocka.chart.boundingBox())!.height).toBe(before);
});

test('they stay for other time frames, other stocks and candles', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.showIndicators('Moving average (50)');
  await stocka.button('1D').click();
  await expect(stocka.value('Range')).toHaveText(/9:30 AM/);
  await expect(stocka.value('MA 50')).toHaveText(average((await closesOf(page, 'AAPL', '1d')).slice(-50)).toFixed(2));

  await stocka.button('1Y').click();
  await stocka.lookUp('MSFT');
  await stocka.expectQuote('Microsoft Corporation', '486.21');
  await expect(stocka.value('MA 50')).toHaveText(average((await closesOf(page, 'MSFT')).slice(-50)).toFixed(2));
  await stocka.button('Candles').click();
  await expect.poll(() => stocka.hasColor('#00a888')).toBe(true);
  expect(await stocka.hasColor(AMBER)).toBe(true);
});

test('they make room for a comparison and come back', async ({ stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.showIndicators('Moving average (50)');
  await stocka.compareWith('MSFT');
  await expect(stocka.value('MSFT')).toContainText('%');
  await expect(stocka.value('MA 50')).toHaveCount(0);
  await expect(stocka.button('Indicators')).toBeDisabled();
  await stocka.button('Remove MSFT').click();
  await expect(stocka.value('MA 50')).toHaveText(/^\s*\d+\.\d\d\s*$/);
});

test('the menu needs no mouse', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const box = page.getByLabel('Moving average (50)');
  await stocka.button('Indicators').focus();
  await page.keyboard.press('Enter');
  await expect(box).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  await page.keyboard.press('Space');
  await expect(stocka.value('MA 50')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await expect(stocka.button('Indicators')).toBeFocused();
});

test('a click next to the menu closes it', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.button('Indicators').click();
  await expect(page.getByLabel('Moving average (50)')).toBeVisible();
  await stocka.heading.click();
  await expect(page.getByLabel('Moving average (50)')).toBeHidden();
});
