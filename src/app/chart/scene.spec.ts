import { COLORS } from '../../testing/fake-canvas';
import { barsAt, chartData, comparedLine, weekdays } from '../../testing/sample-bars';
import type { SampleBar } from '../../testing/sample-bars';
import type { ChartData } from './chart-data';
import { createScene, eventAt, valueAt, valueOf, xOf, yOf } from './scene';
import type { SceneInput } from './scene';

const times = weekdays('2026-12-01', '2026-12-23');

function sceneOf(bar: (index: number) => SampleBar, options: Partial<ChartData> = {}, input: Partial<SceneInput> = {}) {
  const data = chartData(barsAt(times, bar), options);
  return createScene({
    data,
    view: { from: 0, to: data.time.length },
    style: 'line',
    isLog: false,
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
    expect(valueAt(scene, yOf(scene, 107.25))).toBeCloseTo(107.25);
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
      isLog: false,
      theme: COLORS,
      ratio: 1,
      width: 500,
      height: 300,
      axisWidth: 50,
    });
    expect(scene.high).toBeGreaterThan(scene.low);
  });

  describe('with dividends and splits', () => {
    const events = [5, 6, 12].map((index) => ({ index, dividend: 0.26, split: null }));
    const bar = () => ({ close: 100, volume: 10 });
    const large = { theme: { ...COLORS, textScale: 2 } };

    it('has a row for them between the prices and the volume', () => {
      const [without, scene] = [sceneOf(bar), sceneOf(bar, { events, canHaveEvents: true })];
      expect(without.eventY).toBeNull();
      expect(scene.volumeTop).toBe(without.volumeTop);
      expect(scene.eventY! - scene.priceBottom).toBeGreaterThanOrEqual(20);
      expect(scene.volumeTop - scene.eventY!).toBe(scene.eventY! - scene.priceBottom);
    });

    it('has it above the dates when there is no volume', () => {
      const scene = sceneOf(() => ({ close: 100 }), { events, canHaveEvents: true });
      expect(scene.volumeTop).toBe(scene.volumeBottom);
      expect(scene.volumeBottom - scene.eventY!).toBe(scene.eventY! - scene.priceBottom);
    });

    it('never changes its layout, neither while zooming nor when older events arrive', () => {
      const scene = sceneOf(bar, { events, canHaveEvents: true });
      const elsewhere = sceneOf(bar, { events, canHaveEvents: true }, { view: { from: 0, to: 4 } });
      expect(elsewhere.priceBottom).toBe(scene.priceBottom);
      // Tesla was split years ago, but the first answer only knows the last one.
      const early = sceneOf(bar, { canHaveEvents: true });
      expect([early.priceBottom, early.eventY]).toEqual([scene.priceBottom, scene.eventY]);
    });

    it('makes more room for large text', () => {
      const [scene, larger] = [{}, large].map((input) => sceneOf(bar, { canHaveEvents: true }, input));
      const rowOf = ({ volumeTop, priceBottom }: typeof scene) => volumeTop - priceBottom;
      expect(rowOf(larger)).toBeGreaterThan(1.5 * rowOf(scene));
    });

    it('finds the one that is closest to the pointer, within a target of 24 pixels', () => {
      const scene = sceneOf(bar, { events, canHaveEvents: true });
      const y = scene.eventY!;
      const [first, second] = [xOf(scene, 5), xOf(scene, 6)];
      // Everything is twice as large here, because there are two device pixels for one of CSS.
      expect(second - first).toBeGreaterThan(48);
      const at = (x: number, y: number) => eventAt(scene, x, y)?.index;
      expect([at(first, y), at(first + 24, y), at(first + 26, y)]).toEqual([5, 5, undefined]);
      expect([at(second - 24, y), at(second, y + 24), at(second, y - 25)]).toEqual([6, 6, undefined]);
      expect(eventAt(sceneOf(bar), first, y)).toBeNull();
      // With 17 bars on 900 pixels, there is no room for doubt. With many more, there is.
      const crowded = sceneOf(bar, { events, canHaveEvents: true }, { width: 220 });
      const between = (xOf(crowded, 5) + xOf(crowded, 6)) / 2;
      expect(eventAt(crowded, between - 1, crowded.eventY!)!.index).toBe(5);
      expect(eventAt(crowded, between + 1, crowded.eventY!)!.index).toBe(6);
    });

    it('is easier to hit for those who need large text', () => {
      const scene = sceneOf(bar, { events, canHaveEvents: true }, large);
      expect(eventAt(scene, xOf(scene, 12) + 48, scene.eventY!)!.index).toBe(12);
    });
  });

  describe('on a logarithmic scale', () => {
    const LOG = { isLog: true };
    const doubling = (i: number) => ({ close: 2 ** i, volume: 1 });
    const heights = (scene: ReturnType<typeof sceneOf>, values: readonly number[]) =>
      values.map((value) => yOf(scene, value) / scene.priceBottom);

    it('turns steady growth into a straight line', () => {
      const scene = sceneOf(doubling, {}, LOG);
      const steps = times.map((_, i) => yOf(scene, 2 ** i) - yOf(scene, 2 ** (i + 1)));
      for (const step of steps) expect(step).toBeCloseTo(steps[0]);
      // With the same room above and below as on a linear scale.
      expect(yOf(scene, 2 ** 16)).toBeCloseTo(scene.priceBottom - yOf(scene, 1));
      const [top, bottom] = heights(sceneOf((i) => ({ close: 100 + i, volume: 1 })), [116, 100]);
      expect(heights(scene, [2 ** 16, 1])).toEqual([expect.closeTo(top), expect.closeTo(bottom)]);
    });

    it('converts between prices and positions in both directions', () => {
      const scene = sceneOf(doubling, {}, LOG);
      for (const price of [1, 7.25, 60_000]) expect(valueAt(scene, yOf(scene, price))).toBeCloseTo(price);
      expect(yOf(scene, scene.high)).toBeCloseTo(0);
      expect(yOf(scene, scene.low)).toBeCloseTo(scene.priceBottom);
    });

    it('never reaches zero, however far the price fell', () => {
      expect(sceneOf((i) => ({ close: 10 ** -i }), {}, LOG).low).toBeGreaterThan(0);
    });

    it('puts prices without a logarithm at the bottom', () => {
      // On April 20, 2020, sellers of oil had to pay 37.63 dollars per barrel.
      const oil = (i: number) => ({ close: i === 8 ? -37.63 : i === 9 ? 0 : 10 + i });
      const scene = sceneOf(oil, {}, LOG);
      expect(scene.low).toBeGreaterThan(9);
      for (const price of [-37.63, 0]) expect(yOf(scene, price)).toBeCloseTo(scene.priceBottom);
      expect(yOf(scene, NaN)).toBeNaN();
      // And nothing else goes wrong if there is no other price, or the previous close was such a one.
      expect(yOf(sceneOf(() => ({ close: -5 }), {}, LOG), -5)).toBeGreaterThan(0);
      expect(sceneOf(oil, { reference: -37.63 }, LOG).low).toBe(scene.low);
    });

    it('puts a price that never moved in the middle', () => {
      const scene = sceneOf(() => ({ close: 12.34 }), {}, LOG);
      expect(yOf(scene, 12.34)).toBeCloseTo(scene.priceBottom / 2);
      expect(scene.high / scene.low).toBeCloseTo(1.02, 3);
    });

    it('measures percentages by what is left of the money', () => {
      const halved = times.map((_, i) => 80 * 0.5 ** (i / 16));
      const compared = [comparedLine('LOSS', halved)];
      const scene = sceneOf((i) => ({ close: 2 ** (i / 16) }), { compared }, LOG);
      // Doubled is as far above the start as halved is below it.
      const [doubled, start, half] = [100, 0, -50].map((value) => yOf(scene, value));
      expect(start - doubled).toBeCloseTo(half - start);
      expect(scene.low).toBeGreaterThan(-100);
      expect(valueAt(scene, doubled)).toBeCloseTo(100);
    });
  });

  describe('with indicators', () => {
    const rising = (i: number) => ({ close: 100 + i, high: 101 + i, low: 99 + i, volume: 10 });
    const average = (value: number) => ({ symbol: 'MA 50', color: 1, close: Float64Array.from(times, () => value) });
    const strength = Float64Array.from(times, () => 50);

    it('makes room for an average that is far away from the price', () => {
      for (const style of ['line', 'candles'] as const) {
        const scene = sceneOf(rising, { averages: [average(60)] }, { style });
        expect(scene.lines.map(({ symbol }) => symbol)).toEqual(['AAPL', 'MA 50']);
        expect(scene.inPercent).toBe(false);
        expect(scene.low).toBeLessThan(60);
        expect(scene.high).toBeGreaterThan(style === 'candles' ? 117 : 116);
      }
    });

    it('does not mistake the rounding errors of an average for a movement', () => {
      // Fifty times 12.34, divided by 50. The labels of such a tiny range would never come to an end.
      const { low, high } = sceneOf(() => ({ close: 12.34 }), { averages: [average(12.339999999999996)] });
      expect(low).toBeCloseTo(12.34 * 0.99);
      expect(high).toBeCloseTo(12.34 * 1.01);
    });

    it('ignores an average that has not begun yet', () => {
      expect(sceneOf(rising, { averages: [average(NaN)] })).toMatchObject({ low: sceneOf(rising).low });
    });

    it('puts the relative strength below everything else', () => {
      const without = sceneOf(rising);
      const scene = sceneOf(rising, { strength });
      expect(without.strengthTop).toBe(without.strengthBottom);
      expect(scene.priceBottom).toBeLessThan(scene.volumeTop);
      expect(scene.volumeBottom).toBeLessThan(scene.strengthTop);
      expect(scene.strengthTop).toBeLessThan(scene.strengthBottom);
      expect(scene.strengthBottom).toBe(without.volumeBottom);
    });
  });

  describe('comparing', () => {
    const rising = (i: number) => ({ close: 100 + i, volume: 10 });
    const doubling = times.map((_, i) => 3_000 * (1 + i / 16));
    const values = (scene: ReturnType<typeof sceneOf>, index: number) =>
      scene.lines.map((line) => Number(valueOf(line, index).toFixed(6)));

    it('shows how much each stock has gained since the left edge, whatever it costs', () => {
      const scene = sceneOf(rising, { compared: [comparedLine('MSFT', doubling)] });
      expect(scene.lines.map(({ symbol }) => symbol)).toEqual(['AAPL', 'MSFT']);
      expect(values(scene, 0)).toEqual([0, 0]);
      expect(values(scene, 16)).toEqual([16, 100]);
      expect(scene.high).toBeGreaterThan(100);
      expect(yOf(scene, 0)).toBeLessThan(scene.priceBottom);
    });

    it('starts again from the new left edge after zooming', () => {
      const compared = [comparedLine('MSFT', doubling)];
      const scene = sceneOf(rising, { compared }, { view: { from: 8, to: 17 } });
      expect(values(scene, 8)).toEqual([0, 0]);
      expect(values(scene, 16)[1]).toBeCloseTo(100 / 3);
      expect(scene.high).toBeLessThan(40);
    });

    it('compares a day with the previous close, as the headlines do', () => {
      const compared = [comparedLine('MSFT', doubling, { reference: 2_000 })];
      const day = { reference: 80, compared };
      expect(values(sceneOf(rising, day), 0)).toEqual([25, 50]);
      // The previous close belongs to the start of the day, not to a part of it.
      expect(values(sceneOf(rising, day, { view: { from: 8, to: 17 } }), 8)).toEqual([0, 0]);
    });

    it('compares a year with the last close of the year before', () => {
      const compared = [comparedLine('MSFT', doubling)];
      const view = { from: 8, to: 17 };
      const scene = sceneOf(rising, { compared, yearStart: 8 }, { view });
      expect(scene.lines.map((line) => valueOf(line, 7))).toEqual([0, 0]);
      expect(values(scene, 8)[1]).toBeCloseTo((100 * doubling[8]) / doubling[7] - 100);
    });

    it('starts a younger stock with its first price', () => {
      const young = doubling.map((price, i) => (i < 10 ? NaN : price));
      const scene = sceneOf(rising, { compared: [comparedLine('NEW', young)] });
      expect(valueOf(scene.lines[1], 9)).toBeNaN();
      expect(valueOf(scene.lines[1], 10)).toBeCloseTo(0);
      expect(scene.high).toBeLessThan(40);
    });

    it('has no line for a stock that opens after the visible part of the day', () => {
      const afternoon = times.map((_, i) => (i < 10 ? NaN : 50));
      const compared = [comparedLine('NYSE', afternoon, { reference: 49 })];
      const morning = sceneOf(rising, { reference: 100, compared }, { view: { from: 0, to: 10 } });
      expect(morning.lines.map(({ symbol }) => symbol)).toEqual(['AAPL']);
      const day = sceneOf(rising, { reference: 100, compared });
      expect(values(day, 10)[1]).toBeCloseTo((100 * 50) / 49 - 100);
    });

    it.each([
      ['is still loading', null],
      ['was not traded yet', times.map(() => NaN)],
      ['cost less than nothing at the start', times.map((_, i) => i - 5)],
    ])('has no line for a stock that %s', (_, close) => {
      const scene = sceneOf(rising, { compared: [comparedLine('CL=F', close)] });
      expect(scene.lines.map(({ symbol }) => symbol)).toEqual(['AAPL']);
      expect(scene.inPercent).toBe(true);
      expect(scene.high).toBeLessThan(20);
    });

    it('needs neither volume nor candles', () => {
      const scene = sceneOf(rising, { compared: [comparedLine('MSFT', doubling)] }, { style: 'candles' });
      expect(scene.style).toBe('line');
      expect(scene.priceBottom).toBe(scene.volumeBottom);
    });

    it('gives stocks that never moved a scale around zero', () => {
      const still = times.map(() => 0.7);
      const { low, high } = sceneOf(() => ({ close: 10.1 }), { compared: [comparedLine('CASH', still)] });
      expect([low, high].map((value) => Number(value.toFixed(6)))).toEqual([-1, 1]);
    });

    it('never leaves room for losing more than everything', () => {
      const crash = times.map((_, i) => (i === 0 ? 100 : 0.01));
      expect(sceneOf(rising, { compared: [comparedLine('FTX', crash)] }).low).toBe(-100);
    });
  });
});
