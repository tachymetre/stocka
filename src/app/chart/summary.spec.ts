import { barsAt, chartData, weekdays } from '../../testing/sample-bars';
import { changeAt, summarizeRange } from './summary';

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

  it('has nothing to say about the empty rest of a day', () => {
    expect(summarizeRange(data, { from: 5, to: 9 })).toBeNull();
    expect(summarizeRange(chartData(barsAt([])), { from: 0, to: 0 })).toBeNull();
  });
});

describe('changeAt', () => {
  it('compares a bar with the one before', () => {
    expect(changeAt(bars, 1)).toBeCloseTo(0.1);
    expect(changeAt(bars, 2)).toBeCloseTo(90 / 110 - 1);
  });

  it('knows nothing about the first bar', () => {
    expect(changeAt(bars, 0)).toBeNull();
  });
});
