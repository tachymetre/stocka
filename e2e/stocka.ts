import { test as base, expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { ChartResponse, Overview, Quote } from '../shared/api';
import { createBars, decodeBars, encodeBars } from '../shared/bars';

export { expect };

declare global {
  interface Window {
    /** Only there after `setClock`. */
    skip(milliseconds: number): void;
  }
}

interface Trade {
  readonly price: number;
  readonly session: Quote['session'] | undefined;
  /** How many there have been. They are a quarter of a minute apart. */
  readonly count: number;
}

/** Half an hour before the closing bell in New York, on the day that the simulated prices are from. */
export const TRADING = new Date('2026-12-23T20:30:00Z');

/** The page as the people who use it know it. */
export class Stocka {
  readonly page: Page;
  readonly field: Locator;
  /** The search box that adds stocks to the chart. */
  readonly compare: Locator;
  readonly suggestions: Locator;
  readonly heading: Locator;
  readonly price: Locator;
  readonly chart: Locator;
  readonly strip: Locator;
  readonly history: Locator;
  /** The button that puts a stock on the watchlist, and the lines of that list. */
  readonly watch: Locator;
  readonly watched: Locator;
  /** The button that shows that prices follow the market. */
  readonly live: Locator;
  readonly #trades = new Map<string, Trade>();

  constructor(page: Page) {
    this.page = page;
    this.field = page.getByRole('combobox', { name: 'Ticker symbol or company name' });
    this.compare = page.getByRole('combobox', { name: 'Compare with' });
    this.suggestions = page.getByRole('listbox', { name: 'Matching symbols' }).getByRole('option');
    this.heading = page.getByRole('heading', { level: 1 });
    this.price = page.getByTestId('price');
    this.chart = page.getByRole('slider', { name: /^Price chart of / });
    this.strip = page.locator('.chart-strip');
    this.history = page.getByRole('region', { name: 'Price history' });
    this.watch = page.getByRole('button', { name: 'Watch', exact: true });
    this.watched = page.getByRole('list', { name: 'Watchlist' }).getByRole('listitem');
    this.live = page.getByRole('button', { name: 'Live', exact: true });
  }

  /** Opens a page and waits until the application has taken over. */
  async open(path = '/'): Promise<void> {
    await this.page.goto(path);
    await this.page.waitForFunction(() => performance.getEntriesByName('interactive').length > 0);
  }

  /** Keeps answers from the server back until the returned function is called. */
  async hold(url: string): Promise<() => void> {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    await this.page.route(url, async (route) => {
      await released;
      // The page that asked may be gone by now.
      await route.continue().catch(() => {});
    });
    return release;
  }

  /** Gives a stock other closing prices, one for each day until December 23. */
  async rewriteHistory(symbol: string, closes: readonly number[]): Promise<void> {
    const bars = createBars(closes.length);
    closes.forEach((close, i) => {
      bars.time[i] = Date.UTC(2026, 11, 24 - closes.length + i) / 1000;
      bars.open[i] = bars.high[i] = bars.low[i] = bars.close[i] = close;
    });
    await this.page.route(`**/api/chart/${symbol}?*`, async (route) => {
      const response = await route.fetch();
      const { quote } = (await response.json()) as ChartResponse;
      await route.fulfill({ response, json: { quote, bars: encodeBars(bars, 86_400, 1e6) } });
    });
  }

  /**
   * Lets the page live at another time. Pauses of a second and more only end when `skip` says so,
   * and everything else goes on as usual. Playwright has a clock, too, but that also stops what the
   * page measures its speed with.
   */
  async setClock(time: Date): Promise<void> {
    await this.page.addInitScript((start) => {
      const { setTimeout, clearTimeout, Date: RealDate } = window;
      const offset = start - RealDate.now();
      let skipped = 0;
      const now = () => RealDate.now() + offset + skipped;
      window.Date = class extends RealDate {
        constructor(...args: [number]) {
          super(...(args.length > 0 ? args : ([now()] as [number])));
        }
        static override now = now;
      } as DateConstructor;

      const pauses = new Map<number, { readonly end: number; readonly callback: () => void }>();
      let lastId = 1e9;
      window.setTimeout = ((callback: () => void, delay = 0) => {
        if (delay < 1_000) return setTimeout(callback, delay);
        pauses.set(++lastId, { end: now() + delay, callback });
        return lastId;
      }) as typeof window.setTimeout;
      window.clearTimeout = (id) => void (pauses.delete(id as number) || clearTimeout(id));
      window.skip = (milliseconds) => {
        const target = now() + milliseconds;
        for (;;) {
          const due = [...pauses].filter(([, { end }]) => end <= target);
          const [next] = due.sort(([, a], [, b]) => a.end - b.end);
          if (!next) break;
          const [id, { end, callback }] = next;
          pauses.delete(id);
          skipped += Math.max(0, end - now());
          callback();
        }
        skipped += Math.max(0, target - now());
      };
    }, time.getTime());
  }

  /** Lets some time go by, with everything that happens in the meantime. */
  async skip(seconds: number): Promise<void> {
    await this.page.evaluate((milliseconds) => window.skip(milliseconds), seconds * 1_000);
  }

  /** From now on, these are the latest prices, and maybe the trading hours of another day. */
  async trade(prices: Readonly<Record<string, number>>, hours?: [string, string]): Promise<void> {
    const isFirst = this.#trades.size === 0;
    const [start, end] = (hours ?? []).map((time) => Date.parse(time) / 1000);
    for (const [symbol, price] of Object.entries(prices)) {
      const before = this.#trades.get(symbol);
      const session = hours ? { start, end } : before?.session;
      this.#trades.set(symbol, { price, session, count: (before?.count ?? 0) + 1 });
    }
    if (!isFirst) return;
    await this.page.route('**/api/chart/**', async (route) => {
      // Without it, the server would only say that nothing has changed.
      const headers = { ...route.request().headers(), 'if-none-match': '' };
      const response = await route.fetch({ headers });
      const answer = (await response.json()) as ChartResponse;
      const trade = this.#trades.get(answer.quote.symbol);
      if (!trade) return route.fulfill({ response });
      const quote = {
        ...answer.quote,
        price: trade.price,
        time: answer.quote.time + trade.count * 15,
        session: trade.session ?? answer.quote.session,
      };
      const bars = decodeBars(answer.bars);
      const last = bars.close.length - 1;
      bars.close[last] = trade.price;
      bars.high[last] = Math.max(bars.high[last], trade.price);
      bars.low[last] = Math.min(bars.low[last], trade.price);
      const { step, scale } = answer.bars;
      return route.fulfill({
        json: { ...answer, quote, bars: encodeBars(bars, step, scale) },
        headers: { ...response.headers(), etag: `"${quote.symbol} ${trade.count}"` },
      });
    });
    await this.page.route('**/api/overview?*', async (route) => {
      const response = await route.fetch();
      const lines = (await response.text()).trim().split('\n').map((line) => {
        const overview = JSON.parse(line) as Overview;
        const { price, session } = this.#trades.get(overview.symbol) ?? overview;
        const news = { price, session: session ?? overview.session };
        return `${JSON.stringify({ ...overview, ...news })}\n`;
      });
      await route.fulfill({ response, body: lines.join('') });
    });
  }

  async lookUp(text: string): Promise<void> {
    await this.field.fill(text);
    await this.field.press('Enter');
  }

  async compareWith(text: string): Promise<void> {
    await this.compare.fill(text);
    await this.compare.press('Enter');
  }

  /** Turns on indicators in their menu, or all of them, and closes it again. */
  async showIndicators(...names: string[]): Promise<void> {
    await this.button('Indicators').click();
    const boxes = this.page.getByRole('group', { name: 'Indicators' }).getByRole('checkbox');
    for (const box of names.length > 0 ? names.map((name) => this.page.getByLabel(name)) : await boxes.all()) {
      await box.check();
    }
    await this.page.keyboard.press('Escape');
    await expect(boxes.first()).toBeHidden();
  }

  /** Waits for a stock and for everything that belongs to it. */
  async expectQuote(name: string, price: string): Promise<void> {
    await expect(this.heading).toHaveText(name);
    await expect(this.price).toHaveText(price);
    await expect(this.page.locator('app-quote-page')).toHaveAttribute('aria-busy', 'false');
    expect(await this.isDrawn()).toBe(true);
  }

  /** The line of a stock on the watchlist. */
  line(symbol: string): Locator {
    return this.watched.filter({ has: this.page.getByText(symbol, { exact: true }) });
  }

  /** What someone finds who has changed the list during an earlier visit. */
  async saveWatchlist(...symbols: string[]): Promise<void> {
    const saved = JSON.stringify(symbols.map((symbol) => ({ symbol, name: `${symbol} Inc.` })));
    await this.page.addInitScript((saved) => {
      const isFirstVisit = localStorage.getItem('stocka-watchlist') === null;
      if (isFirstVisit) localStorage.setItem('stocka-watchlist', saved);
    }, saved);
  }

  /** One of the values above the chart, or one of the key figures. */
  value(label: string): Locator {
    return this.page
      .locator('dl > div')
      .filter({ has: this.page.getByText(label, { exact: true }) })
      .locator('dd')
      .first();
  }

  button(name: string): Locator {
    return this.page.getByRole('button', { name, exact: true });
  }

  /** Whether the chart has a line or candles on it, and is not just empty. */
  async isDrawn(area = this.chart): Promise<boolean> {
    const colors = await area.locator('canvas').first().evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
      copy.drawImage(canvas, 0, 0);
      const { data } = copy.getImageData(0, 0, canvas.width, Math.round(canvas.height * 0.7));
      return new Set(new Uint32Array(data.buffer)).size;
    });
    return colors > 5;
  }

  /** Whether a pixel of the chart has exactly this color, given as `#rrggbb`. */
  async hasColor(color: string): Promise<boolean> {
    return this.chart.locator('canvas').first().evaluate((element, wanted) => {
      const canvas = element as HTMLCanvasElement;
      const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
      copy.drawImage(canvas, 0, 0);
      const { data } = copy.getImageData(0, 0, canvas.width, canvas.height);
      const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(wanted.slice(at, at + 2), 16));
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === red && data[i + 1] === green && data[i + 2] === blue) return true;
      }
      return false;
    }, color);
  }

  /**
   * Where the marks of dividends and splits are on the page, from left to right. In the row between
   * the prices and the volume, they are everything that is not background. Their colours do not
   * matter, because some machines smooth the edges of letters with all colours of the rainbow.
   */
  async marks(): Promise<{ x: number; y: number }[]> {
    const box = (await this.chart.boundingBox())!;
    const marks = await this.chart.locator('canvas').first().evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const ratio = canvas.width / canvas.clientWidth;
      // The dates have 26 pixels, and the volume has 17% of what is above them.
      const bottom = canvas.clientHeight - 26;
      const middle = bottom - Math.round(bottom * 0.17) - 12;
      const [width, height] = [canvas.width - Math.round(70 * ratio), Math.round(18 * ratio)];
      const row = new OffscreenCanvas(width, height).getContext('2d')!;
      row.drawImage(canvas, 0, Math.round(-(middle - 9) * ratio));
      const { data } = row.getImageData(0, 0, width, height);
      const isBackground = (i: number) =>
        [0xff, 0xe7].some((shade) => [0, 1, 2].every((k) => Math.abs(data[i + k] - shade) < 3));

      const found: { left: number; right: number }[] = [];
      for (let x = 0; x < width; x++) {
        let isEmpty = true;
        for (let y = 0; y < height; y++) isEmpty &&= isBackground(4 * (y * width + x));
        if (isEmpty) continue;
        const last = found[found.length - 1];
        // There can be a little room between a letter and the circle around it.
        if (last && x - last.right <= 3 * ratio) last.right = x;
        else found.push({ left: x, right: x });
      }
      return found.map(({ left, right }) => ({ x: (left + right + 1) / 2 / ratio, y: middle }));
    });
    return marks.map(({ x, y }) => ({ x: box.x + x, y: box.y + y }));
  }

  /**
   * How far below the top of the chart a line is, in pixels. The places are fractions of the width.
   */
  async lineAt(color: string, ...places: number[]): Promise<number[]> {
    return this.chart.locator('canvas').first().evaluate((element, [wanted, places]) => {
      const canvas = element as HTMLCanvasElement;
      const surface = new OffscreenCanvas(canvas.width, canvas.height);
      const copy = surface.getContext('2d', { willReadFrequently: true })!;
      copy.drawImage(canvas, 0, 0);
      const rgb = [1, 3, 5].map((at) => Number.parseInt(wanted.slice(at, at + 2), 16));
      return places.map((place) => {
        const { data } = copy.getImageData(Math.round(canvas.width * place), 0, 1, canvas.height);
        // A thin line has soft edges, so this looks for the pixel that is closest to its colour.
        const distance = (y: number) => rgb.reduce((sum, value, i) => sum + Math.abs(data[4 * y + i] - value), 0);
        const rows = Array.from({ length: canvas.height }, (_, y) => y);
        return rows.reduce((best, y) => (distance(y) < distance(best) ? y : best), 0);
      });
    }, [color, places] as const);
  }

  /** Changes whenever the picture does. */
  async fingerprint(): Promise<string> {
    return this.chart.locator('canvas').first().evaluate(async (element) => {
      const image = (element as HTMLCanvasElement).toDataURL();
      const hash = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(image));
      return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    });
  }

  /**
   * Counts how many pixels of the chart look different after something has happened. Leaves out what
   * nobody can see, because browsers do not always round in the same way.
   */
  async visibleChanges(action: () => Promise<unknown>): Promise<number> {
    const canvas = this.chart.locator('canvas').first();
    const read = (element: Element) => {
      const { width, height } = element as HTMLCanvasElement;
      const copy = new OffscreenCanvas(width, height).getContext('2d')!;
      copy.drawImage(element as HTMLCanvasElement, 0, 0);
      return copy.getImageData(0, 0, width, height).data;
    };
    const before = await canvas.evaluateHandle(read);
    await action();
    const after = await canvas.evaluateHandle(read);
    return this.page.evaluate(
      ([before, after]) => {
        let count = 0;
        for (let i = 0; i < before.length; i += 4) {
          const isSame = [0, 1, 2].every((k) => Math.abs(before[i + k] - after[i + k]) < 8);
          if (!isSame) count++;
        }
        return before.length === after.length ? count : Infinity;
      },
      [before, after] as const,
    );
  }

  /** Dates of the first and last visible bar. */
  async range(): Promise<{ from: Date; to: Date; days: number }> {
    const [from, to] = (await this.value('Range').innerText()).split(' – ').map((text) => new Date(text));
    return { from, to, days: Math.round((to.getTime() - from.getTime()) / 86_400_000) };
  }

  /** A point on the chart, as fractions of its size. */
  async pointOnChart(x: number, y = 0.4): Promise<{ x: number; y: number }> {
    const box = (await this.chart.boundingBox())!;
    return { x: box.x + box.width * x, y: box.y + box.height * y };
  }
}

export const test = base.extend<{ stocka: Stocka; problems: string[] }>({
  stocka: async ({ page }, use) => {
    await use(new Stocka(page));
    // An answer that is still being rewritten does not matter any more.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  },

  /** Every test fails when something throws or breaks the security policy, even if the page looks fine. */
  problems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      context.on('weberror', (error) => problems.push(error.error().stack ?? String(error.error())));
      context.on('console', (message) => {
        const text = message.text();
        // Chromium reports every answer with an error status. Those are part of the bad flows.
        const isExpected = text.startsWith('Failed to load resource');
        if (['error', 'warning'].includes(message.type()) && !isExpected) problems.push(text);
      });
      await use(problems);
      expect(problems, 'errors and warnings in the console').toEqual([]);
    },
    { auto: true },
  ],
});
