import type { CDPSession, Page } from '@playwright/test';
import { expect, test } from './stocka';

type Finger = readonly [x: number, y: number];

/** Moves fingers from one place to another, the way a touch screen reports it. */
async function swipe(touch: CDPSession, from: readonly Finger[], to: readonly Finger[], steps = 10): Promise<void> {
  const at = (progress: number) =>
    from.map(([x, y], id) => ({
      id,
      x: x + (to[id][0] - x) * progress,
      y: y + (to[id][1] - y) * progress,
    }));
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let step = 1; step <= steps; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(step / steps) });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** How far the page is wider than the screen. */
function overflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

test('from a tap on an example to the chart', async ({ page, stocka }) => {
  await stocka.open();
  await page.getByRole('link', { name: 'AAPL Apple' }).tap();
  await stocka.expectQuote('Apple Inc.', '273.55');
  await expect(stocka.chart).toBeInViewport({ ratio: 0.9 });
});

test('the keyboard makes room for the chart after a lookup', async ({ stocka }) => {
  await stocka.open();
  await stocka.field.tap();
  await stocka.lookUp('msft');
  await stocka.expectQuote('Microsoft Corporation', '486.21');
  await expect(stocka.field).not.toBeFocused();
});

for (const width of [320, 360, 412]) {
  test(`nothing sticks out at ${width} pixels`, async ({ page, stocka }) => {
    await page.setViewportSize({ width, height: 800 });
    await stocka.open();
    expect(await overflow(page)).toBe(0);
    await stocka.lookUp('BTC-USD');
    await stocka.expectQuote('Bitcoin USD', '88,012.40');
    expect(await overflow(page)).toBe(0);
    await stocka.button('Max').tap();
    await expect(stocka.value('Range')).toHaveText('Sep 17, 2014 – Dec 23, 2026');
    expect(await overflow(page)).toBe(0);
  });
}

for (const width of [320, 360, 412]) {
  test(`a watchlist with long names and prices fits into ${width} pixels`, async ({ page, stocka }) => {
    await page.setViewportSize({ width, height: 800 });
    await stocka.saveWatchlist('NIFTY_FIN_SERVICE.NS', 'BTC-USD', 'BRK-A', '7203.T', 'EURUSD=X');
    await stocka.open();
    await expect(stocka.line('BTC-USD').locator('.price')).toHaveText(/88,012\.40/);
    await expect(stocka.line('BRK-A').locator('.price')).toHaveText(/753,450\.00/);
    expect(await overflow(page)).toBe(0);
    for (const symbol of ['BTC-USD', 'BRK-A']) {
      const text = stocka.line(symbol).locator('strong');
      expect(await text.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    }
    for (const line of await stocka.watched.all()) {
      expect((await line.boundingBox())!.height).toBeLessThan(62);
      const [symbol, price, button] = await Promise.all(
        [line.locator('strong'), line.locator('.price'), line.getByRole('button')].map(
          async (part) => (await part.boundingBox())!,
        ),
      );
      expect(symbol.x + symbol.width).toBeLessThanOrEqual(price.x);
      expect(price.x + price.width).toBeLessThanOrEqual(button.x);
    }
    await stocka.line('7203.T').tap();
    await stocka.expectQuote('Toyota Motor Corporation', '3,321.00');
  });
}

test('four stocks with long names fit on a narrow screen', async ({ page, stocka }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await stocka.open('/?symbol=BTC-USD&compare=EURUSD%3DX+7203.T+VFIAX&range=max');
  await stocka.expectQuote('Bitcoin USD', '88,012.40');
  await expect(stocka.value('VFIAX')).toContainText('%');
  expect(await overflow(page)).toBe(0);
});

test('the menu with the indicators opens next to its button', async ({ page, stocka }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.button('Indicators').tap();
  const button = (await stocka.button('Indicators').boundingBox())!;
  const menu = (await page.getByRole('group', { name: 'Indicators' }).boundingBox())!;
  expect(menu.y - (button.y + button.height)).toBeCloseTo(4, 0);
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(320);
  await page.getByText('Relative strength (14)').tap();
  await expect(stocka.value('RSI 14')).toHaveText(/\d+\.\d/);
  expect(await overflow(page)).toBe(0);
});

test('a finger can change the scale without moving the chart', async ({ stocka }) => {
  await stocka.open('/?symbol=AAPL&range=5y');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const range = await stocka.range();
  const picture = await stocka.fingerprint();
  await stocka.button('Log scale').tap();
  await expect(stocka.button('Log scale')).toHaveAttribute('aria-pressed', 'true');
  expect(await stocka.fingerprint()).not.toBe(picture);
  expect(await stocka.range()).toEqual(range);
});

test('a tap near a dividend tells what was paid, and it stays readable', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await stocka.chart.scrollIntoViewIfNeeded();
  const marks = await stocka.marks();
  expect(marks).toHaveLength(4);
  await page.touchscreen.tap(marks[2].x + 10, marks[2].y - 10);
  await expect(stocka.value('Date')).toHaveText('Aug 10, 2026');
  await expect(stocka.chart).toHaveAttribute('aria-valuetext', /^Date Aug 10, 2026, Dividend 0\.27 USD, /);
});

test('buttons are large enough for a finger', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG');
  await stocka.expectQuote('Apple Inc.', '273.55');
  for (const button of await page.getByRole('button').all()) {
    const { width, height } = (await button.boundingBox())!;
    expect.soft(Math.min(width, height), await button.innerText()).toBeGreaterThanOrEqual(24);
  }
});

test.describe('gestures', () => {
  let touch: CDPSession;

  test.beforeEach(async ({ page, stocka }) => {
    const history = page.waitForResponse('**/api/chart/AAPL?range=max');
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await history;
    touch = await page.context().newCDPSession(page);
  });

  test('spreading two fingers zooms in, pinching zooms out', async ({ page, stocka }) => {
    const year = await stocka.range();
    const { x, y } = await stocka.pointOnChart(0.45);
    await swipe(touch, [[x - 30, y], [x + 30, y]], [[x - 90, y], [x + 90, y]]);
    await expect.poll(async () => (await stocka.range()).days).toBeLessThan(year.days / 2);
    const closer = await stocka.range();
    expect(closer.from > year.from && closer.to < year.to).toBe(true);

    await swipe(touch, [[x - 90, y], [x + 90, y]], [[x - 20, y], [x + 20, y]]);
    await expect.poll(async () => (await stocka.range()).days).toBeGreaterThan(year.days);
    // The browser itself must not zoom the page.
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
  });

  test('swiping sideways moves the chart', async ({ page, stocka }) => {
    const year = await stocka.range();
    const { x, y } = await stocka.pointOnChart(0.25);
    await swipe(touch, [[x, y]], [[x + 150, y]]);
    await expect.poll(async () => (await stocka.range()).to < year.to).toBe(true);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test('swiping up scrolls the page', async ({ page, stocka }) => {
    const year = await stocka.range();
    const { x, y } = await stocka.pointOnChart(0.5, 0.7);
    await swipe(touch, [[x, y]], [[x, y - 200]]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    // The chart neither moved nor thinks that someone is pointing at it.
    await expect(stocka.value('Date')).toHaveCount(0);
    expect(await stocka.range()).toEqual(year);
  });

  test('a tap reads the value under the finger', async ({ page, stocka }) => {
    const { x, y } = await stocka.pointOnChart(0.5);
    await page.touchscreen.tap(x, y);
    await expect(stocka.value('Date')).toHaveText(/\w{3} \d+, 2026/);
  });
});
