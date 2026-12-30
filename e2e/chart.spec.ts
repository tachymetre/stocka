import type { ChartResponse } from '../shared/api';
import { decodeBars } from '../shared/bars';
import { expect, test } from './stocka';

test.beforeEach(async ({ page, stocka }) => {
  const history = page.waitForResponse('**/api/chart/AAPL?range=max');
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await history;
});

test.describe('time frames', () => {
  const FRAMES = [
    ['1D', '1d', 'Dec 23, 2026, 9:30 AM – 4:00 PM'],
    ['5D', '5d', 'Dec 17, 2026 – Dec 23, 2026'],
    ['1M', '1m', 'Nov 24, 2026 – Dec 23, 2026'],
    ['6M', '6m', 'Jun 23, 2026 – Dec 23, 2026'],
    ['YTD', 'ytd', 'Jan 1, 2026 – Dec 23, 2026'],
    ['5Y', '5y', 'Dec 23, 2021 – Dec 23, 2026'],
    ['Max', 'max', 'Dec 12, 1980 – Dec 23, 2026'],
  ] as const;

  for (const [name, id, range] of FRAMES) {
    test(`${name}`, async ({ page, stocka }) => {
      const before = await stocka.fingerprint();
      await stocka.button(name).click();
      await expect(stocka.value('Range')).toHaveText(range);
      await expect(stocka.button(name)).toHaveAttribute('aria-pressed', 'true');
      await expect(stocka.button('1Y')).toHaveAttribute('aria-pressed', 'false');
      await expect(page).toHaveURL(`/?symbol=AAPL&range=${id}`);
      expect(await stocka.fingerprint()).not.toBe(before);
      expect(await stocka.isDrawn()).toBe(true);

      await stocka.button('1Y').click();
      await expect(page).toHaveURL('/?symbol=AAPL');
      await expect.poll(() => stocka.fingerprint()).toBe(before);
    });
  }

  test('a year is the same year before and after the full history is there', async ({ page, stocka }) => {
    const release = await stocka.hold('**/api/chart/AAPL?range=max');
    await page.reload();
    await stocka.expectQuote('Apple Inc.', '273.55');
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
    const change = await stocka.value('Change').innerText();
    release();
    await page.waitForLoadState('networkidle');
    await stocka.button('6M').click();
    await expect(stocka.value('Change')).not.toHaveText(change);
    await stocka.button('1Y').click();
    await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
    await expect(stocka.value('Change')).toHaveText(change);
  });

  test('the year to date counts from the last close of the year before', async ({ page, stocka }) => {
    const answer = await page.request.get('/api/chart/AAPL?range=1y');
    const { bars } = (await answer.json()) as ChartResponse;
    const { time, close } = decodeBars(bars);
    const before = close[time.findLastIndex((day) => day < Date.UTC(2026, 0, 1) / 1000)];
    const change = Math.abs(close[close.length - 1] / before - 1) * 100;
    await stocka.button('YTD').click();
    await expect(stocka.value('Range')).toHaveText('Jan 1, 2026 – Dec 23, 2026');
    await expect(stocka.value('Change')).toContainText(`${change.toFixed(2)}%`);
  });

  test('from six months up they need no request, not even a connection', async ({ context, stocka }) => {
    await context.setOffline(true);
    for (const [name, , range] of FRAMES.slice(3)) {
      await stocka.button(name).click();
      await expect(stocka.value('Range')).toHaveText(range);
    }
  });
});

test.describe('zooming', () => {
  test('the wheel zooms in and out around the pointer', async ({ page, stocka }) => {
    const year = await stocka.range();
    const { x, y } = await stocka.pointOnChart(0.3);
    await page.mouse.move(x, y);
    const day = await stocka.value('Date').innerText();
    await page.mouse.wheel(0, -500);
    // The same day is still under the pointer.
    await page.mouse.move(x + 1, y);
    await page.mouse.move(x, y);
    await expect(stocka.value('Date')).toHaveText(day);
    await page.mouse.move(0, 0);
    const closer = await stocka.range();
    expect(closer.days / year.days).toBeCloseTo(Math.exp(-1), 1);
    expect(closer.from > year.from && closer.to < year.to).toBe(true);

    await page.mouse.move(x, y);
    await page.mouse.wheel(0, 500);
    await page.mouse.move(0, 0);
    await expect.poll(() => stocka.range()).toEqual(year);
  });

  test('zooming out goes on into the past, until there is nothing more', async ({ page, stocka }) => {
    const { x, y } = await stocka.pointOnChart(0.5);
    await page.mouse.move(x, y);
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, 600);
    // The page only scrolls once the chart cannot zoom out any further.
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await page.mouse.move(0, 0);
    await expect(stocka.value('Range')).toHaveText('Dec 12, 1980 – Dec 23, 2026');
  });

  test('the buttons keep the newest day in place', async ({ stocka }) => {
    const year = await stocka.range();
    await stocka.button('Zoom in').click();
    await stocka.button('Zoom in').click();
    await expect.poll(async () => (await stocka.range()).days).toBeLessThan(year.days / 2);
    expect((await stocka.range()).to).toEqual(year.to);

    await stocka.button('Zoom out').click();
    await stocka.button('Zoom out').click();
    await stocka.button('Zoom out').click();
    await expect.poll(async () => (await stocka.range()).days).toBeGreaterThan(year.days);
    expect((await stocka.range()).to).toEqual(year.to);

    await stocka.button('Reset').click();
    await expect.poll(() => stocka.range()).toEqual(year);
  });

  test('it stops at eight days', async ({ stocka }) => {
    for (let i = 0; i < 12; i++) await stocka.button('Zoom in').click();
    await expect(stocka.value('Range')).toHaveText('Dec 14, 2026 – Dec 23, 2026');
    await expect(stocka.page.getByText('8 days in the chart')).toBeVisible();
  });

  test('a double click goes back to where it started', async ({ page, stocka }) => {
    const before = await stocka.fingerprint();
    await stocka.button('Zoom in').click();
    await expect.poll(() => stocka.fingerprint()).not.toBe(before);
    const { x, y } = await stocka.pointOnChart(0.5);
    await page.mouse.dblclick(x, y);
    await page.mouse.move(0, 0);
    await expect.poll(() => stocka.fingerprint()).toBe(before);
  });

  test('highs and lows are those of the visible days', async ({ stocka }) => {
    await expect(stocka.value('High')).toHaveText('313.62');
    for (let i = 0; i < 12; i++) await stocka.button('Zoom in').click();
    await expect(stocka.page.getByText('8 days in the chart')).toBeVisible();
    // The table lists the same eight days: compare with those.
    const column = async (index: number) =>
      (await stocka.history.locator(`tbody tr:not(.spacer) td:nth-of-type(${index})`).allInnerTexts()).map(Number);
    const highest = Math.max(...(await column(2)));
    const lowest = Math.min(...(await column(3)));
    await expect(stocka.value('High')).toHaveText(highest.toFixed(2));
    await expect(stocka.value('Low')).toHaveText(lowest.toFixed(2));
  });
});

test.describe('moving through time', () => {
  test('the crosshair stays under the pointer when the chart moves sideways', async ({ page, stocka }) => {
    const { x, y } = await stocka.pointOnChart(0.4);
    await page.mouse.move(x, y);
    const before = await stocka.value('Date').innerText();
    await page.mouse.wheel(-400, 0);
    await expect(stocka.value('Date')).not.toHaveText(before);
    const day = await stocka.value('Date').innerText();
    // Pointing there again makes no difference.
    await page.mouse.move(x, y + 1);
    await expect(stocka.value('Date')).toHaveText(day);
  });

  test('dragging pulls older days into view', async ({ page, stocka }) => {
    const year = await stocka.range();
    const start = await stocka.pointOnChart(0.3);
    const end = await stocka.pointOnChart(0.7);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    const older = await stocka.range();
    expect(older.to < year.to && older.from < year.from).toBe(true);
    // Give or take a weekend.
    expect(Math.abs(older.days - year.days)).toBeLessThan(5);
  });

  test('the strip shows the whole history and moves the window', async ({ page, stocka }) => {
    const box = (await stocka.strip.boundingBox())!;
    const middle = box.y + box.height / 2;
    // A click centres the window there: half of 46 years is about 2003.
    await page.mouse.click(box.x + box.width / 2, middle);
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await stocka.range()).from.getFullYear()).toBeGreaterThan(2001);
    const there = await stocka.range();
    expect(there.to.getFullYear()).toBeLessThan(2006);
    expect(Math.abs(there.days - 365)).toBeLessThan(5);

    // Drawing a window selects exactly that.
    await page.mouse.move(box.x + box.width * 0.1, middle);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, middle, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await stocka.range()).days).toBeGreaterThan(8 * 365);
    const drawn = await stocka.range();
    expect(drawn.from.getFullYear()).toBe(1985);
    expect(drawn.to.getFullYear()).toBe(1994);

    // Its edge can be moved.
    await page.mouse.move(box.x + box.width * 0.3, middle);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width, middle, { steps: 5 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect.poll(async () => (await stocka.range()).to.getFullYear()).toBe(2026);
    expect((await stocka.range()).from.getFullYear()).toBe(1985);
  });
});

test.describe('reading values', () => {
  test('the pointer reads the day below it', async ({ page, stocka }) => {
    const { x, y } = await stocka.pointOnChart(0.5);
    await page.mouse.move(x, y);
    await expect(stocka.value('Date')).toHaveText(/\w{3} \d+, 2026/);
    const [open, high, low, close] = await Promise.all(
      ['Open', 'High', 'Low', 'Close'].map(async (label) =>
        Number(await stocka.page.locator('.chart-readout > div').filter({ hasText: label }).locator('dd').innerText()),
      ),
    );
    expect(high).toBeGreaterThanOrEqual(Math.max(open, close));
    expect(low).toBeLessThanOrEqual(Math.min(open, close));
    await expect(page.locator('.chart-readout')).toContainText(/Volume\s*[\d.]+M/);

    await page.mouse.move(0, 0);
    await expect(stocka.value('Range')).toBeVisible();
    await expect(stocka.value('Date')).toHaveCount(0);
  });

  test('the keyboard can do everything the mouse can', async ({ page, stocka }) => {
    const year = await stocka.range();
    await stocka.chart.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(stocka.value('Date')).toHaveText('Dec 23, 2026');
    await page.keyboard.press('ArrowLeft');
    await expect(stocka.value('Date')).toHaveText('Dec 22, 2026');
    await expect(stocka.chart).toHaveAttribute('aria-valuetext', /^Date Dec 22, 2026, Open [\d.]+, High/);
    await page.keyboard.press('Home');
    await expect(stocka.value('Date')).toHaveText('Dec 12, 1980');
    await page.keyboard.press('End');
    await expect(stocka.value('Date')).toHaveText('Dec 23, 2026');
    await page.keyboard.press('Escape');
    await expect.poll(() => stocka.range()).toEqual(year);

    await page.keyboard.press('+');
    await expect.poll(async () => (await stocka.range()).days).toBeLessThan(year.days);
    await page.keyboard.press('-');
    await page.keyboard.press('-');
    await expect.poll(async () => (await stocka.range()).days).toBeGreaterThan(year.days);
    await page.keyboard.press('0');
    await expect.poll(() => stocka.range()).toEqual(year);
  });

  test('candles instead of a line', async ({ stocka }) => {
    expect(await stocka.hasColor('#00a888')).toBe(false);
    await stocka.button('Candles').click();
    await expect(stocka.button('Candles')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => stocka.hasColor('#00a888')).toBe(true);
    expect(await stocka.hasColor('#d63031')).toBe(true);

    // The choice stays for the next stock.
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    expect(await stocka.hasColor('#00a888')).toBe(true);
  });

  test('rising candles are green, and falling ones are red', async ({ stocka }) => {
    // With so many days, each candle stands for some of them.
    const rising = Array.from({ length: 2_000 }, (_, i) => 100 + i);
    await stocka.rewriteHistory('MSFT', rising);
    await stocka.rewriteHistory('GOOG', rising.toReversed());
    await stocka.button('Candles').click();
    await stocka.button('Max').click();
    for (const [symbol, name, price, color, other] of [
      ['MSFT', 'Microsoft Corporation', '486.21', '#00a888', '#d63031'],
      ['GOOG', 'Alphabet Inc.', '311.04', '#d63031', '#00a888'],
    ]) {
      await stocka.lookUp(symbol);
      await stocka.expectQuote(name, price);
      await expect.poll(() => stocka.hasColor(color)).toBe(true);
      expect(await stocka.hasColor(other)).toBe(false);
    }
  });
});

test.describe('the logarithmic scale', () => {
  const BLUE = '#2370cd';
  const GREEN = '#00a888';

  test('turns steady growth into a straight line', async ({ stocka }) => {
    // Doubles every 100 days, ten times in a row.
    await stocka.rewriteHistory('AAPL', Array.from({ length: 1_000 }, (_, i) => 2 ** (i / 100)));
    await stocka.open('/?symbol=AAPL&range=max');
    await expect(stocka.value('High')).toHaveText('1,016.93');
    const bend = async () => {
      const [start, middle, end] = await stocka.lineAt(BLUE, 0.1, 0.45, 0.8);
      expect(start).toBeGreaterThan(end);
      return middle - (start + end) / 2;
    };
    expect(await bend()).toBeGreaterThan(20);
    await stocka.button('Log scale').click();
    await expect.poll(async () => Math.abs(await bend())).toBeLessThan(2);
  });

  test('no longer lets the biggest winner flatten the others', async ({ stocka }) => {
    await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG&range=max');
    await expect(stocka.value('GOOG')).toContainText('%');
    // From the time when Google went public until today.
    const rise = async () => {
      const [then, now] = await stocka.lineAt(GREEN, 0.5, 0.9);
      return then - now;
    };
    const change = await stocka.value('GOOG').innerText();
    expect(await rise()).toBeLessThan(15);
    await stocka.button('Log scale').click();
    await expect.poll(rise).toBeGreaterThan(80);
    // Only the picture is another one. The numbers stay.
    await expect(stocka.value('GOOG')).toHaveText(change);
  });

  test('stays until it is switched off, for candles, time frames and other stocks', async ({ page, stocka }) => {
    const linear = await stocka.fingerprint();
    const button = stocka.button('Log scale');
    await button.focus();
    await page.keyboard.press('Space');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await stocka.fingerprint()).not.toBe(linear);

    await stocka.button('Candles').click();
    await stocka.button('5Y').click();
    await stocka.lookUp('MSFT');
    await stocka.expectQuote('Microsoft Corporation', '486.21');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await stocka.lookUp('AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.button('1Y').click();
    await stocka.button('Line').click();
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await page.mouse.move(0, 0);
    await expect.poll(() => stocka.fingerprint()).toBe(linear);
  });
});

test.describe('the table below', () => {
  test('lists the days that the chart shows', async ({ page, stocka }) => {
    await expect(page.getByText('262 days in the chart')).toBeVisible();
    await stocka.button('Zoom in').click();
    await expect(page.getByText('164 days in the chart')).toBeVisible();
    await stocka.button('Max').click();
    await expect(page.getByText('12,009 days in the chart')).toBeVisible();
  });

  test('scrolls through 12,009 days with only a few rows', async ({ page, stocka }) => {
    await stocka.button('Max').click();
    await expect(page.getByText('12,009 days in the chart')).toBeVisible();
    await expect(stocka.history.getByRole('rowheader').first()).toHaveText('Dec 23, 2026');
    await stocka.history.scrollIntoViewIfNeeded();
    await stocka.history.evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect(stocka.history.getByRole('rowheader').last()).toHaveText('Dec 12, 1980');
    await expect(stocka.history.getByRole('rowheader').last()).toBeInViewport();
    expect(await stocka.history.locator('tr').count()).toBeLessThan(40);

    // Another time frame starts at the top again.
    await stocka.button('6M').click();
    await stocka.history.scrollIntoViewIfNeeded();
    await expect(stocka.history.getByRole('rowheader').first()).toHaveText('Dec 23, 2026');
    await expect(stocka.history.getByRole('rowheader').first()).toBeInViewport();
  });
});

test.describe('the picture', () => {
  for (const symbol of ['AAPL', 'MSFT', '7203.T', 'BRK-A', 'BTC-USD']) {
    test(`of a year stays the same when the rest of the history arrives: ${symbol}`, async ({
      page,
      stocka,
    }) => {
      const release = await stocka.hold('**/api/chart/*?range=max');
      await stocka.open(`/?symbol=${symbol}`);
      await expect(stocka.value('Range')).toHaveText('Dec 23, 2025 – Dec 23, 2026');
      await page.waitForLoadState('load');
      const strip = stocka.strip.locator('canvas').first();
      const drawStrip = () => strip.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      const before = await drawStrip();
      const changes = await stocka.visibleChanges(async () => {
        release();
        await expect.poll(drawStrip).not.toBe(before);
      });
      // Only the first two columns of pixels: the line at the left edge has a day to come from now.
      expect(changes).toBeLessThan(1_000);
    });
  }

  const size = (element: Element) => {
    const canvas = element as HTMLCanvasElement;
    return { drawn: canvas.width, needed: Math.round(canvas.clientWidth * devicePixelRatio) };
  };

  test('stays sharp when the window changes its size', async ({ page, stocka }) => {
    const canvas = stocka.chart.locator('canvas').first();
    const before = await canvas.evaluate(size);
    expect(before.drawn).toBe(before.needed);
    await page.setViewportSize({ width: 700, height: 800 });
    await expect.poll(async () => (await canvas.evaluate(size)).drawn).toBeLessThan(before.drawn);
    const after = await canvas.evaluate(size);
    expect(after.drawn).toBe(after.needed);
    expect(await stocka.isDrawn()).toBe(true);
  });

  test.describe('on two screens', () => {
    // A real window instead of a simulated one, because only that can be moved.
    // A plain `undefined` would mean the value of the project.
    test.use({ viewport: null, deviceScaleFactor: ({}, use) => use(undefined) });

    test('gets sharp as soon as the window is moved to the better one', async ({ page, stocka }) => {
      const browser = await page.context().newCDPSession(page);
      const { windowId } = await browser.send('Browser.getWindowForTarget');
      const moveTo = (left: number) =>
        // So large that the chart keeps its size, and nothing but the pixels changes.
        browser.send('Browser.setWindowBounds', { windowId, bounds: { left, top: 0, width: 2800, height: 2100 } });
      await moveTo(100);
      await expect.poll(() => stocka.chart.evaluate((element) => element.clientHeight)).toBe(460);

      for (const [left, ratio] of [[3100, 2], [100, 1]]) {
        await moveTo(left);
        await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(ratio);
        const width = 1088 * ratio;
        for (const area of [stocka.chart, stocka.strip]) {
          const canvas = area.locator('canvas').first();
          await expect.poll(() => canvas.evaluate(size)).toEqual({ drawn: width, needed: width });
          expect(await stocka.isDrawn(area)).toBe(true);
        }
      }
    });
  });

  test('follows the system into dark mode', async ({ page, stocka }) => {
    expect(await stocka.hasColor('#ffffff')).toBe(true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(() => stocka.hasColor('#191919')).toBe(true);
    expect(await stocka.hasColor('#ffffff')).toBe(false);
    expect(await stocka.hasColor('#5aa2f0')).toBe(true);
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(11, 11, 11)');
  });

  test.describe('on a high-resolution screen', () => {
    test.use({ deviceScaleFactor: 2 });

    test('uses every pixel', async ({ stocka }) => {
      const { drawn, needed } = await stocka.chart.locator('canvas').first().evaluate(size);
      expect(drawn).toBe(needed);
    });
  });
});
