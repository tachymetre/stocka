import { barsAt, chartData, weekdays } from '../../testing/sample-bars';
import { changeAt, changeUntil, summarizeRange } from './summary';

const closes = [100, 110, 90, 120, 105];
const bars = barsAt(weekdays('2026-12-14', '2026-12-18'), (i) => ({
  close: closes[i],
  high: closes[i] + 5,
  low: closes[i] - 5,
}));
const data = chartData(bars);

describe('summarizeRange', () => {
  it('covers exactly the visible bars', () => {
    expect(summarizeRange(data, { from: 1, to: 4 })).toEqual({
      from: bars.time[1],
      to: bars.time[3],
      high: 125,
      low: 85,
      change: 120 / 110 - 1,
    });
  });

  it('counts bars that are only partly visible', () => {
    expect(summarizeRange(data, { from: 0.9, to: 1.1 })).toMatchObject({ high: 115, low: 95 });
  });

  it('compares a day with the close of the day before', () => {
    const day = chartData(bars, { reference: 100 });
    expect(summarizeRange(day, { from: 0, to: 5 })!.change).toBeCloseTo(0.05);
    // Zoomed in, the visible part speaks for itself.
    expect(summarizeRange(day, { from: 1, to: 5 })!.change).toBeCloseTo(105 / 110 - 1);
  });

  it('counts a year from the last close of the year before', () => {
    const year = chartData(bars, { yearStart: 2 });
    expect(summarizeRange(year, { from: 2, to: 5 })!.change).toBeCloseTo(105 / 110 - 1);
    // Any other part speaks for itself.
    expect(summarizeRange(year, { from: 1, to: 5 })!.change).toBeCloseTo(105 / 110 - 1);
    expect(summarizeRange(year, { from: 0, to: 5 })!.change).toBeCloseTo(0.05);
    expect(summarizeRange(year, { from: 3, to: 5 })!.change).toBeCloseTo(105 / 120 - 1);
  });

  it('counts the first year of a stock from its first price', () => {
    const year = chartData(bars, { yearStart: 0 });
    expect(summarizeRange(year, { from: 0, to: 5 })!.change).toBeCloseTo(0.05);
  });

  it('knows no percentage of nothing, or of less', () => {
    // Yahoo rounds the first prices of some coins to 0, and in April 2020, oil cost less than that.
    for (const first of [0, -37.63]) {
      const chart = chartData(barsAt([...bars.time], (i) => ({ close: i === 0 ? first : 10 })));
      expect(summarizeRange(chart, { from: 0, to: 5 })!.change).toBeNull();
      expect(summarizeRange(chart, { from: 1, to: 5 })!.change).toBe(0);
    }
  });

  it('has nothing to say about the empty rest of a day', () => {
    expect(summarizeRange(data, { from: 5, to: 9 })).toBeNull();
    expect(summarizeRange(chartData(barsAt([])), { from: 0, to: 0 })).toBeNull();
  });
});

describe('changeUntil', () => {
  const young = Float64Array.of(NaN, NaN, 50, 60, 75);

  it('says the same about the whole chart as its summary', () => {
    for (const reference of [null, 95]) {
      for (const view of [{ from: 0, to: 5 }, { from: 1, to: 4 }]) {
        const line = { close: bars.close, reference };
        const summary = summarizeRange(chartData(bars, { reference }), view)!;
        expect(changeUntil(view.to - 1, line, view, null)).toBe(summary.change);
      }
    }
  });

  it('begins with the first price of a younger stock', () => {
    const line = { close: young, reference: null };
    expect(changeUntil(4, line, { from: 0, to: 5 }, null)).toBeCloseTo(0.5);
    expect(changeUntil(1, line, { from: 0, to: 5 }, null)).toBeNull();
    expect(changeUntil(1, line, { from: 0, to: 2 }, null)).toBeNull();
    // It did not trade in the year before, either.
    expect(changeUntil(4, line, { from: 1, to: 5 }, 1)).toBeCloseTo(0.5);
  });
});

describe('changeAt', () => {
  it('compares a bar with the one before', () => {
    expect(changeAt(data, 1)).toBeCloseTo(0.1);
    expect(changeAt(data, 2)).toBeCloseTo(90 / 110 - 1);
  });

  it('knows nothing about the first bar', () => {
    expect(changeAt(data, 0)).toBeNull();
  });

  it('compares the latest day with the previous close, even when that day is missing', () => {
    const daily = chartData(bars, { previousClose: 100 });
    expect(changeAt(daily, 4)).toBeCloseTo(0.05);
    expect(changeAt(daily, 3)).toBeCloseTo(120 / 90 - 1);
  });

  it('knows no percentage of nothing, or of less', () => {
    const after = (first: number) =>
      chartData(barsAt([0, 86_400], (i) => ({ close: i === 0 ? first : 10 })));
    expect(changeAt(after(0), 1)).toBeNull();
    expect(changeAt(after(-37.63), 1)).toBeNull();
  });
});
