import { COLORS } from '../../testing/fake-canvas';
import { barsAt, chartData, weekdays } from '../../testing/sample-bars';
import type { SampleBar } from '../../testing/sample-bars';
import type { ChartData } from './chart-data';
import { createScene, priceAt, xOf, yOf } from './scene';
import type { SceneInput } from './scene';

const times = weekdays('2026-12-01', '2026-12-23');

function sceneOf(bar: (index: number) => SampleBar, options: Partial<ChartData> = {}, input: Partial<SceneInput> = {}) {
  const data = chartData(barsAt(times, bar), options);
  return createScene({
    data,
    view: { from: 0, to: data.time.length },
    style: 'line',
    theme: COLORS,
    ratio: 2,
    width: 1_000,
    height: 600,
    axisWidth: 100,
    ...input,
  });
}

describe('createScene', () => {
  it('fits the visible prices into the price pane', () => {
    const scene = sceneOf((i) => ({ close: 100 + i }));
    const top = yOf(scene, 116);
    const bottom = yOf(scene, 100);
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(scene.priceBottom);
    expect(top).toBeLessThan(bottom);
  });

  it('looks at the visible bars only', () => {
    const spike = (i: number) => ({ close: i === 0 ? 1_000 : 100 + i });
    const scene = sceneOf(spike, {}, { view: { from: 5, to: 17 } });
    expect(scene.high).toBeLessThan(120);
  });

  it('uses closes for a line, and highs and lows for candles', () => {
    const bar = () => ({ close: 100, open: 100, high: 150, low: 50 });
    expect(sceneOf(bar).high).toBeLessThan(110);
    const candles = sceneOf(bar, {}, { style: 'candles' });
    expect(candles.high).toBeGreaterThan(150);
    expect(candles.low).toBeLessThan(50);
  });

  it('makes room for the price to compare with', () => {
    const scene = sceneOf(() => ({ close: 100 }), { reference: 90 });
    expect(scene.low).toBeLessThan(90);
  });

  it('puts a price that never moved in the middle', () => {
    const scene = sceneOf(() => ({ close: 100 }));
    expect(yOf(scene, 100)).toBeCloseTo(scene.priceBottom / 2);
  });

  it('never leaves room for negative prices', () => {
    expect(sceneOf((i) => ({ close: 0.1 + i * 100 })).low).toBe(0);
  });

  it('gives the volume pane its height back when there is no volume', () => {
    const without = sceneOf(() => ({ close: 100, volume: 0 }));
    const withVolume = sceneOf(() => ({ close: 100, volume: 10 }));
    expect(without.volumeTop).toBe(without.volumeBottom);
    expect(without.priceBottom).toBe(without.volumeBottom);
    expect(withVolume.priceBottom).toBeLessThan(withVolume.volumeTop);
  });

  it('converts between prices and positions in both directions', () => {
    const scene = sceneOf((i) => ({ close: 100 + i }));
    expect(priceAt(scene, yOf(scene, 107.25))).toBeCloseTo(107.25);
  });

  it('centres bars in their slot', () => {
    const scene = sceneOf((i) => ({ close: 100 + i }), {}, { view: { from: 5, to: 15 } });
    expect(scene.barWidth).toBe(90);
    expect(xOf(scene, 5)).toBe(45);
    expect(xOf(scene, 14)).toBe(855);
  });

  it('survives a history without bars', () => {
    const scene = createScene({
      data: chartData(barsAt([])),
      view: { from: 0, to: 0 },
      style: 'line',
      theme: COLORS,
      ratio: 1,
      width: 500,
      height: 300,
      axisWidth: 50,
    });
    expect(scene.high).toBeGreaterThan(scene.low);
  });
});
