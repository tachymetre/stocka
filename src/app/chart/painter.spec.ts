import { COLORS, FakeContext, installFakeCanvas } from '../../testing/fake-canvas';
import {
  at,
  barsAt,
  chartData,
  comparedLine,
  tradingMinutes,
  weekdays,
} from '../../testing/sample-bars';
import type { ChartData } from './chart-data';
import type { BarEvent } from './events';
import { drawCursor, drawHistory, drawPlot } from './painter';
import type { Cursor } from './painter';
import { withIndicators } from './indicators';
import { createScene, xOf, yOf } from './scene';
import type { Scene, SceneInput } from './scene';
import { TimeAxis } from './time-axis';

const WIDTH = 1_000;
const AXIS = 60;

beforeEach(installFakeCanvas);

function sceneOf(data: ChartData, input: Partial<SceneInput> = {}): Scene {
  return createScene({
    data,
    view: { from: 0, to: data.time.length },
    style: 'line',
    isLog: false,
    theme: COLORS,
    ratio: 1,
    width: WIDTH,
    height: 400,
    axisWidth: AXIS,
    ...input,
  });
}

function draw(data: ChartData, input: Partial<SceneInput> = {}) {
  const scene = sceneOf(data, input);
  const context = new FakeContext({ width: scene.width, height: scene.height });
  drawPlot(context as unknown as CanvasRenderingContext2D, scene, new TimeAxis(data.time, data.intraday));
  return { context, scene };
}

const year = chartData(barsAt(weekdays('2025-12-23', '2026-12-23')));
const decades = chartData(
  barsAt(weekdays('1980-12-12', '2026-12-23'), (i) => ({ close: 100 + 50 * Math.sin(i / 3), volume: i })),
);

describe('drawPlot', () => {
  it('draws a line through every close when there is room', () => {
    const { context, scene } = draw(year);
    const line = context.find('stroke', COLORS.accent)!.steps;
    expect(line).toHaveLength(year.bars.close.length);
    expect(line[10][1]).toBeCloseTo(xOf(scene, 10));
    expect(line[10][2]).toBeCloseTo(yOf(scene, year.bars.close[10]));
  });

  it('draws 46 years with no more points than the screen can show', () => {
    const { context } = draw(decades);
    expect(decades.time.length).toBeGreaterThan(12_000);
    expect(context.find('stroke', COLORS.accent)!.steps.length).toBeLessThanOrEqual(2 * WIDTH + 2);
    expect(context.find('fill', COLORS.volume)!.steps.length).toBeLessThanOrEqual(WIDTH / 4 + 1);
  });

  it('continues the line past both edges when zoomed in', () => {
    const { context } = draw(year, { view: { from: 100.5, to: 150.5 } });
    const line = context.find('stroke', COLORS.accent)!.steps;
    expect(line[0][1]).toBeLessThan(0);
    expect(line[line.length - 1][1]).toBeGreaterThan(WIDTH - AXIS);
  });

  it('labels the latest price while its bar is visible', () => {
    const latest = '361.00';
    expect(draw(year).context.texts()).toContain(latest);
    expect(draw(year, { view: { from: 0, to: 200 } }).context.texts()).not.toContain(latest);
  });

  it('shows prices with the decimals of the instrument', () => {
    const euro = chartData(barsAt(weekdays('2026-12-01', '2026-12-23'), () => ({ close: 1.1782 })), {
      decimals: 4,
    });
    expect(draw(euro).context.texts()).toContain('1.1782');
  });

  it('writes no label over another one on the price axis', () => {
    const { context } = draw(year);
    const heights = context.drawn
      .filter(({ kind, x }) => kind === 'text' && x > WIDTH - AXIS)
      .map(({ y }) => y)
      .sort((a, b) => a - b);
    for (let i = 1; i < heights.length; i++) expect(heights[i] - heights[i - 1]).toBeGreaterThan(11);
  });

  it.each([1, 1.5, 2])('has room for text that is %d times as large, at any height', (textScale) => {
    for (let height = 300; height < 460; height += 3) {
      const { context, scene } = draw(year, { height, theme: { ...COLORS, textScale } });
      expect(context.font).toBe(`${11 * textScale}px sans-serif`);
      const labels = context.drawn.filter(({ kind }) => kind === 'text');
      const prices = labels
        .filter(({ x, y }) => x > WIDTH - AXIS && y <= scene.priceBottom)
        .map(({ y }) => y)
        .sort((a, b) => a - b);
      // One of them is the latest price, which has a tag.
      expect(prices.length).toBeGreaterThan(1);
      expect(prices.length - 1).toBeLessThanOrEqual(scene.priceBottom / (44 * textScale) + 1);
      for (let i = 1; i < prices.length; i++) {
        expect(prices[i] - prices[i - 1]).toBeGreaterThan(14 * textScale);
      }

      const dates = labels.filter(({ y }) => y > scene.strengthBottom).map(({ x }) => x);
      expect(dates.length).toBeGreaterThan(3);
      for (let i = 1; i < dates.length; i++) {
        expect(dates[i] - dates[i - 1]).toBeGreaterThanOrEqual(64 * textScale);
      }
      expect(scene.height - scene.strengthBottom).toBe(26 * textScale);
    }
  });

  it.each([1, 2])('hides the labels behind the latest price, wherever that is (text × %d)', (textScale) => {
    const days = weekdays('2025-12-23', '2026-12-23');
    for (let price = 100; price < 360; price += 3) {
      const bars = barsAt(days, (i) => ({ close: i < days.length - 1 ? 100 + i : price }));
      const { context } = draw(chartData(bars), { theme: { ...COLORS, textScale } });
      const heights = context.drawn
        .filter(({ kind, x }) => kind === 'text' && x > WIDTH - AXIS)
        .map(({ y }) => y)
        .sort((a, b) => a - b);
      for (let i = 1; i < heights.length; i++) {
        expect(heights[i] - heights[i - 1]).toBeGreaterThan(14 * textScale);
      }
    }
  });

  it('draws a labelled line at the previous close', () => {
    const { context, scene } = draw(chartData(year.bars, { reference: 120 }));
    expect(context.texts()).toContain('Previous close 120.00');
    const [start, end] = context.find('stroke', COLORS.muted)!.steps;
    expect(start[2]).toBeCloseTo(yOf(scene, 120), -1);
    expect(end[2]).toBe(start[2]);
  });

  it('leaves the rest of a running day empty', () => {
    const day = tradingMinutes(['2026-12-23'], 1);
    const morning = barsAt(day.slice(0, 90));
    const data = chartData(morning, { time: Float64Array.from(day), intraday: true });
    const line = draw(data).context.find('stroke', COLORS.accent)!.steps;
    expect(line[line.length - 1][1]).toBeLessThan((WIDTH - AXIS) * 0.25);
  });

  it('draws nothing but the frame without bars', () => {
    const { context } = draw(chartData(barsAt([])));
    expect(context.find('stroke', COLORS.accent)).toBeUndefined();
  });
});

describe('indicators', () => {
  const chart = withIndicators(year, new Set(['ma50', 'ma200', 'rsi']));
  const [, SHORT, , , LONG] = COLORS.lines.map(({ color }) => color);

  it.each(['line', 'candles'] as const)('draws averages over the %s, from the bar on where they begin', (style) => {
    const { context, scene } = draw(chart, { style });
    for (const [color, start, lag] of [[SHORT, 49, 24.5], [LONG, 199, 99.5]] as const) {
      const line = context.drawn.find((drawn) => drawn.kind === 'stroke' && drawn.color === color)!.steps;
      expect(line[0][1]).toBeCloseTo(xOf(scene, start));
      // The price rises by one per day, so an average lags behind by half of its length.
      const last = year.bars.close.length - 1;
      expect(line.at(-1)![2]).toBeCloseTo(yOf(scene, year.bars.close[last] - lag));
    }
    // The area belongs to the price.
    expect(context.drawn.filter(({ color }) => color === COLORS.area)).toHaveLength(style === 'line' ? 1 : 0);
  });

  it('names the averages next to the latest price', () => {
    const { context } = draw(chart);
    expect(context.texts()).toEqual(expect.arrayContaining(['361.00', 'MA 50', 'MA 200']));
    // An average has a name in every part of the history, but no latest price.
    const past = draw(chart, { view: { from: 0, to: 100 } }).context.texts();
    expect(past).toContain('MA 50');
    expect(past).not.toContain('MA 200');
    expect(past.filter((text) => /^\d+\.\d\d$/.test(text))).toEqual([]);
  });

  it('shows the relative strength with its two levels', () => {
    const { context, scene } = draw(chart);
    expect(context.texts()).toEqual(expect.arrayContaining(['RSI 14', '30', '70']));
    const line = context.drawn.findLast(({ kind, color }) => kind === 'stroke' && color === COLORS.accent)!.steps;
    expect(line[0][1]).toBeCloseTo(xOf(scene, 14));
    // Nothing but gains.
    expect(line.at(-1)![2]).toBeCloseTo(scene.strengthTop);
    const levels = context.drawn.filter(({ kind, color }) => kind === 'stroke' && color === COLORS.muted);
    expect(levels).toHaveLength(2);
    for (const { steps } of levels) {
      expect(steps[0][2]).toBeGreaterThan(scene.strengthTop);
      expect(steps[0][2]).toBeLessThan(scene.strengthBottom);
    }
  });
});

describe('the logarithmic scale', () => {
  // Doubles every 50 days: from 1 to more than 1,000.
  const steady = chartData(barsAt(weekdays('2025-01-01', '2026-12-23'), (i) => ({ close: 2 ** (i / 50) })));
  /** How far a line is from being straight, in pixels. */
  const bend = (steps: readonly (readonly [string, ...number[]])[]) => {
    const [, x1, y1] = steps[0];
    const [, x2, y2] = steps.at(-1)!;
    return Math.max(...steps.map(([, x, y]) => Math.abs(y - y1 - ((x - x1) / (x2 - x1)) * (y2 - y1))));
  };

  it('draws steady growth as a straight line, and its averages in parallel', () => {
    const chart = withIndicators(steady, new Set(['ma50']));
    const line = (isLog: boolean, color: string) =>
      draw(chart, { isLog }).context.drawn.find((drawn) => drawn.kind === 'stroke' && drawn.color === color)!.steps;
    expect(bend(line(false, COLORS.accent))).toBeGreaterThan(100);
    const [price, average] = [line(true, COLORS.accent), line(true, 'line 1')];
    expect(bend(price)).toBeLessThan(0.001);
    expect(bend(average)).toBeLessThan(0.001);
    expect(average[0][2] - price[49][2]).toBeCloseTo(average.at(-1)![2] - price.at(-1)![2]);
  });

  it('labels the axis in steps that grow, and draws a line for each', () => {
    const { context, scene } = draw(steady, { isLog: true });
    const labels = context.drawn.filter(({ kind, x, text }) => kind === 'text' && x > WIDTH - AXIS && /^\d+$/.test(text));
    expect(labels.map(({ text }) => text)).toEqual(['1', '4', '20', '100', '400']);
    for (const { text, y } of labels) {
      expect(y).toBeCloseTo(yOf(scene, Number(text)));
      const lines = context.drawn.filter(({ kind, color }) => kind === 'rect' && color === COLORS.grid);
      expect(lines.map((line) => line.y)).toContain(Math.round(y));
    }
  });

  it('works with candles', () => {
    const { context, scene } = draw(steady, { isLog: true, style: 'candles', view: { from: 100, to: 120 } });
    const steps = context.find('fill', COLORS.up)!.steps;
    const tops = steps.map(([, , y]) => y);
    expect(Math.max(...tops)).toBe(Math.round(yOf(scene, steady.bars.close[100])));
    expect(Math.min(...tops)).toBe(Math.round(yOf(scene, steady.bars.close[119])));
  });

  it('shows losses as large as the gains that would make up for them', () => {
    const compared = [comparedLine('DOWN', steady.bars.close.map((price) => 1 / price))];
    // One becomes eight times as much, and the other an eighth.
    const view = { from: 0, to: 151 };
    const { context } = draw(chartData(steady.bars, { compared }), { isLog: true, view });
    const [down, up] = context.drawn.filter(({ kind }) => kind === 'stroke').map(({ steps }) => steps);
    expect(down.at(-1)![2] - down[0][2]).toBeCloseTo(up[0][2] - up.at(-1)![2]);
    const labels = context.texts().filter((text) => text.endsWith('%'));
    expect(labels).toEqual(['-90%', '-80%', '-60%', '0%', '200%', '500%']);
  });

  it('reads the price under the pointer', () => {
    const scene = sceneOf(steady, { isLog: true });
    const context = new FakeContext({ width: scene.width, height: scene.height });
    drawCursor(context as unknown as CanvasRenderingContext2D, scene, { index: 3, y: yOf(scene, 32) });
    expect(context.texts()).toContain('32.00');
  });
});

describe('older bars', () => {
  const COUNT = 600;
  const days = (count: number) =>
    chartData(
      barsAt(
        Array.from({ length: count }, (_, i) => (i - count) * 86_400),
        // The same day has the same numbers, no matter how many there are before it.
        (i) => ({ close: 100 + ((count - i) % 7), volume: 1 + ((count - i) * 37) % 100 }),
      ),
    );
  const upAndDown = ({ context }: ReturnType<typeof draw>) =>
    [COLORS.volume, COLORS.up, COLORS.down].map((color) => context.find('fill', color)?.steps);

  it.each([1, 2, 3, 6])('leave every group of days as it is: %d more', (added) => {
    // There are less than two pixels for a day, so four of them share a candle and a volume bar.
    const input = { style: 'candles' } as const;
    const before = draw(days(COUNT), input);
    const view = { from: added, to: COUNT + added };
    const after = draw({ ...days(COUNT + added), anchor: added }, { ...input, view });
    expect(upAndDown(after)).toEqual(upAndDown(before));
  });

  it('can be the first ones of a group that is not complete', () => {
    const { context } = draw({ ...days(COUNT), anchor: 3 }, { style: 'candles' });
    for (const color of [COLORS.volume, COLORS.up, COLORS.down]) {
      const { steps } = context.find('fill', color)!;
      const numbers = steps.flatMap(([, ...numbers]) => numbers);
      expect(numbers.every(Number.isFinite)).toBe(true);
    }
    const { steps } = context.find('fill', COLORS.volume)!;
    expect(steps[0][1]).toBeLessThanOrEqual(0);
    expect(steps).toHaveLength(COUNT / 4 + 1);
  });
});

describe('dividends and splits', () => {
  const dividend = (index: number) => ({ index, dividend: 0.26, split: null });
  const split = (index: number) => ({ index, dividend: null, split: '4:1' });
  const everyQuarter = (bars: number) =>
    Array.from({ length: Math.floor(bars / 63) }, (_, i) => dividend(63 * i + 10));
  const paying = (data: ChartData, events: BarEvent[]) => ({ ...data, events, canHaveEvents: true });
  const inYear = paying(year, [...everyQuarter(150), split(150), ...[199, 260].map(dividend)]);
  const inDecades = paying(decades, [...everyQuarter(12_000), split(12_005)]);
  const letters = (context: FakeContext) => context.drawn.filter(({ text }) => /^[DS]$/.test(text));
  /** The fine lines that stand for dividends when there is no room for letters. */
  const ticks = (context: FakeContext, { eventY }: Scene) =>
    context.drawn
      .filter(({ kind, color }) => kind === 'fill' && color === COLORS.muted)
      .flatMap(({ steps }) => steps)
      .filter(([command, , y, , height]) => command === 'rect' && y < eventY! && y + height > eventY!);

  it('have their letter in a circle, below the prices of their day', () => {
    const { context, scene } = draw(inYear);
    const found = letters(context);
    expect(found.map(({ text }) => text).sort()).toEqual(['D', 'D', 'D', 'D', 'S']);
    for (const { index, split } of inYear.events) {
      const letter = found.find(({ x }) => Math.abs(x - xOf(scene, index)) < 1)!;
      expect(letter.text).toBe(split ? 'S' : 'D');
      expect(letter.y).toBeCloseTo(scene.eventY!, 0);
    }
    // Different from each other also without their colours, and without their letters.
    const circles = (color: string) =>
      context.drawn.filter(({ kind, steps }) => kind === 'fill' && steps[0]?.[0] === 'arc').filter((circle) => circle.color === color);
    expect(circles(COLORS.surface)).toHaveLength(4);
    expect(circles(COLORS.ink)).toHaveLength(1);
    expect(ticks(context, scene)).toEqual([]);
  });

  it('never hide a split behind a dividend', () => {
    // General Electric paid a dividend less than two weeks after it had split.
    const events = [dividend(60), split(70), dividend(79), dividend(142)];
    const { context } = draw(paying(year, events));
    expect(letters(context).map(({ text }) => text)).toEqual(['D', 'D', 'D', 'S']);
  });

  it('are fine lines when there is no room for all the letters, except for splits', () => {
    const { context, scene } = draw(inDecades);
    expect(letters(context).map(({ text }) => text)).toEqual(['S']);
    const lines = ticks(context, scene);
    expect(lines).toHaveLength(inDecades.events.length - 1);
    lines.forEach(([, x], i) => expect(Math.abs(x - xOf(scene, inDecades.events[i].index))).toBeLessThan(1.5));
  });

  it('get their letters as soon as each of them is a target of its own', () => {
    const withSpacing = (pixels: number, input: Partial<SceneInput> = {}) => {
      const bars = (63 * (WIDTH - AXIS)) / pixels;
      const { context } = draw(inDecades, { view: { from: 0, to: bars }, ...input });
      return letters(context).length;
    };
    expect(withSpacing(23)).toBe(0);
    expect(withSpacing(25)).toBeGreaterThan(30);
    const large = { theme: { ...COLORS, textScale: 2 } };
    expect(withSpacing(47, large)).toBe(0);
    expect(withSpacing(49, large)).toBeGreaterThan(15);
  });

  it('never turn into a solid bar, even with decades on a phone', () => {
    // Coca-Cola has paid 260 of them, and a phone has 300 pixels.
    for (const ratio of [1, 2, 3]) {
      const { context, scene } = draw(inDecades, { width: 300 * ratio, ratio });
      const positions = ticks(context, scene).map(([, x]) => x);
      expect(positions.length).toBeGreaterThan(50);
      for (let i = 1; i < positions.length; i++) {
        expect(positions[i] - positions[i - 1]).toBeGreaterThanOrEqual(3 * ratio - 1);
      }
    }
  });

  it('look the same wherever someone is in the history, and only where they are', () => {
    // Nothing was paid for a while in between.
    const events = inDecades.events.filter(({ index }) => index < 4_000 || index > 8_000);
    for (const from of [0, 3_000, 5_000, 7_500]) {
      const { context, scene } = draw({ ...inDecades, events }, { view: { from, to: from + 4_000 } });
      expect(letters(context)).toEqual([]);
      const inside = events.filter(({ index }) => index >= from && index < from + 4_000);
      // One more can stick out at each edge.
      const spare = ticks(context, scene).length - inside.length;
      expect(spare === 0 || spare === 1 || spare === 2).toBe(true);
    }
    const { context } = draw(inYear, { view: { from: 20, to: 60 } });
    expect(letters(context)).toEqual([]);
  });

  it('leave everything else as it is', () => {
    const texts = (data: ChartData) => draw(data).context.texts();
    expect(texts(year).filter((text) => !texts(inYear).includes(text))).toEqual([]);
  });

  describe('under the crosshair', () => {
    const point = (index: number, data: ChartData = inYear, input: Partial<SceneInput> = {}) => {
      const scene = sceneOf(data, input);
      const context = new FakeContext({ width: scene.width, height: scene.height });
      drawCursor(context as unknown as CanvasRenderingContext2D, scene, { index, y: 50 });
      return { context, scene };
    };

    it('are explained right above their mark', () => {
      const { context, scene } = point(73);
      const label = context.drawn.find(({ text }) => text === 'Dividend 0.26 USD')!;
      expect(label.x).toBeCloseTo(xOf(scene, 73));
      expect(label.y).toBeLessThan(scene.eventY! - 15);
      expect(label.y).toBeGreaterThan(scene.eventY! - 30);
      expect(point(150).context.texts()).toContain('Split 4:1');
    });

    it('get their letter back when they were only a line', () => {
      expect(letters(point(73, inDecades).context).map(({ text }) => text)).toEqual(['D']);
    });

    it('keep their text inside of the chart', () => {
      for (const index of [10, 260]) {
        const { context, scene } = point(index, inYear, { view: { from: 9, to: 262 } });
        const label = context.drawn.find(({ text }) => text === 'Dividend 0.26 USD')!;
        const half = context.measureText(label.text).width / 2;
        expect(label.x - half).toBeGreaterThan(0);
        expect(label.x + half).toBeLessThan(scene.plotWidth);
      }
    });

    it('say nothing on any other day, and nothing when they are out of sight', () => {
      expect(point(74).context.texts().join()).not.toContain('Dividend');
      const { context } = point(10, inYear, { view: { from: 100, to: 200 } });
      expect(context.texts().join()).not.toContain('Dividend');
    });
  });
});

describe('comparing stocks', () => {
  const [MAIN, FIRST, SECOND] = COLORS.lines.map(({ color }) => color);
  const falling = year.time.length;
  const compared = [
    comparedLine('MSFT', year.bars.close.map((_, i) => 400 - i)),
    comparedLine('GOOG', year.bars.close.map((_, i) => (i < 200 ? NaN : 7)), { color: 2 }),
  ];
  const chart = chartData(year.bars, { compared });
  const labels = (context: FakeContext) => context.drawn.filter(({ kind, x }) => kind === 'text' && x > WIDTH - AXIS);

  it('draws a line for each, all from the same point on, and the main one on top', () => {
    const { context, scene } = draw(chart);
    const strokes = context.drawn.filter(({ kind }) => kind === 'stroke');
    expect(strokes.map(({ color }) => color)).toEqual([SECOND, FIRST, MAIN]);
    const [, first, main] = strokes.map(({ steps }) => steps);
    expect(main[0][2]).toBeCloseTo(yOf(scene, 0));
    expect(first[0][2]).toBeCloseTo(yOf(scene, 0));
    // From 400 down to 400 minus one per day.
    const last = first[first.length - 1];
    expect(last[2]).toBeCloseTo(yOf(scene, (-100 * (falling - 1)) / 400));
  });

  it('begins the line of a younger stock on its first day', () => {
    const { context, scene } = draw(chart);
    const line = context.find('stroke', SECOND)!.steps;
    expect(line[0][1]).toBeCloseTo(xOf(scene, 200));
    expect(line).toHaveLength(falling - 200);
  });

  it('fills nothing below the lines', () => {
    expect(draw(chart).context.find('fill', COLORS.area)).toBeUndefined();
  });

  it('writes percentages on the axis, and the names where the lines end', () => {
    const { context } = draw(chart);
    const texts = labels(context).map(({ text }) => text);
    expect(texts).toEqual(expect.arrayContaining(['AAPL', 'MSFT', 'GOOG', '100%', '-50%']));
    expect(texts.filter((text) => !/^(-?\d+%|[A-Z]+)$/.test(text))).toEqual([]);
  });

  it.each([1, 2])('writes no name over another one, even if all lines end at the same place (text × %d)', (textScale) => {
    const same = [1, 2, 3].map((color) => comparedLine(`SAME${color}`, year.bars.close, { color }));
    const theme = { ...COLORS, textScale };
    const { context, scene } = draw(chartData(year.bars, { compared: same }), { theme });
    const heights = labels(context).map(({ y }) => y).sort((a, b) => a - b);
    for (let i = 1; i < heights.length; i++) {
      expect(heights[i] - heights[i - 1]).toBeGreaterThan(14 * textScale);
    }
    expect(heights[0]).toBeGreaterThanOrEqual(9);
    expect(heights.at(-1)).toBeLessThanOrEqual(scene.priceBottom);
  });

  it('keeps the names while an older part is on screen', () => {
    const { context } = draw(chart, { view: { from: 0, to: 100 } });
    const texts = labels(context).map(({ text }) => text);
    expect(texts).toContain('MSFT');
    // Not traded in this part.
    expect(texts).not.toContain('GOOG');
    expect(context.find('stroke', SECOND)).toBeUndefined();
  });
});

describe('candles', () => {
  const [monday, ...rest] = weekdays('2026-12-14', '2026-12-23');
  const bars = barsAt([monday, ...rest], (i) =>
    i === 0
      ? { open: 100, close: 110, high: 115, low: 95, volume: 1 }
      : { open: 110, close: 100, high: 112, low: 99, volume: 1 },
  );

  it('are hollow when the price rose and solid when it fell', () => {
    const { context } = draw(chartData(bars), { style: 'candles' });
    const up = context.find('fill', COLORS.up)!.steps;
    const down = context.find('fill', COLORS.down)!.steps;
    // Upper wick, body, hole in the body, lower wick.
    expect(up).toHaveLength(4);
    const [, body, hole] = up;
    expect(hole[1]).toBeGreaterThan(body[1]);
    expect(hole[3]).toBeLessThan(body[3]);
    // Upper wick, body, lower wick for each of the others.
    expect(down).toHaveLength(3 * rest.length);
  });

  it('put the wick in the middle of the body', () => {
    for (const ratio of [1, 1.5, 2, 3]) {
      const { context } = draw(chartData(bars), { style: 'candles', ratio });
      const [wick, body] = context.find('fill', COLORS.down)!.steps;
      expect(wick[1] + wick[3] / 2).toBe(body[1] + body[3] / 2);
    }
  });

  it('start and end on whole pixels', () => {
    const { context } = draw(year, { style: 'candles', view: { from: 10.3, to: 77.7 } });
    for (const color of [COLORS.up, COLORS.down]) {
      for (const [, ...values] of context.find('fill', color)?.steps ?? []) {
        for (const value of values) expect(Number.isInteger(value)).toBe(true);
      }
    }
  });

  it('merge into wider ones when there are too many, and keep the extremes', () => {
    const { context, scene } = draw(decades, { style: 'candles' });
    const steps = [COLORS.up, COLORS.down].flatMap((color) => context.find('fill', color)!.steps);
    expect(steps.length).toBeLessThan(4 * (WIDTH / 4));
    const top = Math.min(...steps.map(([, , y]) => y));
    expect(top).toBe(Math.round(yOf(scene, Math.max(...decades.bars.high))));
  });
});

describe('drawCursor', () => {
  function cursorOn(data: ChartData, cursor: Cursor | null, input: Partial<SceneInput> = {}) {
    const scene = sceneOf(data, input);
    const context = new FakeContext({ width: scene.width, height: scene.height });
    drawCursor(context as unknown as CanvasRenderingContext2D, scene, cursor);
    return { context, scene };
  }

  it('names the day and the price at the height of the pointer', () => {
    const { context } = cursorOn(year, { index: 20, y: 100 });
    expect(context.texts()).toContain('Jan 20, 2026');
    expect(context.texts().some((text) => /^\d+\.\d\d$/.test(text))).toBe(true);
  });

  it.each([1, 1.5, 2])('puts tags behind text that is %d times as large', (textScale) => {
    const theme = { ...COLORS, textScale };
    const { context, scene } = cursorOn(year, { index: 20, y: 100 }, { theme });
    const tags = context.drawn.filter(({ kind, color }) => kind === 'fill' && color === 'ink');
    expect(tags).toHaveLength(2);
    for (const { steps } of tags) expect(steps[0].at(-1)).toBe(18 * textScale);
    const [, , top, , height] = tags[1].steps[0];
    expect(top).toBeGreaterThan(scene.strengthBottom);
    expect(Number(top) + Number(height)).toBeLessThan(scene.height);
  });

  it('names the time on an intraday chart', () => {
    const day = chartData(barsAt([at('2026-12-23 09:30'), at('2026-12-23 09:31')]), { intraday: true });
    expect(cursorOn(day, { index: 1, y: null }).context.texts()).toContain('Dec 23, 9:31 AM');
  });

  it('sits on the closing price when it was moved with the keyboard', () => {
    expect(cursorOn(year, { index: 20, y: null }).context.texts()).toContain('120.00');
  });

  it('keeps its label inside the chart', () => {
    for (const index of [0, year.time.length - 1]) {
      const { context } = cursorOn(year, { index, y: 10 });
      const [, x, , width] = context.drawn.findLast(({ kind }) => kind === 'fill')!.steps[0];
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(WIDTH - AXIS);
    }
  });

  it('puts a dot on every line that has a price on that day', () => {
    const young = year.bars.close.map((price, i) => (i < 50 ? NaN : price * 2));
    const compared = [comparedLine('MSFT', year.bars.close), comparedLine('NEW', young, { color: 2 })];
    const dots = (index: number) => {
      const { context } = cursorOn(chartData(year.bars, { compared }), { index, y: 100 });
      expect(context.texts().some((text) => /^-?\d+\.\d+%$/.test(text))).toBe(true);
      return context.drawn
        .filter(({ kind, steps }) => kind === 'fill' && steps[0]?.[0] === 'arc')
        .map(({ color }) => color);
    };
    expect(dots(20)).toEqual(['line 1', 'accent']);
    expect(dots(60)).toEqual(['line 2', 'line 1', 'accent']);
  });

  it('follows the averages, and reads the pane it is in', () => {
    const chart = withIndicators(year, new Set(['ma50', 'rsi']));
    const dotsOf = (context: FakeContext) =>
      context.drawn.filter(({ kind, steps }) => kind === 'fill' && steps[0]?.[0] === 'arc').map(({ color }) => color);
    const { strengthTop, strengthBottom, volumeTop } = sceneOf(chart);
    const middle = (strengthTop + strengthBottom) / 2;
    const { context } = cursorOn(chart, { index: 100, y: middle });
    expect(dotsOf(context)).toEqual(['line 1', 'accent', 'accent']);
    expect(context.texts()).toContain('50.0');
    // The candles have no dot, but the average has.
    expect(dotsOf(cursorOn(chart, { index: 100, y: 50 }, { style: 'candles' }).context)).toEqual(['line 1', 'accent']);
    // Between the panes, there is nothing to read but the day.
    expect(cursorOn(chart, { index: 100, y: volumeTop + 5 }).context.texts()).toHaveLength(1);
  });

  it('is cleared when there is no cursor', () => {
    expect(cursorOn(year, null).context.drawn).toEqual([]);
  });
});

describe('drawHistory', () => {
  const strip = (data: ChartData, isLog: boolean) => {
    const context = new FakeContext({ width: 600, height: 40 });
    drawHistory(context as unknown as CanvasRenderingContext2D, {
      data,
      isLog,
      theme: COLORS,
      ratio: 1,
      width: 600,
      height: 40,
    });
    return context.find('stroke', COLORS.accent)!.steps;
  };

  it('has the scale of the chart above it', () => {
    const growing = chartData(barsAt(weekdays('2020-01-01', '2026-12-23'), (i) => ({ close: 1.01 ** i })));
    const middle = (isLog: boolean) => {
      const line = strip(growing, isLog);
      return line[Math.floor(line.length / 2)][2];
    };
    expect(middle(false)).toBeGreaterThan(36);
    expect(middle(true)).toBeCloseTo(20, 0);
  });

  it('puts prices without a logarithm at the bottom', () => {
    const oil = barsAt(weekdays('2020-01-01', '2020-06-30'), (i) => ({ close: i === 70 ? -37.63 : 20 + i }));
    const heights = strip(chartData(oil), true).map(([, , y]) => y);
    expect(heights.every(Number.isFinite)).toBe(true);
    expect(heights[70]).toBeCloseTo(37);
    expect(heights[0]).toBeCloseTo(37);
  });

  it('fits everything into the strip', () => {
    const line = strip(decades, false);
    expect(line.length).toBeLessThanOrEqual(2 * 600 + 2);
    for (const [, x, y] of line) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(600);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(40);
    }
  });
});
