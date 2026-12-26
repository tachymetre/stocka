import { contextOf, installFakeCanvas, resizeTo } from '../../testing/fake-canvas';
import { change, find, readList, render, textOf } from '../../testing/render';
import {
  barsAt,
  chartData,
  comparedLine,
  tradingMinutes,
  weekdays,
} from '../../testing/sample-bars';
import { MarketError } from '../data/market-api';
import type { ShownChart } from '../data/quote-store';
import type { ChartData } from './chart-data';
import { PriceChart } from './price-chart';
import type { Excerpt } from './price-chart';
import { viewportFor } from './time-frame';

const days = weekdays('2024-01-01', '2026-12-23');
const COUNT = days.length;
const daily = chartData(
  barsAt(days, (i) => ({ close: 100 + i, high: 102 + i, low: 97 + i, volume: 5_000 })),
);

function shown(data: ChartData = daily, symbol = 'AAPL'): ShownChart {
  return {
    lookup: { symbol, frame: '1y' },
    data,
    view: data.intraday ? { from: 0, to: data.time.length } : viewportFor('1y', data.time),
    sources: [],
  };
}

const inputs = { name: 'AAPL', chart: shown(), frame: '1y' };
type Page = ReturnType<typeof render<PriceChart>>;

beforeEach(() => {
  installFakeCanvas();
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] });
});

/** Draws the next frame. */
function frame(page: Page): void {
  vi.advanceTimersToNextFrame();
  page.detectChanges();
}

function show(overrides: Record<string, unknown> = {}) {
  const page = render(PriceChart, { ...inputs, ...overrides });
  resizeTo(800, 400);
  const settled: (Excerpt | null)[] = [];
  page.componentInstance.settled.subscribe((excerpt) => settled.push(excerpt));
  return { page, settled };
}

function press(page: Page, key: string, init: KeyboardEventInit = {}): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, ...init });
  find(page, '.chart-plot').dispatchEvent(event);
  frame(page);
}

function plotOf(page: Page) {
  return contextOf(find(page, '.chart-plot canvas'));
}

describe('PriceChart', () => {
  it('draws the chart and sums up what is visible', () => {
    const { page } = show();
    expect(plotOf(page).texts()).toContain('2026');
    expect(readList(page)).toEqual({
      Range: 'Dec 23, 2025 – Dec 23, 2026',
      High: (102 + COUNT - 1).toFixed(2),
      Low: (97 + COUNT - 262).toFixed(2),
      Change: expect.stringMatching(/^▲ \d+\.\d\d%$/),
    });
  });

  it('waits quietly for the first chart', () => {
    const { page } = show({ chart: null });
    expect(readList(page)).toEqual({ Range: '…' });
    expect(find(page, '.chart-strip-handle').hidden).toBe(true);
  });

  it('offers all time frames and marks the current one', () => {
    const { page } = show();
    const buttons = [...find(page, '[aria-label="Time frame"]').querySelectorAll('button')];
    expect(buttons.map(textOf)).toEqual(['1D', '5D', '1M', '6M', 'YTD', '1Y', '5Y', 'Max']);
    const pressed = buttons.filter((button) => button.getAttribute('aria-pressed') === 'true');
    expect(pressed.map(textOf)).toEqual(['1Y']);
  });

  it('announces a time frame before it asks for it', () => {
    const { page } = show();
    const events: string[] = [];
    page.componentInstance.frameLikely.subscribe((id) => events.push(`likely ${id}`));
    page.componentInstance.frame.subscribe((id) => events.push(`chosen ${id}`));
    const button = find(page, 'button', '5D');
    button.dispatchEvent(new PointerEvent('pointerenter'));
    button.click();
    expect(events).toEqual(['likely 5d', 'chosen 5d']);
  });

  it('switches between line and candles', () => {
    const { page } = show();
    const candles = find(page, 'button', 'Candles');
    expect(candles.getAttribute('aria-pressed')).toBe('false');
    candles.click();
    frame(page);
    expect(candles.getAttribute('aria-pressed')).toBe('true');
    expect(find(page, 'button', 'Line').getAttribute('aria-pressed')).toBe('false');
    // Every sample bar closes where it opened, and those count as rising.
    expect(plotOf(page).drawn.filter(({ steps }) => steps.length > 100)).not.toHaveLength(0);
  });

  it('switches to a logarithmic scale and back, whatever stock is shown', () => {
    const { page, settled } = show();
    const button = find(page, 'button', 'Log scale');
    const labels = () => plotOf(page).texts().join(' ');
    expect(textOf(button)).toBe('Log');
    expect(button.ariaPressed).toBe('false');
    const linear = labels();
    const before = settled.length;
    button.click();
    page.detectChanges();
    expect(button.ariaPressed).toBe('true');
    expect(labels()).not.toBe(linear);
    // The same days are on screen, so nothing else has to follow.
    expect(settled).toHaveLength(before);

    change(page, { chart: shown(daily, 'MSFT') });
    expect(button.ariaPressed).toBe('true');
    expect(labels()).not.toBe(linear);
    button.click();
    page.detectChanges();
    expect(button.ariaPressed).toBe('false');
    expect(labels()).toBe(linear);
  });

  it('zooms with the buttons', () => {
    const { page } = show();
    find(page, 'button', 'Zoom in').click();
    frame(page);
    // 262 days divided by 1.6 are 163.75, and the day that is cut off counts too.
    expect(readList(page)['Range']).toBe('May 8, 2026 – Dec 23, 2026');
    find(page, 'button', 'Zoom out').click();
    find(page, 'button', 'Zoom out').click();
    frame(page);
    expect(readList(page)['Range']).toMatch(/^May \d+, 2025 – Dec 23, 2026$/);
    find(page, 'button', 'Reset').click();
    frame(page);
    expect(readList(page)['Range']).toBe('Dec 23, 2025 – Dec 23, 2026');
  });

  it('reads out single bars with the keyboard', () => {
    const { page } = show();
    const plot = find(page, '.chart-plot');
    expect(plot.getAttribute('aria-label')).toBe('Price chart of AAPL');
    expect(plot.getAttribute('aria-valuemax')).toBe(String(COUNT));

    press(page, 'ArrowLeft');
    press(page, 'ArrowLeft');
    expect(readList(page)).toEqual({
      Date: 'Dec 22, 2026',
      Open: (98 + COUNT).toFixed(2),
      High: (100 + COUNT).toFixed(2),
      Low: (95 + COUNT).toFixed(2),
      Close: (98 + COUNT).toFixed(2),
      Change: expect.stringMatching(/^▲ /),
      Volume: '5K',
    });
    expect(plot.getAttribute('aria-valuenow')).toBe(String(COUNT - 1));
    expect(plot.getAttribute('aria-valuetext')).toMatch(/^Date Dec 22, 2026, Open /);

    press(page, 'Escape');
    expect(readList(page)).toHaveProperty('Range');
  });

  it('tells those who listen about dividends and splits, before all the prices', () => {
    const events = [
      { index: COUNT - 40, dividend: null, split: '4:1' },
      { index: COUNT - 3, dividend: 0.26, split: null },
    ];
    const paying = chartData(daily.bars, { events, canHaveEvents: true });
    const { page } = show({ chart: shown(paying) });
    const spoken = () => find(page, '[role=slider]').getAttribute('aria-valuetext');
    expect(textOf(find(page, '#chart-help'))).toContain('Shift with an arrow key');
    press(page, 'ArrowLeft', { shiftKey: true });
    expect(spoken()).toMatch(/^Date Dec 21, 2026, Dividend 0\.26 USD, Open /);
    press(page, 'ArrowLeft', { shiftKey: true });
    expect(spoken()).toMatch(/^Date Oct 29, 2026, Split 4:1, Open /);
    press(page, 'ArrowRight');
    expect(spoken()).toMatch(/^Date Oct 30, 2026, Open /);
    press(page, 'Escape');
    expect(spoken()).toMatch(/^Range /);
  });

  it('shows times instead of dates within a day', () => {
    const day = chartData(barsAt(tradingMinutes(['2026-12-23'], 5)), { intraday: true, reference: 99 });
    const { page } = show({ chart: shown(day) });
    expect(readList(page)['Range']).toBe('Dec 23, 2026, 9:30 AM – 3:55 PM');
    expect(plotOf(page).texts()).toContain('Previous close 99.00');
    press(page, 'Home');
    expect(readList(page)['Time']).toBe('Dec 23, 9:30 AM');
    // The first bar of the day has nothing to be compared with.
    expect(readList(page)['Change']).toBe('–');
  });

  it('says so when nothing was traded in the visible part', () => {
    const quiet = chartData(barsAt([]), { time: Float64Array.from(tradingMinutes(['2026-12-23'], 5)) });
    const { page } = show({ chart: shown(quiet) });
    expect(readList(page)).toEqual({ Range: 'No trades' });
  });

  describe('for those who follow it', () => {
    it('passes a new chart on at once', () => {
      const { page, settled } = show();
      const next = shown(daily, 'MSFT');
      change(page, { chart: next });
      expect(settled.at(-1)).toEqual({ chart: next, view: next.view });
    });

    it('passes zooming on only when it pauses', () => {
      const { page, settled } = show();
      vi.advanceTimersByTime(1_000);
      settled.length = 0;
      const plot = find(page, '.chart-plot');
      for (let i = 0; i < 20; i++) {
        plot.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, clientX: 300, cancelable: true }));
        frame(page);
      }
      expect(settled).toEqual([]);
      vi.advanceTimersByTime(200);
      expect(settled).toHaveLength(1);
      expect(settled[0]!.view.from).toBeGreaterThan(inputs.chart.view.from);
    });

    it('keeps the visible part when more history arrives', () => {
      const recent = chartData(barsAt(days.slice(-262), (i) => ({ close: i })));
      const { page, settled } = show({ chart: shown(recent) });
      const range = readList(page)['Range'];
      const { lookup, view } = page.componentInstance.chart()!;
      change(page, { chart: { lookup, view, data: daily, sources: [] } });
      expect(readList(page)['Range']).toBe(range);
      expect(settled.at(-1)!.view).toEqual({ from: COUNT - 262, to: COUNT });
    });

    it('says nothing any more after it was removed', () => {
      const { page, settled } = show();
      find(page, 'button', 'Zoom in').click();
      vi.advanceTimersToNextFrame();
      settled.length = 0;
      page.destroy();
      vi.advanceTimersByTime(1_000);
      expect(settled).toEqual([]);
    });
  });

  describe('without prices for a time frame', () => {
    it('clears the old chart and offers a year', () => {
      const { page, settled } = show();
      change(page, { chart: null, frame: '1d', error: new MarketError('not_found', 'Unknown.') });
      expect(textOf(find(page, '[role=alert] p'))).toBe('There are no prices for this time frame.');
      expect(readList(page)).toEqual({ Range: '–' });
      expect(plotOf(page).find('stroke', '')).toBeUndefined();
      expect(find(page, '.chart-strip-handle').hidden).toBe(true);
      expect(settled.at(-1)).toBeNull();

      const chosen = vi.fn();
      page.componentInstance.frame.subscribe(chosen);
      find(page, 'button', 'Show one year').click();
      expect(chosen).toHaveBeenCalledWith('1y');
    });

    it('offers another try when it was only a failure', () => {
      const { page } = show({ chart: null, error: new MarketError('upstream', 'Yahoo is down.') });
      const retried = vi.fn();
      page.componentInstance.retry.subscribe(retried);
      expect(textOf(find(page, '[role=alert] p'))).toBe('Yahoo is down.');
      find(page, 'button', 'Try again').click();
      expect(retried).toHaveBeenCalledOnce();
    });
  });

  describe('comparing stocks', () => {
    const { close } = daily.bars;
    const together = shown(
      chartData(daily.bars, {
        compared: [
          comparedLine('MSFT', close.map((price) => 5 * price)),
          comparedLine('GOOG', close.map((_, i) => 2 * COUNT - i), { color: 3 }),
          comparedLine('NEW', close.map((price, i) => (i < COUNT - 10 ? NaN : price)), { color: 2 }),
        ],
      }),
    );
    const keys = (page: Page) =>
      [...page.nativeElement.querySelectorAll('.key')].map((key) => (key as HTMLElement).style.background);

    it('says how much each stock has changed, next to the colour of its line', () => {
      const { page } = show();
      const { Change: change } = readList(page);
      page.componentRef.setInput('chart', together);
      page.detectChanges();
      expect(readList(page)).toEqual({
        Range: 'Dec 23, 2025 – Dec 23, 2026',
        AAPL: change,
        // It costs five times as much, but has gained the same.
        MSFT: change,
        GOOG: expect.stringMatching(/^▼ \d+\.\d\d%$/),
        NEW: expect.stringMatching(/^▲ \d\.\d\d%$/),
      });
      expect(keys(page)).toEqual(['var(--line-0)', 'var(--line-1)', 'var(--line-3)', 'var(--line-2)']);
    });

    it('follows the crosshair, also into the time before a stock existed', () => {
      const { page } = show({ chart: together });
      press(page, 'ArrowLeft');
      expect(Object.keys(readList(page))).toEqual(['Date', 'AAPL', 'MSFT', 'GOOG', 'NEW']);
      for (let i = 0; i < 12; i++) press(page, 'ArrowLeft');
      expect(readList(page)).toMatchObject({ Date: 'Dec 7, 2026', NEW: '–' });
      const slider = find(page, '[role=slider]');
      expect(slider.getAttribute('aria-label')).toBe('Price chart of AAPL, compared with MSFT, GOOG, NEW');
      expect(slider.getAttribute('aria-valuetext')).toMatch(/^Date Dec 7, 2026, AAPL ▲ \d+\.\d\d%, MSFT ▲/);
    });

    it('says what is missing', () => {
      const compared = [comparedLine('SLOW', null), comparedLine('NOPE', null, { problem: 'no prices' })];
      const { page } = show({ chart: shown(chartData(daily.bars, { compared })) });
      expect(readList(page)).toMatchObject({ SLOW: '…', NOPE: 'no prices' });
    });

    it('removes every stock but the first', () => {
      const { page } = show({ chart: together });
      const removed: string[] = [];
      page.componentInstance.removed.subscribe((symbol) => removed.push(symbol));
      const buttons = [...page.nativeElement.querySelectorAll('.chart-readout button')] as HTMLElement[];
      expect(buttons.map((button) => button.ariaLabel)).toEqual(['Remove MSFT', 'Remove GOOG', 'Remove NEW']);
      find(page, 'button', 'Remove GOOG').click();
      expect(removed).toEqual(['GOOG']);
    });

    it('has no candles until the others are gone', () => {
      const { page } = show();
      const candles = find<HTMLButtonElement>(page, 'button', 'Candles');
      candles.click();
      change(page, { chart: together });
      expect(candles.disabled).toBe(true);
      expect(candles.ariaPressed).toBe('false');
      expect(find(page, 'button', 'Line').ariaPressed).toBe('true');
      change(page, { chart: shown() });
      expect(candles.disabled).toBe(false);
      expect(candles.ariaPressed).toBe('true');
    });
  });

  describe('indicators', () => {
    const choose = (page: Page, name: string) => {
      const label = [...page.nativeElement.querySelectorAll('#indicators label')].find((label) => textOf(label) === name);
      (label as HTMLLabelElement).querySelector('input')!.click();
      page.detectChanges();
    };
    const plotIsTaller = (page: Page) => find(page, '.chart-plot').classList.contains('taller');

    it('offers them in a menu that the browser opens and closes', () => {
      const { page } = show();
      const button = find(page, 'button', 'Indicators');
      const menu = find(page, `#${button.getAttribute('popovertarget')}`);
      expect(menu.hasAttribute('popover')).toBe(true);
      expect([...menu.querySelectorAll('label')].map(textOf)).toEqual([
        'Moving average (50)',
        'Moving average (200)',
        'Relative strength (14)',
      ]);
      expect([...menu.querySelectorAll('input')].some((box) => box.checked)).toBe(false);
    });

    it('shows their values for the latest bar and under the crosshair', () => {
      const { page } = show();
      choose(page, 'Moving average (50)');
      choose(page, 'Relative strength (14)');
      // The sample price rises by one per day, so an average of 50 days is 24.5 behind.
      const latest = 100 + COUNT - 1;
      expect(readList(page)).toMatchObject({ 'MA 50': (latest - 24.5).toFixed(2), 'RSI 14': '100.0' });
      expect(readList(page)).toHaveProperty('High');
      press(page, 'ArrowLeft');
      press(page, 'ArrowLeft');
      expect(readList(page)).toMatchObject({ 'MA 50': (latest - 25.5).toFixed(2), Close: (latest - 1).toFixed(2) });
      expect(find(page, '[role=slider]').getAttribute('aria-valuetext')).toMatch(/MA 50 [\d.]+, RSI 14 100.0$/);
    });

    it('has nothing to say before there are enough bars', () => {
      const { page } = show();
      choose(page, 'Moving average (200)');
      choose(page, 'Relative strength (14)');
      press(page, 'Home');
      expect(readList(page)).toMatchObject({ 'MA 200': '–', 'RSI 14': '–' });
    });

    it('makes the chart taller for the relative strength only, and leaves the view alone', () => {
      const { page, settled } = show();
      find(page, 'button', 'Zoom in').click();
      frame(page);
      vi.advanceTimersByTime(200);
      const { view } = settled.at(-1)!;
      choose(page, 'Moving average (50)');
      expect(plotIsTaller(page)).toBe(false);
      choose(page, 'Relative strength (14)');
      expect(plotIsTaller(page)).toBe(true);
      expect(settled.at(-1)!.view).toEqual(view);
      expect(plotOf(page).texts()).toEqual(expect.arrayContaining(['MA 50', 'RSI 14']));
      choose(page, 'Relative strength (14)');
      expect(plotIsTaller(page)).toBe(false);
      expect(readList(page)).not.toHaveProperty('RSI 14');
    });

    it('stays for the next stock, and takes a break while stocks are compared', () => {
      const { page } = show();
      choose(page, 'Moving average (50)');
      change(page, { chart: shown(daily, 'MSFT') });
      expect(readList(page)).toHaveProperty('MA 50');

      const compared = [comparedLine('GOOG', daily.bars.close)];
      change(page, { chart: shown(chartData(daily.bars, { compared })) });
      expect(readList(page)).not.toHaveProperty('MA 50');
      expect(find<HTMLButtonElement>(page, 'button', 'Indicators').disabled).toBe(true);
      change(page, { chart: shown() });
      expect(readList(page)).toHaveProperty('MA 50');
      // An average is not a stock that could be removed from the chart.
      expect(page.nativeElement.querySelector('.chart-readout button')).toBeNull();
    });
  });
});
