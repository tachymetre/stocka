import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { ChartResponse } from '../shared/api';
import { expect, test } from './stocka';

/** Clicks one of the download buttons and reads the file that comes out. */
async function download(page: Page, section: string): Promise<{ name: string; lines: string[] }> {
  const file = page.waitForEvent('download');
  await page
    .locator('.section-head', { has: page.getByRole('heading', { name: section }) })
    .getByRole('button', { name: 'Download CSV' })
    .click();
  const saved = await file;
  const text = await readFile(await saved.path(), 'utf8');
  // Without this mark, Excel would not recognise UTF-8.
  expect(text.startsWith('\uFEFF')).toBe(true);
  return { name: saved.suggestedFilename(), lines: text.slice(1).trimEnd().split(/\r?\n/) };
}

test('saves the key figures', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.value('Market cap')).toHaveText('4.012T');
  const { name, lines } = await download(page, 'Key figures');
  expect(name).toBe('stock_summary_AAPL.csv');
  expect(lines[0]).toBe('"field","value"');
  expect(lines).toEqual(
    expect.arrayContaining([
      '"symbol","AAPL"',
      '"name","Apple Inc."',
      '"price",273.55',
      '"previousClose",277.95',
      '"time","Dec 23, 2026, 4:00 PM EST"',
      '"marketCap",4012345000000',
      '"earningsDate","Jan 28, 2027"',
    ]),
  );
});

test('saves the prices that the chart shows', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const year = await download(page, 'Price history');
  expect(year.name).toBe('AAPL_history_2025-12-23_2026-12-23.csv');
  expect(year.lines[0]).toBe('"date","open","high","low","close","volume","dividend","split"');
  expect(year.lines[1]).toBe('"2026-12-23",276.99,278.45,271.38,273.55,59554756,,');
  expect(year.lines).toHaveLength(1 + 262);

  await stocka.button('Zoom in').click();
  await expect(page.getByText('164 days in the chart')).toBeVisible();
  const zoomed = await download(page, 'Price history');
  expect(zoomed.name).toBe('AAPL_history_2026-05-08_2026-12-23.csv');
  expect(zoomed.lines).toEqual(year.lines.slice(0, 1 + 164));
});

test('saves dividends and splits as numbers', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&range=max');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.value('Range')).toHaveText('Dec 12, 1980 – Dec 23, 2026');
  const { lines } = await download(page, 'Price history');
  const answer = await page.request.get('/api/chart/AAPL?range=max');
  const { dividends, splits } = ((await answer.json()) as ChartResponse).events!;
  const dateOf = (day: number) => JSON.stringify(new Date(day * 86_400_000).toISOString().slice(0, 10));
  const rows = lines.slice(1).map((line) => line.split(','));
  const column = (index: number) =>
    rows.filter((row) => row[index] !== '').map((row) => [row[0], Number(row[index])]).reverse();
  expect(column(6)).toEqual(dividends.map(([day, amount]) => [dateOf(day), amount]));
  expect(column(7)).toEqual(splits.map(([day], i) => [dateOf(day), [2, 2, 2, 7, 4][i]]));
});

test('saves the prices of all compared stocks', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG');
  await expect(stocka.value('GOOG')).toContainText('%');
  const { name, lines } = await download(page, 'Price history');
  expect(name).toBe('AAPL_MSFT_GOOG_history_2025-12-23_2026-12-23.csv');
  expect(lines[0]).toBe('"date","open","high","low","close","volume","MSFT","GOOG"');
  expect(lines[1]).toBe('"2026-12-23",276.99,278.45,271.38,273.55,59554756,486.21,311.04');
});

test('saves the indicators in the chart', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.showIndicators('Moving average (200)', 'Relative strength (14)');
  const { lines } = await download(page, 'Price history');
  expect(lines[0]).toBe(
    '"date","open","high","low","close","volume","dividend","split","MA 200","RSI 14"',
  );
  const [average, strength] = lines[1].split(',').slice(-2).map(Number);
  await expect(stocka.value('MA 200')).toHaveText(average.toFixed(2));
  await expect(stocka.value('RSI 14')).toHaveText(strength.toFixed(1));
});

test('saves minutes with their time', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&range=1d');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const { name, lines } = await download(page, 'Price history');
  expect(name).toBe('AAPL_history_2026-12-23_2026-12-23.csv');
  expect(lines[1]).toMatch(/^"2026-12-23 16:00",[\d.]+,[\d.]+,[\d.]+,273.55,\d+$/);
  expect(lines.at(-1)).toMatch(/^"2026-12-23 09:30",276.99,/);
});
