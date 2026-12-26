import { catchDownloads, change, find, render, textOf } from '../../testing/render';
import {
  barsAt,
  chartData,
  comparedLine,
  tradingMinutes,
  weekdays,
} from '../../testing/sample-bars';
import type { ChartData } from '../chart/chart-data';
import { withIndicators } from '../chart/indicators';
import type { Excerpt } from '../chart/price-chart';
import type { Viewport } from '../chart/viewport';
import type { Lookup } from '../data/lookup';
import { HistoryTable } from './history-table';

const history = chartData(
  barsAt(weekdays('1980-12-12', '2026-12-23'), (i) => ({
    close: (10_000 + i) / 100,
    volume: 1_000 + i,
  })),
);
const COUNT = history.time.length;

const YEAR: Lookup = { symbol: 'AAPL', frame: '1y' };

function excerpt(data: ChartData, view: Viewport, lookup = YEAR): Excerpt {
  return { chart: { lookup, data, view, sources: [] }, view };
}

function rowsOf(page: { nativeElement: HTMLElement }): string[][] {
  const rows = [...page.nativeElement.querySelectorAll('tbody tr:not(.spacer)')];
  return rows.map((row) => [...row.children].map(textOf));
}

function heights(page: { nativeElement: HTMLElement }, rowHeight = 32): number {
  const spacers = [...page.nativeElement.querySelectorAll<HTMLElement>('.spacer')];
  const rows = rowHeight * rowsOf(page).length;
  return spacers.reduce((sum, { style }) => sum + parseFloat(style.height), rows);
}

function scrollTo(page: ReturnType<typeof render>, top: number): HTMLElement {
  const scroller = find(page, '.history');
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event('scroll'));
  page.detectChanges();
  return scroller;
}

describe('HistoryTable', () => {
  it('lists the bars of the chart, newest first', () => {
    const view = { from: COUNT - 5, to: COUNT };
    const page = render(HistoryTable, { excerpt: excerpt(history, view) });
    const rows = rowsOf(page);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toEqual([
      'Dec 23, 2026',
      '220.08',
      '220.08',
      '220.08',
      '220.08',
      '▲ 0.00%',
      '13,008',
    ]);
    expect(rows[4][0]).toBe('Dec 17, 2026');
    expect(textOf(page.nativeElement)).toContain('5 days in the chart');
  });

  it('includes bars that are only partly visible', () => {
    const page = render(HistoryTable, { excerpt: excerpt(history, { from: 0.9, to: 2.1 }) });
    expect(rowsOf(page).map(([date]) => date)).toEqual(['Dec 16, 1980', 'Dec 15, 1980', 'Dec 12, 1980']);
    // Nothing is known about the day before the first one.
    expect(rowsOf(page)[2][5]).toBe('–');
  });

  it('only creates the rows that can be seen', () => {
    const page = render(HistoryTable, { excerpt: excerpt(history, { from: 0, to: COUNT }) });
    expect(rowsOf(page).length).toBeLessThan(30);
    expect(heights(page)).toBe(COUNT * 32);
    expect(find(page, 'table').getAttribute('aria-rowcount')).toBe(String(COUNT + 1));
  });

  it('has higher rows for larger text', () => {
    document.documentElement.style.fontSize = '24px';
    const page = render(HistoryTable, { excerpt: excerpt(history, { from: 0, to: COUNT }) });
    expect(find(page, '.history').style.getPropertyValue('--row')).toBe('48px');
    expect(heights(page, 48)).toBe(COUNT * 48);
    scrollTo(page, 5_000 * 48);
    const rows = [...page.nativeElement.querySelectorAll('tbody tr:not(.spacer)')] as HTMLElement[];
    // The first visible one is number 5,001, and the header is a row as well.
    expect(rows.map((row) => row.ariaRowIndex)).toContain('5002');
    expect(heights(page, 48)).toBe(COUNT * 48);
  });

  it('creates others when it is scrolled', () => {
    const page = render(HistoryTable, { excerpt: excerpt(history, { from: 0, to: COUNT }) });
    scrollTo(page, 5_000 * 32);
    const rows = [...page.nativeElement.querySelectorAll('tbody tr:not(.spacer)')];
    const numbers = rows.map((row) => Number(row.getAttribute('aria-rowindex')));
    // Row 1 is the header.
    expect(numbers[0]).toBeLessThan(5_000);
    expect(numbers.at(-1)).toBeGreaterThan(5_012);
    expect(heights(page)).toBe(COUNT * 32);

    scrollTo(page, COUNT * 32);
    expect(rowsOf(page).at(-1)![0]).toBe('Dec 12, 1980');
    expect(heights(page)).toBe(COUNT * 32);
  });

  it('starts at the top for another lookup, but not when the same chart gets longer', () => {
    const lookup = { symbol: 'AAPL', frame: '1y' as const };
    const view = { from: 0, to: COUNT };
    const page = render(HistoryTable, { excerpt: excerpt(history, view, lookup) });
    const scroller = scrollTo(page, 3_200);
    change(page, { excerpt: excerpt(chartData(history.bars), view, lookup) });
    expect(scroller.scrollTop).toBe(3_200);
    change(page, { excerpt: excerpt(history, view, { ...lookup }) });
    expect(scroller.scrollTop).toBe(0);
  });

  describe('while the market is open', () => {
    const minutes = tradingMinutes(['2026-12-23'], 1);
    const lookup: Lookup = { symbol: 'AAPL', frame: '1d' };
    const after = (count: number) =>
      excerpt(chartData(barsAt(minutes.slice(0, count)), { intraday: true }), { from: 0, to: count }, lookup);
    /** The first row below the header. */
    const topRow = (page: ReturnType<typeof render>) => {
      const row = find(page, '.history').scrollTop / 32 + 2;
      return textOf(find(page, `tr[aria-rowindex="${row}"] th`));
    };

    it('keeps the same rows in sight when new ones appear at the top', () => {
      const page = render(HistoryTable, { excerpt: after(200) });
      const scroller = scrollTo(page, 100 * 32);
      const seen = topRow(page);
      change(page, { excerpt: after(202) });
      // The browser tells about the new position, as it does for every other scroll.
      scrollTo(page, scroller.scrollTop);
      expect(scroller.scrollTop).toBe(102 * 32);
      expect(topRow(page)).toBe(seen);
    });

    it('shows the new ones to those who are at the top', () => {
      const page = render(HistoryTable, { excerpt: after(200) });
      scrollTo(page, 640);
      scrollTo(page, 0);
      change(page, { excerpt: after(201) });
      expect(find(page, '.history').scrollTop).toBe(0);
      expect(topRow(page)).toBe('Dec 23, 12:50 PM');
    });

    it('does not take zooming for new rows', () => {
      const { chart } = after(200);
      const page = render(HistoryTable, { excerpt: { chart, view: { from: 0, to: 150 } } });
      const scroller = scrollTo(page, 640);
      change(page, { excerpt: { chart, view: { from: 0, to: 200 } } });
      expect(scroller.scrollTop).toBe(640);
    });
  });

  it('shows the time of day for intraday bars', () => {
    const day = chartData(barsAt(tradingMinutes(['2026-12-23'], 5)), { intraday: true });
    const page = render(HistoryTable, { excerpt: excerpt(day, { from: 0, to: 78 }) });
    expect(textOf(find(page, 'thead th'))).toBe('Time');
    expect(rowsOf(page)[0][0]).toBe('Dec 23, 3:55 PM');
    expect(textOf(page.nativeElement)).toContain('78 bars in the chart');
  });

  it('counts a single day correctly', () => {
    const day = chartData(barsAt(weekdays('2026-12-23', '2026-12-23')));
    const page = render(HistoryTable, { excerpt: excerpt(day, { from: 0, to: 1 }) });
    expect(textOf(page.nativeElement)).toContain('1 day in the chart');
  });

  it('is empty without a chart', () => {
    const page = render(HistoryTable, { excerpt: null });
    expect(rowsOf(page)).toEqual([]);
    expect(find<HTMLButtonElement>(page, 'button').disabled).toBe(true);
  });

  it('saves exactly the bars of the chart, not only the rows on screen', async () => {
    const files = catchDownloads();
    const page = render(HistoryTable, { excerpt: excerpt(history, { from: COUNT - 200, to: COUNT }) });
    find(page, 'button', 'Download CSV').click();
    expect(files[0].name).toBe('AAPL_history_2026-03-19_2026-12-23.csv');
    const lines = (await files[0].text).split('\r\n');
    expect(lines).toHaveLength(201);
    expect(lines[0]).toBe('"date","open","high","low","close","volume"');
    expect(lines[1]).toBe('"2026-12-23",220.08,220.08,220.08,220.08,13008');
  });

  it('saves the prices of the compared stocks, too', async () => {
    const files = catchDownloads();
    const young = history.bars.close.map((_, i) => (i < COUNT - 2 ? NaN : i));
    const compared = [comparedLine('MSFT', history.bars.close), comparedLine('SLOW', null), comparedLine('NEW', young)];
    const together = chartData(history.bars, { compared });
    const page = render(HistoryTable, { excerpt: excerpt(together, { from: COUNT - 3, to: COUNT }) });
    find(page, 'button', 'Download CSV').click();
    expect(files[0].name).toBe('AAPL_MSFT_NEW_history_2026-12-21_2026-12-23.csv');
    const lines = (await files[0].text).split('\r\n');
    expect(lines[0]).toBe('"date","open","high","low","close","volume","MSFT","NEW"');
    expect(lines[1]).toBe(`"2026-12-23",220.08,220.08,220.08,220.08,13008,220.08,${COUNT - 1}`);
    expect(lines[3]).toMatch(/^"2026-12-21",.*,220.06,$/);
  });

  it('saves the indicators in the chart', async () => {
    const files = catchDownloads();
    const chart = withIndicators(history, new Set(['ma50', 'rsi']));
    const page = render(HistoryTable, { excerpt: excerpt(chart, { from: 47, to: 50 }) });
    find(page, 'button', 'Download CSV').click();
    expect(files[0].name).toMatch(/^AAPL_history_/);
    const lines = (await files[0].text).split('\r\n');
    expect(lines[0]).toBe('"date","open","high","low","close","volume","MA 50","RSI 14"');
    // Without the noise in the last digits that comes from adding up 50 prices.
    expect(lines[1]).toMatch(/,100\.245,100$/);
    expect(lines[2]).toMatch(/,,100$/);
  });

  it('saves dividends and splits as numbers, in columns of their own', async () => {
    const files = catchDownloads();
    const events = [
      { index: COUNT - 3, dividend: 0.26, split: null },
      { index: COUNT - 1, dividend: 24, split: '5:1' },
    ];
    const chart = chartData(history.bars, { events });
    const save = async (from: number, to: number) => {
      find(render(HistoryTable, { excerpt: excerpt(chart, { from, to }) }), 'button', 'Download CSV').click();
      return (await files.at(-1)!.text).split('\r\n');
    };
    const [names, newest, second, third] = await save(COUNT - 3, COUNT);
    expect(names).toBe('"date","open","high","low","close","volume","dividend","split"');
    // A spreadsheet would take 5:1 for the time of the day.
    expect(newest).toMatch(/,13008,24,5$/);
    expect(second).toMatch(/,13007,,$/);
    expect(third).toMatch(/,13006,0\.26,$/);
    // The columns do not depend on what is on the screen right now.
    expect((await save(0, 20))[0]).toBe(names);
  });

  it('saves intraday bars with their time', async () => {
    const files = catchDownloads();
    const day = chartData(barsAt(tradingMinutes(['2026-12-23'], 5)), { intraday: true });
    const page = render(HistoryTable, { excerpt: excerpt(day, { from: 0, to: 78 }) });
    find(page, 'button', 'Download CSV').click();
    expect(files[0].name).toBe('AAPL_history_2026-12-23_2026-12-23.csv');
    expect((await files[0].text).split('\r\n')[1]).toMatch(/^"2026-12-23 15:55",/);
  });
});
