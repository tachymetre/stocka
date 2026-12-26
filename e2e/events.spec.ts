import type { Page } from '@playwright/test';
import type { ChartResponse, StockEvents } from '../shared/api';
import { expect, test } from './stocka';
import type { Stocka } from './stocka';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A day of the server as the page writes it. */
function dateOf(day: number): string {
  const date = new Date(day * 86_400_000);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** What happened to a stock, straight from the server. */
async function eventsOf(page: Page, symbol: string, range: string): Promise<StockEvents> {
  const answer = await page.request.get(`/api/chart/${symbol}?range=${range}`);
  return ((await answer.json()) as ChartResponse).events!;
}

/** The day under the crosshair and what happened then, or an empty text when nothing did. */
async function spokenEvent(stocka: Stocka): Promise<string> {
  const text = (await stocka.chart.getAttribute('aria-valuetext'))!;
  const [, event = ''] = /^(?:Date|Time) (.+? (?:Split|Dividend) .+), Open /.exec(text) ?? [];
  return event;
}

/** Everything that happened to a stock, newest first, the way the page puts it. */
function textsOf({ dividends, splits }: StockEvents): string[] {
  return [
    ...dividends.map(([day, amount]) => ({ day, text: `Dividend ${amount.toFixed(8).replace(/(\.\d\d.*?)0+$/, '$1')} USD` })),
    ...splits.map(([day, ratio]) => ({ day, text: `Split ${ratio}` })),
  ]
    .sort((a, b) => b.day - a.day)
    .map(({ day, text }) => `${dateOf(day)}, ${text}`);
}

test('the dividends of a year are marked on their days', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const { dividends } = await eventsOf(page, 'AAPL', '1y');
  const marks = await stocka.marks();
  expect(marks).toHaveLength(dividends.length);
  for (const [i, { x, y }] of marks.entries()) {
    const [day, amount] = dividends[i];
    // Straight above the mark is the price of that day.
    await page.mouse.move(x, y - 100);
    await expect(stocka.value('Date')).toHaveText(dateOf(day));
    // Next to it are other days, but nobody has to hit it exactly.
    await page.mouse.move(x + 8, y - 100);
    await expect(stocka.value('Date')).not.toHaveText(dateOf(day));
    expect(await spokenEvent(stocka)).toBe('');
    await page.mouse.move(x + 8, y);
    await expect(stocka.value('Date')).toHaveText(dateOf(day));
    expect(await spokenEvent(stocka)).toBe(`${dateOf(day)}, Dividend ${amount.toFixed(2)} USD`);
  }
});

test('in 46 years, a mouse can still reach every single one', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&range=max');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.value('Range')).toHaveText('Dec 12, 1980 – Dec 23, 2026');
  const expected = textsOf(await eventsOf(page, 'AAPL', 'max'));
  expect(expected.length).toBeGreaterThan(90);
  const [{ y }] = await stocka.marks();
  const { x: left, width } = (await stocka.chart.boundingBox())!;
  const found = new Set<string>();
  for (let x = left; x < left + width; x += 2) {
    await page.mouse.move(x, y);
    found.add(await spokenEvent(stocka));
  }
  expect([...found].filter(Boolean).reverse()).toEqual(expected);
});

test('Shift and an arrow key lead from one to the next, wherever they are', async ({ page, stocka }) => {
  await stocka.open('/?symbol=GOOG');
  await stocka.expectQuote('Alphabet Inc.', '311.04');
  await page.waitForLoadState('networkidle');
  await stocka.chart.focus();
  const expected = textsOf(await eventsOf(page, 'GOOG', 'max'));
  for (const text of expected) {
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => spokenEvent(stocka)).toBe(text);
  }
  expect(expected.slice(-3).map((text) => text.split(', ').at(-1))).toEqual([
    'Split 20:1',
    'Split 1.003:1',
    'Split 2.002:1',
  ]);
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => spokenEvent(stocka)).toBe(expected.at(-2));
  // The chart has followed, twelve years into the past.
  await page.keyboard.press('Escape');
  expect((await stocka.range()).from.getUTCFullYear()).toBeLessThanOrEqual(2014);
});

test('a split and a dividend can share a day, and a day can be a Sunday', async ({ page, stocka }) => {
  await stocka.open('/?symbol=7203.T&range=max');
  await stocka.expectQuote('Toyota Motor Corporation', '3,321.00');
  await expect(stocka.value('Range')).toHaveText(/1999/);
  await stocka.chart.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => spokenEvent(stocka)).toBe('Sep 29, 2021, Split 5:1, dividend 24.00 JPY');

  await stocka.lookUp('MSFT');
  await stocka.expectQuote('Microsoft Corporation', '486.21');
  await expect(stocka.value('Range')).toHaveText(/1986/);
  await stocka.chart.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  // The first day with the new price is a Monday.
  await expect.poll(() => spokenEvent(stocka)).toBe('Mar 29, 1999, Split 2:1');
});

test('charts of some days have them, too', async ({ page, stocka }) => {
  await stocka.open('/?symbol=SPY&range=5d');
  await stocka.expectQuote('SPDR S&P 500 ETF', '689.12');
  expect(await stocka.marks()).toHaveLength(1);
  await stocka.chart.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => spokenEvent(stocka)).toBe('Dec 18, 9:30 AM, Dividend 1.99 USD');
  await stocka.lookUp('NODETAIL');
  await stocka.button('1D').click();
  await expect(stocka.value('Range')).toHaveText('Dec 23, 2026, 9:30 AM – 4:00 PM');
  expect(await stocka.marks()).toHaveLength(1);
});

test('they stay with candles and on both scales, but not next to other stocks', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const before = await stocka.marks();
  expect(before).toHaveLength(4);
  await stocka.button('Candles').click();
  await stocka.button('Log scale').click();
  await expect.poll(() => stocka.marks()).toEqual(before);
  await stocka.compareWith('MSFT');
  await expect(stocka.value('MSFT')).toContainText('%');
  await stocka.chart.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(stocka.chart).toHaveAttribute('aria-valuetext', /^Range /);
  await stocka.button('Remove MSFT').click();
  await expect.poll(() => stocka.marks()).toEqual(before);
});

test('there is no empty row where nobody pays anything', async ({ page, stocka }) => {
  // This company has never paid anything, but it could one day.
  await stocka.open('/?symbol=BRK-A');
  await stocka.expectQuote('Berkshire Hathaway Inc.', '753,450.00');
  expect(await stocka.marks()).toEqual([]);
  // For coins, the prices fill the whole width there.
  await stocka.lookUp('BTC-USD');
  await stocka.expectQuote('Bitcoin USD', '88,012.40');
  await expect.poll(async () => (await stocka.marks()).length).toBe(1);
  await stocka.chart.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(stocka.chart).toHaveAttribute('aria-valuetext', /^Range /);
});
