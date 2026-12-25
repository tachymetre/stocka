import type { Page } from '@playwright/test';
import { TRADING, expect, test } from './stocka';

/**
 * In this browser, someone has set the font size to 32 pixels, twice the usual size. That is not
 * the same as zooming: only what asks for the size of the text gets larger, and nothing else.
 */
const SCALE = 2;
/** Nothing on the page is smaller than this with the usual size. */
const SMALLEST = 12;

/** Looks at every single text in a part of the page, and returns what is wrong with it. */
function problemsOf(page: Page, part = 'body'): Promise<string[]> {
  return page.evaluate(
    ([part, smallest]) => {
      const problems = new Set<string>();
      const pieces: {
        node: Node;
        text: string;
        left: number;
        top: number;
        right: number;
        bottom: number;
      }[] = [];
      const texts = document.createTreeWalker(document.querySelector(part)!, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const node = texts.currentNode;
        const element = node.parentElement!;
        const text = node.textContent!.trim();
        const isShown = element.checkVisibility({ visibilityProperty: true });
        if (!text || !isShown || element.closest('.sr-only')) continue;
        if (Number.parseFloat(getComputedStyle(element).fontSize) < smallest)
          problems.add(`“${text}” is too small`);

        const button = element.closest('button')?.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const { left, top, right, bottom } of range.getClientRects()) {
          const piece = { node, text, left, top, right, bottom };
          for (let parent: Element | null = element; parent; parent = parent.parentElement) {
            const { overflowX, textOverflow } = getComputedStyle(parent);
            if (overflowX === 'visible') continue;
            const box = parent.getBoundingClientRect();
            // Long names may end with three dots, and tables may scroll, but nothing else is cut.
            const isFine =
              overflowX === 'auto' || (textOverflow === 'ellipsis' && parent.tagName !== 'STRONG');
            const isCut = piece.right > box.right + 1 || piece.bottom > box.bottom + 1;
            if (isCut && !isFine) problems.add(`“${text}” is cut off`);
            piece.left = Math.max(piece.left, box.left);
            piece.top = Math.max(piece.top, box.top);
            piece.right = Math.min(piece.right, box.right);
            piece.bottom = Math.min(piece.bottom, box.bottom);
          }
          if (piece.left < piece.right && piece.top < piece.bottom) pieces.push(piece);
          if (
            button &&
            (left < button.left ||
              right > button.right ||
              top < button.top ||
              bottom > button.bottom)
          ) {
            problems.add(`“${text}” sticks out of its button`);
          }
        }
      }
      pieces.forEach((a, i) => {
        for (const b of pieces.slice(i + 1)) {
          const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (a.node !== b.node && width > 1 && height > 4)
            problems.add(`“${a.text}” and “${b.text}” overlap`);
        }
      });
      if (document.documentElement.scrollWidth > innerWidth)
        problems.add('the page scrolls sideways');
      return [...problems];
    },
    [part, SMALLEST * SCALE] as const,
  );
}

for (const [name, path, last, time] of [
  ['the start page', '/', '88,012.40'],
  ['the start page in an open market', '/', '88,012.40', TRADING],
  ['the page of a stock', '/?symbol=AAPL', '4.012T'],
  ['the page of a stock in an open market', '/?symbol=AAPL', '4.012T', TRADING],
  ['a comparison', '/?symbol=AAPL&compare=MSFT+GOOG+SPY', '4.012T'],
  ['an unknown symbol', '/?symbol=ZZZZ', 'Nothing found for ZZZZ'],
] as const) {
  for (const width of [1280, 768, 390]) {
    test(`${name} has room for large text on ${width} pixels`, async ({ page, stocka }) => {
      await page.setViewportSize({ width, height: 900 });
      if (time) await stocka.setClock(time);
      await stocka.open(path);
      await expect(page.getByText(last)).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expect(stocka.live).toHaveCount(time ? 1 : 0);
      expect(await problemsOf(page)).toEqual([]);
    });
  }
}

test('the watchlist does not grow when its prices arrive', async ({ page, stocka }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const release = await stocka.hold('**/api/overview?*');
  await stocka.open();
  const before = await stocka.watched.last().boundingBox();
  release();
  await expect(stocka.line('BTC-USD').locator('.change')).toHaveText(/%/);
  expect(await stocka.watched.last().boundingBox()).toEqual(before);
});

for (const width of [1280, 390]) {
  test(`menus have room for large text on ${width} pixels`, async ({ page, stocka }) => {
    await page.setViewportSize({ width, height: 900 });
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    await stocka.button('Indicators').click();
    expect(await problemsOf(page, '#indicators')).toEqual([]);
    await page.keyboard.press('Escape');
    await stocka.field.fill('micro');
    await expect(page.getByRole('option').first()).toBeVisible();
    expect(await problemsOf(page, '[role=listbox]')).toEqual([]);
  });

  test(`the crosshair does not move the chart on ${width} pixels`, async ({ page, stocka }) => {
    await page.setViewportSize({ width, height: 900 });
    await stocka.open('/?symbol=AAPL');
    await stocka.expectQuote('Apple Inc.', '273.55');
    const before = await stocka.chart.boundingBox();
    const { x, y } = await stocka.pointOnChart(0.5);
    await page.mouse.move(x, y);
    await expect(stocka.value('Volume')).toBeVisible();
    expect(await stocka.chart.boundingBox()).toEqual(before);
    expect(await problemsOf(page, '.chart-readout')).toEqual([]);
  });
}

test('the table is still in step with its scroll bar', async ({ page, stocka }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await stocka.open('/?symbol=AAPL&range=max');
  await stocka.expectQuote('Apple Inc.', '273.55');
  const row = (number: number) => stocka.history.locator(`tr[aria-rowindex="${number + 1}"]`);
  const { height } = (await row(1).boundingBox())!;
  expect(height).toBe(32 * SCALE);
  await stocka.history.scrollIntoViewIfNeeded();

  const scrollTo = (top: number) =>
    stocka.history.evaluate((element, top) => element.scrollTo(0, top), top);
  await scrollTo(5_000 * height);
  await expect(row(5_001).getByRole('rowheader')).toBeInViewport({ ratio: 1 });
  const header = (await stocka.history.getByRole('columnheader').first().boundingBox())!;
  expect((await row(5_001).boundingBox())!.y).toBeCloseTo(header.y + header.height, 0);
  await scrollTo(Number.MAX_SAFE_INTEGER);
  await expect(stocka.history.getByRole('rowheader', { name: 'Dec 12, 1980' })).toBeInViewport({
    ratio: 1,
  });
});

test('the chart has larger labels, and leaves them more room', async ({ page, stocka }) => {
  await stocka.open('/?symbol=AAPL');
  await stocka.expectQuote('Apple Inc.', '273.55');
  // The latest price has a background in the colour of the line, right at the edge.
  const height = await stocka.chart
    .locator('canvas')
    .first()
    .evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
      copy.drawImage(canvas, 0, 0);
      const { data } = copy.getImageData(canvas.width - 4, 0, 1, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] === 0x23 && data[i + 1] === 0x70 && data[i + 2] === 0xcd) count++;
      return count;
    });
  // Its edges can be between two pixels.
  expect(Math.abs(height - 18 * SCALE)).toBeLessThanOrEqual(1);
  const [button, chart] = await Promise.all([
    stocka.button('Log scale').boundingBox(),
    stocka.chart.boundingBox(),
  ]);
  // The dates are below the prices, and the button is next to them.
  expect(button!.height).toBeLessThanOrEqual(26 * SCALE);
  expect(button!.y + button!.height).toBeLessThanOrEqual(chart!.y + chart!.height);
  await expect(page.getByText('Scroll or pinch to zoom')).toBeVisible();
});
