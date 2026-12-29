import type { ChartData, ChartStyle } from './chart-data';
import { usualSpacing } from './events';
import type { BarEvent } from './events';
import { startingPrice } from './summary';
import type { Theme } from './theme';
import { visibleBars } from './viewport';
import type { Viewport } from './viewport';

/** Heights in CSS pixels. The first two grow with the text. */
const TIME_AXIS_HEIGHT = 26;
/** Dividends and splits get a row of their own, in addition to the gap that is there anyway. */
const EVENT_HEIGHT = 14;
const PANE_GAP = 10;
/** The chart gets higher by this and the gap when it shows the relative strength. */
const STRENGTH_HEIGHT = 84;
/** Share of the height that the volume bars get. */
const VOLUME_SHARE = 0.17;
/** Room above the highest and below the lowest price, as a share of the visible range. */
const PRICE_MARGIN = 0.06;
/** How close a pointer has to get to an event, in CSS pixels that grow with the text. */
const REACH = 12;

export interface SceneInput {
  readonly data: ChartData;
  readonly view: Viewport;
  readonly style: ChartStyle;
  /** Whether the same height is always the same change in percent, and not the same amount. */
  readonly isLog: boolean;
  readonly theme: Theme;
  /** Device pixels per CSS pixel. */
  readonly ratio: number;
  /** Size of the canvas in device pixels. */
  readonly width: number;
  readonly height: number;
  /** Width reserved for price labels, in device pixels. */
  readonly axisWidth: number;
}

/** The prices of one stock or an average of them, and how they turn into values on the axis. */
export interface PlotLine {
  readonly symbol: string;
  /** Position in the list of line colours. */
  readonly color: number;
  readonly close: Float64Array;
  /** The value of a price is `price * factor + shift`. */
  readonly factor: number;
  readonly shift: number;
}

/**
 * Where everything goes in one frame.
 *
 * All positions are device pixels. Lines and bars that start and end on whole
 * device pixels come out sharp and need no anti-aliasing.
 */
export interface Scene extends SceneInput {
  /** Like `ratio`, for text and everything that has to grow with it. */
  readonly textRatio: number;
  /** Whether the axis shows percentages, to compare stocks that cost different amounts. */
  readonly inPercent: boolean;
  readonly lines: readonly PlotLine[];
  readonly plotWidth: number;
  readonly barWidth: number;
  readonly priceBottom: number;
  /** The middle of the row with dividends and splits. Null when there cannot be any. */
  readonly eventY: number | null;
  /** Whether each dividend is a target of its own, and has room for a letter. */
  readonly hasLetters: boolean;
  readonly volumeTop: number;
  readonly volumeBottom: number;
  /** The last pane. The time axis is below it. */
  readonly strengthTop: number;
  readonly strengthBottom: number;
  /** Values at the bottom and the top of the price pane: prices, or percentages. */
  readonly low: number;
  readonly high: number;
  /** The least that a value can be: a price of 0, or a loss of 100%. */
  readonly floor: number;
  /** The value at the top, or its logarithm, and how many pixels there are for a difference of 1. */
  readonly top: number;
  readonly pixelsPerUnit: number;
  readonly maxVolume: number;
}

export function createScene(input: SceneInput): Scene {
  const { data, view, isLog, theme, ratio, width, height, axisWidth } = input;
  const { bars } = data;
  const inPercent = data.compared.length > 0;
  const style = inPercent ? 'line' : input.style;
  const lines = inPercent ? percentLines(data, view) : priceLines(data);
  const { first, end } = visibleBars(view, bars.close.length);
  const floor = inPercent ? -100 : 0;
  // Oil once cost less than nothing, and that has no logarithm.
  const least = isLog ? 0 : -Infinity;

  let high = -Infinity;
  let low = Infinity;
  for (const { close, factor, shift } of lines) {
    const isCandles = style === 'candles' && close === bars.close;
    const highs = isCandles ? bars.high : close;
    const lows = isCandles ? bars.low : close;
    let highest = -Infinity;
    let lowest = Infinity;
    for (let i = first; i < end; i++) {
      if (highs[i] > highest) highest = highs[i];
      if (lows[i] < lowest && lows[i] > least) lowest = lows[i];
    }
    high = Math.max(high, highest * factor + shift);
    low = Math.min(low, lowest * factor + shift);
  }
  let maxVolume = 0;
  if (!inPercent) {
    for (let i = first; i < end; i++) if (bars.volume[i] > maxVolume) maxVolume = bars.volume[i];
  }
  const baseline = inPercent ? 0 : data.reference;
  if (baseline !== null && baseline > floor + least) {
    high = Math.max(high, baseline);
    low = Math.min(low, baseline);
  }
  if (high < low) [low, high] = [1, 2];

  const toHeight = (value: number) => (isLog ? Math.log(value - floor) : value);
  const toValue = (height: number) => (isLog ? Math.exp(height) + floor : height);
  // A price that never moved still needs a scale around it. Its averages have rounding errors.
  const span = toHeight(high) - toHeight(low);
  const size = isLog ? 1 : Math.abs(high - floor);
  const margin = span > size * 1e-9 ? span * PRICE_MARGIN : size * 0.01 || 1;
  const top = toHeight(high) + margin;
  // There is nothing below the floor, so do not leave room for it.
  const bottom = Math.max(toHeight(low) - margin, low < floor ? -Infinity : toHeight(floor));

  const textRatio = ratio * theme.textScale;
  const gap = Math.round(PANE_GAP * ratio);
  const strengthBottom = height - Math.round(TIME_AXIS_HEIGHT * textRatio);
  const strengthTop = strengthBottom - (data.strength ? Math.round(STRENGTH_HEIGHT * ratio) : 0);
  const volumeBottom = data.strength ? strengthTop - gap : strengthBottom;
  const volumeHeight = maxVolume > 0 ? Math.round(volumeBottom * VOLUME_SHARE) : 0;
  const volumeTop = volumeBottom - volumeHeight;
  // Does not depend on the events, because the older ones arrive later than the first picture.
  const eventHeight = data.canHaveEvents ? 2 * Math.round((EVENT_HEIGHT * textRatio + gap) / 2) : 0;
  const priceBottom = volumeTop - (eventHeight || (volumeHeight > 0 ? gap : 0));
  const plotWidth = width - axisWidth;
  const barWidth = plotWidth / (view.to - view.from);
  return {
    ...input,
    textRatio,
    style,
    inPercent,
    lines,
    plotWidth,
    barWidth,
    priceBottom,
    eventY: data.canHaveEvents ? priceBottom + eventHeight / 2 : null,
    hasLetters: usualSpacing(data.events) * barWidth >= 2 * REACH * textRatio,
    volumeTop,
    volumeBottom,
    strengthTop,
    strengthBottom,
    low: toValue(bottom),
    high: toValue(top),
    floor,
    top,
    pixelsPerUnit: priceBottom / (top - bottom),
    maxVolume,
  };
}

function priceLines({ symbol, bars, averages }: ChartData): PlotLine[] {
  const main = { symbol, color: 0, close: bars.close };
  return [main, ...averages].map((line) => ({ ...line, factor: 1, shift: 0 }));
}

/** Every stock starts at zero: on the left edge, or with the close before the day or the year. */
function percentLines(data: ChartData, view: Viewport): PlotLine[] {
  const main = { symbol: data.symbol, color: 0, close: data.bars.close, reference: data.reference };
  return [main, ...data.compared].flatMap(({ symbol, color, close, reference }) => {
    const start = close && startingPrice(close, view, reference, data.yearStart);
    // A percentage of nothing, or of less, means nothing.
    return close && start && start > 0
      ? [{ symbol, color, close, factor: 100 / start, shift: -100 }]
      : [];
  });
}

/** What the axis shows for a bar. */
export function valueOf({ close, factor, shift }: PlotLine, index: number): number {
  return close[index] * factor + shift;
}

/** Centre of a bar. */
export function xOf(scene: Scene, index: number): number {
  return (index + 0.5 - scene.view.from) * scene.barWidth;
}

/** The same scene after the chart has moved sideways, but before it is drawn again. */
export function movedTo(scene: Scene, view: Viewport): Scene {
  return { ...scene, view, barWidth: scene.plotWidth / (view.to - view.from) };
}

/** What someone points at in the row with dividends and splits, in device pixels. */
export function eventAt(scene: Scene, x: number, y: number): BarEvent | null {
  const { data, eventY, textRatio } = scene;
  let reach = REACH * textRatio;
  if (eventY === null || Math.abs(y - eventY) > reach) return null;
  let closest: BarEvent | null = null;
  for (const event of data.events) {
    const distance = Math.abs(xOf(scene, event.index) - x);
    if (distance > reach) continue;
    closest = event;
    reach = distance;
  }
  return closest;
}

export function yOf({ isLog, floor, low, top, pixelsPerUnit }: Scene, value: number): number {
  // No place is low enough for what has no logarithm, so it goes to the bottom.
  const height = isLog ? Math.log(Math.max(value, low) - floor) : value;
  return (top - height) * pixelsPerUnit;
}

export function valueAt({ isLog, floor, top, pixelsPerUnit }: Scene, y: number): number {
  const height = top - y / pixelsPerUnit;
  return isLog ? Math.exp(height) + floor : height;
}
