import {
  changeColorScheme,
  changeResolution,
  contextOf,
  installFakeCanvas,
  resizeTo,
} from '../../testing/fake-canvas';
import {
  barsAt,
  chartData,
  comparedLine,
  tradingMinutes,
  weekdays,
} from '../../testing/sample-bars';
import { ChartEngine } from './chart-engine';
import type { ChartData } from './chart-data';
import { fitViewport } from './viewport';
import type { Viewport } from './viewport';

const year = chartData(barsAt(weekdays('2026-01-01', '2026-12-23')));
const COUNT = year.time.length;

let host: HTMLElement;
let strip: HTMLElement;
let engine: ChartEngine;
let frames: FrameRequestCallback[];
let views: Viewport[];
let cursors: (number | null)[];
let timings: number[];

beforeEach(() => {
  installFakeCanvas();
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void delete frames[id - 1]);
  vi.stubGlobal('devicePixelRatio', 1);
  views = [];
  cursors = [];
  timings = [];
  start();
});

function start(): void {
  host = document.createElement('div');
  strip = document.createElement('div');
  document.body.replaceChildren(host, strip);
  engine = new ChartEngine(host, strip, {
    viewChanged: (view) => views.push(view),
    cursorChanged: (index) => cursors.push(index),
    drawn: (milliseconds) => timings.push(milliseconds),
  });
  resizeTo(800, 400);
}

afterEach(() => engine.destroy());

const plot = () => contextOf(host.children[0]);
const overlay = () => contextOf(host.children[1]);
const view = () => views[views.length - 1];
const cursor = () => cursors[cursors.length - 1];

/** Runs everything that waits for the next animation frame. */
function nextFrame(): number {
  const due = frames.filter(Boolean);
  frames = [];
  for (const callback of due) callback(0);
  return due.length;
}

function show(data: ChartData, from = 0): void {
  engine.setData(data, fitViewport(from, data.time.length, data.time.length));
}

const wheel = (deltaY: number, clientX = 400) =>
  host.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX, cancelable: true }));
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, cancelable: true, ...init });
  host.dispatchEvent(event);
  nextFrame();
  return event;
};
const hover = (clientX: number, clientY = 100) =>
  host.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }));

describe('drawing', () => {
  it('shows new data right away, without waiting for a frame', () => {
    const before = plot().repaints;
    show(year);
    expect(plot().repaints).toBe(before + 1);
    expect(plot().texts()).toContain(`${99 + COUNT}.00`);
    expect(view()).toEqual({ from: 0, to: COUNT });
    expect(nextFrame()).toBe(0);
  });

  it('waits for its size when the data comes first', () => {
    const early = new ChartEngine(host, strip, {
      viewChanged() {},
      cursorChanged() {},
      drawn: (milliseconds) => timings.push(milliseconds),
    });
    early.setData(year, { from: 0, to: COUNT });
    expect(timings).toEqual([]);
    resizeTo(640, 300);
    expect(timings).toHaveLength(1);
    early.destroy();
  });

  it('draws once per frame, however many events arrive', () => {
    show(year);
    const before = plot().repaints;
    for (let i = 0; i < 25; i++) wheel(-20);
    expect(plot().repaints).toBe(before);
    expect(nextFrame()).toBe(1);
    expect(plot().repaints).toBe(before + 1);
    expect(views).toHaveLength(2);
  });

  it('does not redraw the chart to move the crosshair', () => {
    show(year);
    const before = [plot().repaints, overlay().repaints];
    hover(300);
    nextFrame();
    expect(plot().repaints).toBe(before[0]);
    expect(overlay().repaints).toBe(before[1] + 1);
  });

  it('is sharp on a high-resolution screen', () => {
    show(year);
    vi.stubGlobal('devicePixelRatio', 2);
    resizeTo(500, 300);
    const canvas = host.children[0] as HTMLCanvasElement;
    expect([canvas.width, canvas.height]).toEqual([1_000, 600]);
  });

  it('is drawn again at once when the window moves to a screen with another resolution', () => {
    show(year);
    const history = contextOf(strip.children[0]);
    for (const ratio of [2, 3, 1.5]) {
      const before = [plot().repaints, history.repaints];
      changeResolution(ratio);
      expect((host.children[0] as HTMLCanvasElement).width).toBe(800 * ratio);
      expect((strip.children[0] as HTMLCanvasElement).width).toBe(800 * ratio);
      expect(plot().repaints).toBeGreaterThan(before[0]);
      expect(history.repaints).toBeGreaterThan(before[1]);
    }
  });

  it('makes room for labels in the text size that is set in the browser', () => {
    /** Between the start of the labels and the edge, without the gap in front of it. */
    const roomForLabels = () => {
      show(year);
      const prices = plot().drawn.filter(({ kind, text }) => kind === 'text' && /\.\d\d$/.test(text));
      return 800 - 8 - Math.min(...prices.map(({ x }) => x));
    };
    const usual = roomForLabels();
    expect(usual).toBeGreaterThan(20);
    engine.destroy();
    document.documentElement.style.fontSize = '32px';
    start();
    expect(roomForLabels()).toBe(2 * usual);
    expect(plot().font).toMatch(/^22px /);
  });

  it('follows a change of the colour scheme', () => {
    show(year);
    host.style.setProperty('--line-0', 'rgb(1, 2, 3)');
    changeColorScheme();
    expect(plot().find('stroke', 'rgb(1, 2, 3)')).toBeDefined();
  });

  it('switches to candles', () => {
    host.style.setProperty('--candle-up', 'green');
    changeColorScheme();
    show(year);
    engine.setStyle('candles');
    nextFrame();
    expect(plot().find('fill', 'green')).toBeDefined();
    engine.setStyle('candles');
    expect(nextFrame()).toBe(0);
  });

  it('switches to a logarithmic scale at once, in the strip as well, and stays where it is', () => {
    const growth = chartData(barsAt(weekdays('2026-01-01', '2026-12-23'), (i) => ({ close: 1.02 ** i })));
    engine.setData(growth, { from: 50, to: 150 });
    hover(300);
    nextFrame();
    const label = overlay().texts().at(-1);
    const middleOf = (canvas: ReturnType<typeof plot>) => {
      const { steps } = canvas.drawn.findLast(({ kind }) => kind === 'stroke')!;
      const [first, middle, last] = [0, 0.5, 1].map((part) => steps[Math.round(part * (steps.length - 1))][2]);
      return (first - middle) / (first - last);
    };
    const stripCanvas = () => contextOf(strip.children[0]);
    const before = [plot().repaints, stripCanvas().repaints];
    expect([middleOf(plot()), middleOf(stripCanvas())].every((part) => part < 0.3)).toBe(true);

    engine.setLog(true);
    expect([plot().repaints, stripCanvas().repaints]).toEqual(before.map((count) => count + 1));
    // Halfway in time is halfway up, because the growth is steady.
    expect(middleOf(plot())).toBeCloseTo(0.5, 1);
    expect(middleOf(stripCanvas())).toBeCloseTo(0.5, 1);
    expect(view()).toEqual({ from: 50, to: 150 });
    expect(overlay().texts().at(-1)).toBe(label);

    engine.setLog(true);
    expect(plot().repaints).toBe(before[0] + 1);
    engine.setLog(false);
    expect(middleOf(plot())).toBeLessThan(0.3);
  });

  it('draws nothing while it is hidden', () => {
    resizeTo(0, 0);
    show(year);
    expect(timings).toEqual([]);
    expect(() => {
      hover(10);
      wheel(-100);
      engine.zoomIn();
      nextFrame();
    }).not.toThrow();
  });
});

describe('zooming and panning', () => {
  it('zooms with the wheel and stops at the full history', () => {
    show(year);
    wheel(-300, 0);
    nextFrame();
    expect(view().from).toBe(0);
    expect(view().to).toBeLessThan(COUNT);
    wheel(5_000);
    nextFrame();
    expect(view()).toEqual({ from: 0, to: COUNT });
    wheel(100);
    expect(nextFrame()).toBe(0);
  });

  it('keeps the newest bar in place when zooming with the buttons', () => {
    show(year);
    engine.zoomIn();
    nextFrame();
    expect(view().to).toBe(COUNT);
    engine.zoomOut();
    nextFrame();
    expect(view()).toEqual({ from: 0, to: COUNT });
  });

  it('zooms around the middle when the newest bar is out of sight', () => {
    engine.setData(year, { from: 50, to: 150 });
    engine.zoomIn();
    nextFrame();
    expect(view().from + view().to).toBeCloseTo(200);
  });

  it('drags the content with the pointer', () => {
    engine.setData(year, { from: 100, to: 200 });
    host.dispatchEvent(new PointerEvent('pointerdown', { clientX: 300, pointerId: 1 }));
    host.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, pointerId: 1 }));
    nextFrame();
    expect(view().from).toBeLessThan(100);
    expect(view().to - view().from).toBe(100);
  });

  it('goes back to the time frame on a double click', () => {
    engine.setData(year, { from: 100, to: 200 });
    engine.zoomIn();
    nextFrame();
    host.dispatchEvent(new MouseEvent('dblclick'));
    nextFrame();
    expect(view()).toEqual({ from: 100, to: 200 });
  });

  it('follows the strip below', () => {
    engine.setData(year, { from: 100, to: 200 });
    strip.dispatchEvent(new PointerEvent('pointerdown', { clientX: 10, pointerId: 1 }));
    strip.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, pointerId: 1 }));
    nextFrame();
    expect(view().from).toBeCloseTo((10 / 800) * COUNT);
    expect(view().to).toBeCloseTo((200 / 800) * COUNT);
  });
});

describe('update', () => {
  const recent = chartData(barsAt(weekdays('2025-12-23', '2026-12-23')));
  const full = chartData(barsAt(weekdays('2006-12-22', '2026-12-23')));
  const added = full.time.length - recent.time.length;

  it('adds older bars without moving anything on screen', () => {
    engine.setData(recent, { from: 40, to: 140 });
    hover(300);
    nextFrame();
    const label = overlay().texts();
    const index = cursor()!;
    engine.update(full);
    expect(view()).toEqual({ from: 40 + added, to: 140 + added });
    expect(cursor()).toBe(index + added);
    expect(overlay().texts()[1]).toBe(label[1]);
  });

  it('does not change the width of the plot because of other digits', () => {
    const priced = (from: string, price: number) =>
      chartData(barsAt(weekdays(from, '2026-12-23'), (i) => ({ close: i === 0 ? price : 100 })));
    const width = () => {
      const [first, second] = plot().drawn.findLast(({ kind }) => kind === 'stroke')!.steps;
      return second[1] - first[1];
    };
    const count = recent.time.length;
    engine.setData(priced('2025-12-23', 111.11), { from: 0, to: count });
    const before = width();
    engine.update(priced('2006-12-22', 388.88));
    expect(width()).toBeCloseTo(before);
  });

  it('has room for the volume next to a price with a single digit', () => {
    show(chartData(barsAt(weekdays('2026-06-01', '2026-12-23'), () => ({ close: 7, volume: 6e8 })), { decimals: 0 }));
    const label = plot().drawn.find(({ text }) => text === '500M')!;
    expect(label.x + plot().measureText(label.text).width).toBeLessThan(800);
  });

  it('still resets to the time frame, and can now zoom out further', () => {
    engine.setData(recent, { from: 0, to: recent.time.length });
    engine.update(full);
    engine.zoomOut();
    nextFrame();
    expect(view().from).toBeLessThan(added);
    engine.reset();
    nextFrame();
    expect(view()).toEqual({ from: added, to: full.time.length });
  });

  it('moves on to a new bar only when the newest one was visible', () => {
    const before = chartData(barsAt(weekdays('2026-01-01', '2026-12-22')));
    engine.setData(before, { from: COUNT - 101, to: COUNT - 1 });
    engine.update(year);
    expect(view()).toEqual({ from: COUNT - 100, to: COUNT });

    engine.setData(before, { from: 50, to: 150 });
    engine.update(year);
    expect(view()).toEqual({ from: 50, to: 150 });
  });

  describe('on the next day', () => {
    const days = ['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'];
    const DAY = 78;
    const several = (from: number, to: number) => {
      const bars = barsAt(tradingMinutes(days.slice(from, to), 5));
      return chartData(bars, { intraday: true });
    };
    /** A day that began some minutes ago, with room for the rest of it. */
    const running = (day: string, minutes: number) => {
      const all = tradingMinutes([day], 1);
      const time = Float64Array.from(all);
      return chartData(barsAt(all.slice(0, minutes)), { time, intraday: true });
    };

    it('keeps the same hours on screen, although the oldest day is gone', () => {
      engine.setData(several(0, 3), { from: DAY + 10, to: DAY + 60 });
      hover(300);
      nextFrame();
      const [index, moment] = [cursor()!, overlay().texts().at(-1)];
      engine.update(several(1, 4));
      expect(view()).toEqual({ from: 10, to: 60 });
      expect(cursor()).toBe(index - DAY);
      expect(overlay().texts().at(-1)).toBe(moment);
    });

    it('moves on with the newest bar', () => {
      engine.setData(several(0, 3), { from: 2 * DAY, to: 3 * DAY });
      engine.update(several(1, 4));
      expect(view()).toEqual({ from: 2 * DAY, to: 3 * DAY });
    });

    it('begins again when the chart only has one, without a crosshair on a bar that is gone', () => {
      show(running('2026-12-22', 390));
      engine.zoomAt(0.25, 300);
      nextFrame();
      const { from, to } = view();
      hover(300);
      expect(cursor()).toBeGreaterThan(from);
      engine.update(running('2026-12-23', 2));
      expect(view().from).toBe(0);
      expect(view().to).toBeCloseTo(to - from);
      expect(cursor()).toBeNull();
      engine.reset();
      nextFrame();
      expect(view()).toEqual({ from: 0, to: 390 });
    });

    it('never points behind the newest bar, even if Yahoo takes one back', () => {
      show(running('2026-12-23', 60));
      hover(700);
      expect(cursor()).toBe(59);
      engine.update(running('2026-12-23', 58));
      expect(cursor()).toBe(57);
    });
  });

  it('starts from the beginning when there was nothing before', () => {
    engine.update(year);
    expect(view()).toEqual({ from: 0, to: COUNT });
  });

  describe('with another stock to compare', () => {
    const together = chartData(year.bars, {
      compared: [comparedLine('MSFT', year.bars.close.map((price) => 9 * price))],
    });
    /** Bars have the same width as long as the axis next to them does. */
    const barWidth = () => {
      const [first, second] = plot().drawn.findLast(({ kind }) => kind === 'stroke')!.steps;
      return second[1] - first[1];
    };

    it('stays where it is, and puts the crosshair back on the same day', () => {
      engine.setData(year, { from: 40, to: 140 });
      hover(300);
      nextFrame();
      const [index, day] = [cursor(), overlay().texts().at(-1)];
      const before = plot().repaints;
      engine.update(together);
      expect(plot().repaints).toBe(before + 1);
      expect(view()).toEqual({ from: 40, to: 140 });
      expect(cursor()).toBe(index);
      expect(overlay().texts().at(-1)).toBe(day);
      expect(plot().texts()).toContain('MSFT');
    });

    it('returns to candles when the last of them is gone', () => {
      host.style.setProperty('--candle-up', 'green');
      changeColorScheme();
      show(year);
      engine.setStyle('candles');
      nextFrame();
      engine.update(together);
      expect(plot().find('fill', 'green')).toBeUndefined();
      engine.update(year);
      expect(plot().find('fill', 'green')).toBeDefined();
    });

    it('never changes the width of the axis while zooming', () => {
      engine.setData(together, { from: 0, to: 100 });
      const width = barWidth();
      for (let i = 0; i < 5; i++) wheel(-120);
      nextFrame();
      const { from, to } = view();
      expect(to - from).toBeLessThan(50);
      expect(barWidth()).toBeCloseTo((width * 100) / (to - from));
    });

    it('makes room for long names', () => {
      const long = comparedLine('NIFTY_FIN_SERVICE.NS', year.bars.close);
      engine.setData(together, { from: 0, to: 100 });
      const width = barWidth();
      engine.update(chartData(year.bars, { compared: [long] }));
      expect(barWidth()).toBeLessThan(width);
    });
  });
});

describe('crosshair', () => {
  it('reports the bar under the pointer, once per bar', () => {
    show(year);
    cursors = [];
    hover(300, 100);
    hover(300, 120);
    expect(cursors).toHaveLength(1);
    host.dispatchEvent(new PointerEvent('pointerleave'));
    expect(cursor()).toBeNull();
  });

  it('answers with the latest bar in the empty hours of a running day', () => {
    const day = tradingMinutes(['2026-12-23'], 1);
    show(chartData(barsAt(day.slice(0, 60)), { time: Float64Array.from(day), intraday: true }));
    hover(700);
    expect(cursor()).toBe(59);
  });

  it('stays under the pointer when the chart moves below it', () => {
    engine.setData(year, { from: 100, to: 200 });
    hover(400);
    const before = cursor()!;
    const slide = (deltaX: number) =>
      host.dispatchEvent(new WheelEvent('wheel', { deltaX, clientX: 400, cancelable: true }));
    slide(-200);
    nextFrame();
    const moved = cursor()!;
    expect(moved).toBeLessThan(before - 10);
    hover(400);
    expect(cursor()).toBe(moved);
    // At the end of the history, zooming out cannot keep the same bar there.
    slide(10_000);
    wheel(400);
    nextFrame();
    const zoomed = cursor()!;
    hover(400);
    expect(cursor()).toBe(zoomed);
  });

  it('disappears when other data is shown', () => {
    show(year);
    hover(300);
    show(chartData(barsAt(weekdays('2026-06-01', '2026-12-23'))));
    expect(cursor()).toBeNull();
  });
});

describe('dividends and splits', () => {
  const events = [20, 83, 146, 209].map((index) => ({ index, dividend: 0.26, split: null }));
  const paying = chartData(year.bars, { events, canHaveEvents: true });
  /** Where the letter of an event is, from the left and from the top. */
  const letterAt = (position: number) => plot().drawn.filter(({ text }) => text === 'D')[position];
  const note = () => overlay().texts().find((text) => text.startsWith('Dividend'));

  it('catch the crosshair when someone points at them, or right next to them', () => {
    show(paying);
    const { x, y } = letterAt(1);
    hover(x + 9, y + 3);
    nextFrame();
    expect(cursor()).toBe(83);
    expect(note()).toBe('Dividend 0.26 USD');
    // With a finger, too, which has no hover.
    host.dispatchEvent(new PointerEvent('pointerdown', { clientX: letterAt(2).x - 9, clientY: y }));
    expect(cursor()).toBe(146);
  });

  it('leave the crosshair alone everywhere else', () => {
    show(paying);
    const { x, y } = letterAt(1);
    hover(x + 9, y - 60);
    expect(cursor()).toBe(86);
    hover(x + 30, y);
    nextFrame();
    expect(cursor()).toBe(93);
    expect(note()).toBeUndefined();
  });

  it('are where they are drawn, also after zooming and moving', () => {
    engine.setData(paying, { from: 60, to: 160 });
    wheel(-120, 300);
    nextFrame();
    const { x, y } = letterAt(0);
    hover(x, y);
    expect(cursor()).toBe(83);
  });

  it('are not looked for where they were before the chart moved', () => {
    engine.setData(paying, { from: 60, to: 160 });
    const { x, y } = letterAt(0);
    hover(x, y);
    expect(cursor()).toBe(83);
    const init = { deltaX: 200, clientX: x, clientY: y, cancelable: true };
    host.dispatchEvent(new WheelEvent('wheel', init));
    expect(cursor()).toBeGreaterThan(90);
  });

  it('can be reached one after the other with Shift and an arrow key', () => {
    const SHIFT = { shiftKey: true };
    show(paying);
    const jump = (key: string) => {
      press(key, SHIFT);
      return cursor();
    };
    // Begins with the newest one, like all other keys.
    expect([jump('ArrowLeft'), jump('ArrowLeft'), jump('ArrowRight')]).toEqual([209, 146, 209]);
    expect(note()).toBe('Dividend 0.26 USD');
    expect(jump('ArrowRight')).toBe(209);
    press('Home');
    expect([jump('ArrowRight'), jump('ArrowLeft')]).toEqual([20, 20]);
    expect(press('ArrowLeft', SHIFT).defaultPrevented).toBe(true);
    // Without Shift, it is one day as always.
    press('ArrowRight');
    expect(cursor()).toBe(21);
  });

  it('come into view when the keyboard leads to them', () => {
    engine.setData(paying, { from: 170, to: 200 });
    press('ArrowRight', { shiftKey: true });
    expect(cursor()).toBe(209);
    expect(view().to).toBeGreaterThanOrEqual(210);
    engine.setData(paying, { from: 170, to: 200 });
    press('ArrowLeft', { shiftKey: true });
    expect(cursor()).toBe(146);
    expect(view().from).toBeLessThanOrEqual(146);
  });

  it('do nothing in a chart without any', () => {
    show(year);
    press('ArrowLeft', { shiftKey: true });
    expect(cursor()).toBeNull();
  });
});

describe('keyboard', () => {
  it('starts at the newest visible bar and walks from there', () => {
    engine.setData(year, { from: 100, to: 200 });
    press('ArrowLeft');
    expect(cursor()).toBe(199);
    press('ArrowLeft');
    expect(cursor()).toBe(198);
    press('ArrowRight');
    expect(cursor()).toBe(199);
  });

  it('scrolls along when the crosshair would leave the screen', () => {
    engine.setData(year, { from: 100, to: 200 });
    press('ArrowRight');
    press('ArrowRight');
    expect(cursor()).toBe(200);
    expect(view()).toEqual({ from: 101, to: 201 });
    press('Home');
    expect(cursor()).toBe(0);
    expect(view()).toEqual({ from: 0, to: 100 });
    press('End');
    expect(cursor()).toBe(COUNT - 1);
    expect(view().to).toBe(COUNT);
  });

  it('takes bigger steps with Page Up and Page Down', () => {
    engine.setData(year, { from: 100, to: 200 });
    press('ArrowLeft');
    press('PageDown');
    expect(cursor()).toBe(189);
    press('PageUp');
    expect(cursor()).toBe(199);
  });

  it('zooms and resets', () => {
    show(year);
    press('+');
    expect(view().from).toBeGreaterThan(0);
    press('-');
    expect(view().from).toBe(0);
    press('=');
    press('0');
    expect(view()).toEqual({ from: 0, to: COUNT });
  });

  it('hides the crosshair with Escape and when the focus leaves', () => {
    show(year);
    press('ArrowLeft');
    press('Escape');
    expect(cursor()).toBeNull();
    press('ArrowLeft');
    host.dispatchEvent(new FocusEvent('blur'));
    expect(cursor()).toBeNull();
  });

  it('leaves all other keys to the browser', () => {
    show(year);
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    expect(press('Tab').defaultPrevented).toBe(false);
    expect(press('toString').defaultPrevented).toBe(false);
    expect(press('0', { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('does nothing without bars', () => {
    show(chartData(barsAt([])));
    expect(press('ArrowLeft').defaultPrevented).toBe(false);
  });
});

it('stops everything when it is destroyed', () => {
  show(year);
  wheel(-100);
  engine.destroy();
  expect(nextFrame()).toBe(0);
  const before = plot().repaints;
  wheel(-100);
  hover(10);
  resizeTo(300, 200);
  changeColorScheme();
  expect(nextFrame()).toBe(0);
  expect(plot().repaints).toBe(before);
});
