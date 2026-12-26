import type { Page } from '@playwright/test';
import { TRADING, expect, test } from './stocka';

// The limits are about three times what a laptop needs. They are not records to
// break, but alarms for the day someone makes this slow.

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

/** Durations of all lookups so far, from the key press until the chart was on its canvas. */
function lookupTimes(page: Page): Promise<number[]> {
  return page.evaluate(() => performance.getEntriesByName('lookup').map(({ duration }) => duration));
}

/** The sum of everything that has moved without anybody's doing, as browsers calculate it. */
function layoutShifts(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        new PerformanceObserver((list) => {
          const shifts = list.getEntries() as (PerformanceEntry & { readonly value: number })[];
          resolve(shifts.reduce((sum, { value }) => sum + value, 0));
        }).observe({ type: 'layout-shift', buffered: true });
        // Without any shift there is no callback at all.
        setTimeout(() => resolve(0), 200);
      }),
  );
}

/** Waits until everything that has changed so far is on the screen. */
function nextPaint(page: Page): Promise<void> {
  return page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

test('the start page is two requests, and one for its prices, in less than 73 kB', async ({ page, stocka }) => {
  await stocka.open();
  await page.waitForLoadState('networkidle');
  const files = await page.evaluate(() =>
    (performance.getEntries() as PerformanceResourceTiming[])
      .filter(({ entryType }) => entryType === 'navigation' || entryType === 'resource')
      .map(({ name, transferSize }) => ({ name: new URL(name).pathname, transferSize })),
  );
  const names = files.map(({ name }) => name.replace(/-\w+\.js$/, '.js'));
  expect(names.sort()).toEqual(['/', '/api/overview', '/main.js']);
  expect(files.reduce((sum, { transferSize }) => sum + transferSize, 0)).toBeLessThan(73_000);
});

test('prices are on their way before the application has loaded', async ({ page, stocka }) => {
  const release = await stocka.hold('**/main-*.js');
  // Every state of the quote, to see whether there was an empty one in between.
  await page.addInitScript(() => {
    const states: (string | null)[] = [];
    Object.assign(window, { states });
    new MutationObserver(() => {
      const state = document.querySelector('app-quote-page')?.getAttribute('aria-busy');
      if (state && state !== states.at(-1)) states.push(state);
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy'] });
  });
  await page.goto('/?symbol=AAPL', { waitUntil: 'commit' });
  // If the application had to ask for them, this would wait forever.
  await page.waitForFunction(() => (window as { earlyChart?: { arrived?: unknown } }).earlyChart?.arrived);
  let requests = 0;
  page.on('request', (request) => (requests += Number(request.url().endsWith('/api/chart/AAPL?range=1y'))));
  release();
  await stocka.expectQuote('Apple Inc.', '273.55');
  expect(requests, 'requests for the same prices again').toBe(0);
  const states = await page.evaluate(() => (window as unknown as { states: string[] }).states);
  expect(states, 'the first picture has the prices').toEqual(['false']);
});

for (const [name, ...watched] of [['the examples'], ['somebody’s own list', 'BRK-B', 'AAPL']]) {
  test(`the prices of ${name} are on their way before the application has loaded`, async ({ page, stocka }) => {
    if (watched.length > 0) await stocka.saveWatchlist(...watched);
    const release = await stocka.hold('**/main-*.js');
    let requests = 0;
    page.on('request', (request) => (requests += Number(request.url().includes('/api/overview'))));
    const answer = page.waitForResponse('**/api/overview?*');
    await page.goto('/', { waitUntil: 'commit' });
    // If the application had to ask for them, this would wait forever.
    await answer;
    release();
    await expect(stocka.line('AAPL').locator('.price')).toHaveText(/273\.55/);
    await page.waitForLoadState('networkidle');
    expect(requests, 'requests for the same list').toBe(1);
  });
}

for (const [name, path, ...watched] of [
  ['start page', '/'],
  ['own watchlist', '/', 'BRK-A', 'NOPE', 'AAPL'],
  ['linked stock', '/?symbol=AAPL'],
  ['linked time frame', '/?symbol=AAPL&range=5d'],
  ['linked comparison', '/?symbol=AAPL&compare=MSFT+GOOG+SPY'],
  ['unknown symbol', '/?symbol=ZZZZ'],
] as const) {
  for (const [width, height] of [[1280, 800], [768, 1024], [390, 844]] as const) {
    test(`nothing jumps while the page loads: ${name}, ${width} px`, async ({ page, stocka }) => {
      await page.setViewportSize({ width, height });
      if (watched.length > 0) await stocka.saveWatchlist(...watched);
      await stocka.open(path);
      await page.waitForLoadState('networkidle');
      expect(await layoutShifts(page)).toBe(0);
    });
  }
}

for (const [name, path, time] of [
  ['the examples', '/'],
  ['a stock with a long name', '/?symbol=MSFT'],
  ['four stocks', '/?symbol=MSFT&compare=AAPL+GOOG+SPY'],
  ['an unknown symbol', '/?symbol=ZZZZ'],
  ['a watchlist in an open market', '/', TRADING],
  ['a stock in an open market', '/?symbol=MSFT', TRADING],
] as const) {
  for (const [width, height] of [[1280, 800], [768, 1024], [390, 844]] as const) {
    test(`nothing jumps when slow answers arrive: ${name}, ${width} px`, async ({ page, stocka }) => {
      await page.setViewportSize({ width, height });
      if (time) await stocka.setClock(time);
      const release = await stocka.hold('**/api/**');
      await stocka.open(path);
      // Until now, the page had to do without any prices.
      await nextPaint(page);
      release();
      await page.waitForLoadState('networkidle');
      await nextPaint(page);
      if (time) await expect(stocka.live).toBeVisible();
      expect(await layoutShifts(page)).toBe(0);
    });
  }
}

test('a slow phone on a slow network sees the page within 800 ms', async ({ page, stocka }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  // Lighthouse's "slow 4G" with a processor four times slower than this one.
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  });
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await stocka.open();
  const paint = await page.evaluate(
    () =>
      new Promise<number>((resolve) =>
        new PerformanceObserver((list) => resolve(list.getEntries().at(-1)!.startTime)).observe({
          type: 'largest-contentful-paint',
          buffered: true,
        }),
      ),
  );
  expect(paint).toBeLessThan(800);
});

test('a lookup takes less than 150 ms, and less than 50 ms from memory', async ({ page, stocka }) => {
  await stocka.open();
  const stocks = [
    ['AAPL', 'Apple Inc.', '273.55'],
    ['MSFT', 'Microsoft Corporation', '486.21'],
    ['GOOG', 'Alphabet Inc.', '311.04'],
    ['SPY', 'SPDR S&P 500 ETF', '689.12'],
    ['BRK-B', 'Berkshire Hathaway Inc.', '502.30'],
  ] as const;
  for (let round = 0; round < 2; round++) {
    for (const stock of stocks) {
      await stocka.lookUp(stock[0]);
      await stocka.expectQuote(stock[1], stock[2]);
    }
  }
  const times = await lookupTimes(page);
  expect(times).toHaveLength(10);
  expect(median(times.slice(0, 5))).toBeLessThan(150);
  expect(median(times.slice(5))).toBeLessThan(50);
});

test('a stock from memory is in the chart with the next frame', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  for (const symbol of ['MSFT', 'GOOG', 'SPY']) {
    await stocka.compareWith(symbol);
    await expect(stocka.value(symbol)).toContainText('%');
  }
  await page.waitForLoadState('networkidle');
  const times: number[] = [];
  for (const symbol of ['MSFT', 'GOOG', 'SPY', 'MSFT', 'GOOG']) {
    await stocka.button(`Remove ${symbol}`).click();
    await expect(stocka.button(`Remove ${symbol}`)).toHaveCount(0);
    await stocka.compare.fill(symbol);
    times.push(
      await stocka.compare.evaluate(
        (field, symbol) =>
          new Promise<number>((resolve) => {
            const startedAt = performance.now();
            (field as HTMLInputElement).form!.requestSubmit();
            new MutationObserver(() => {
              const names = [...document.querySelectorAll('.chart-readout dt')].map((name) => name.textContent!.trim());
              if (names.includes(symbol)) resolve(performance.now() - startedAt);
            }).observe(document.querySelector('.chart-readout')!, { subtree: true, childList: true, characterData: true });
          }),
        symbol,
      ),
    );
  }
  expect(median(times)).toBeLessThan(50);
});

for (const [name, path] of [
  ['46 years', '/?symbol=AAPL&range=max'],
  ['the whole history of four stocks', '/?symbol=AAPL&compare=MSFT+SPY+GOOG&range=max'],
  ['four stocks on a log scale', '/?symbol=AAPL&compare=MSFT+SPY+GOOG&range=max'],
  ['46 years with all indicators', '/?symbol=AAPL&range=max'],
] as const) test(`zooming through ${name} never blocks the page`, async ({ page, stocka }) => {
  await stocka.open(path);
  await stocka.expectQuote('Apple Inc.', '273.55');
  if (name.includes('indicators')) await stocka.showIndicators();
  if (name.includes('log scale')) await stocka.button('Log scale').click();
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    const blocked: number[] = [];
    Object.assign(window, { blocked });
    new PerformanceObserver((list) => blocked.push(...list.getEntries().map(({ duration }) => duration))).observe({
      type: 'longtask',
    });
  });
  const { x, y } = await stocka.pointOnChart(0.6);
  await page.mouse.move(x, y);
  const drawing: number[] = [];
  for (let step = 0; step < 60; step++) {
    await page.mouse.wheel(0, step < 30 ? -120 : 120);
    if (step % 5 === 0) {
      const timing = await page.getByTestId('timing').innerText();
      drawing.push(Number(/drawn in ([\d.]+) ms/.exec(timing)![1]));
    }
  }
  expect(await page.evaluate(() => (window as unknown as { blocked: number[] }).blocked)).toEqual([]);
  // A screen that shows 60 pictures per second leaves 16.7 ms for each.
  expect(median(drawing)).toBeLessThan(8);
});

test('looking up stocks all day does not fill the memory', async ({ page, stocka }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const measure = async () => {
    await session.send('HeapProfiler.collectGarbage');
    const { metrics } = await session.send('Performance.getMetrics');
    const read = (name: string) => metrics.find((metric) => metric.name === name)!.value;
    return { nodes: read('Nodes'), listeners: read('JSEventListeners'), heap: read('JSHeapUsedSize') };
  };
  const visit = async (rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      for (const [symbol, name, price] of [
        ['MSFT', 'Microsoft Corporation', '486.21'],
        ['ZZZZ', '', ''],
        ['AAPL', 'Apple Inc.', '273.55'],
      ]) {
        await stocka.lookUp(symbol);
        if (name) await stocka.expectQuote(name, price);
        else await expect(page.getByRole('alert')).toBeVisible();
      }
    }
  };
  await stocka.open();
  await visit(3);
  const before = await measure();
  await visit(12);
  const after = await measure();
  expect(after.nodes - before.nodes).toBeLessThan(50);
  expect(after.listeners - before.listeners).toBeLessThan(10);
  expect(after.heap - before.heap).toBeLessThan(2_000_000);
});

test('new prices do not hold up the page', async ({ page, stocka }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const busy = async () => {
    const { metrics } = await session.send('Performance.getMetrics');
    const kinds = ['ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration'];
    return metrics.reduce((sum, { name, value }) => sum + (kinds.includes(name) ? value * 1000 : 0), 0);
  };
  await stocka.setClock(TRADING);
  await stocka.open('/?symbol=AAPL&compare=MSFT+GOOG+SPY&range=max');
  await stocka.expectQuote('Apple Inc.', '273.55');
  await page.waitForLoadState('networkidle');
  const times: number[] = [];
  for (let price = 280; price < 287; price++) {
    await stocka.trade({ AAPL: price, MSFT: price, GOOG: price, SPY: price });
    const before = await busy();
    await stocka.skip(15);
    await expect(stocka.price).toHaveText(`${price}.00`);
    await nextPaint(page);
    times.push((await busy()) - before);
  }
  // About 7 ms on a computer of today, and never more than two frames.
  expect(median(times)).toBeLessThan(33);
});

test('following the market all day does not fill the memory', async ({ page, stocka }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const megabytes = async () => {
    await session.send('HeapProfiler.collectGarbage');
    const { metrics } = await session.send('Performance.getMetrics');
    return metrics.find(({ name }) => name === 'JSHeapUsedSize')!.value / 1e6;
  };
  await stocka.setClock(TRADING);
  await stocka.open('/?symbol=AAPL&range=max');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const follow = async (from: number, to: number) => {
    for (let price = from; price < to; price++) {
      await stocka.trade({ AAPL: price });
      // The market closes in half an hour, but its last prices take another one.
      await stocka.skip(15);
      await expect(stocka.price).toHaveText(`${price}.00`);
    }
  };
  await follow(200, 220);
  const before = await megabytes();
  await follow(220, 300);
  expect((await megabytes()) - before).toBeLessThan(1);
});

test('a page that nobody touches does nothing', async ({ page, stocka }) => {
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const busy = async () => {
    const { metrics } = await session.send('Performance.getMetrics');
    return metrics.find(({ name }) => name === 'ScriptDuration')!.value * 1000;
  };
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  // As soon as everything has arrived, there is a whole second without any script.
  await expect
    .poll(async () => {
      const before = await busy();
      await page.waitForTimeout(1_000);
      return (await busy()) - before;
    })
    .toBe(0);
});
