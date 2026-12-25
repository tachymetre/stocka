import type { ChartData, ChartStyle } from './chart-data';
import { startingPrice } from './summary';
import type { Theme } from './theme';
import { visibleBars } from './viewport';
import type { Viewport } from './viewport';

/** Heights in CSS pixels. */
const TIME_AXIS_HEIGHT = 26;
const PANE_GAP = 10;
/** The chart gets higher by this and the gap when it shows the relative strength. */
const STRENGTH_HEIGHT = 84;
/** Share of the height that the volume bars get. */
const VOLUME_SHARE = 0.17;
/** Room above the highest and below the lowest price, as a share of the visible range. */
const PRICE_MARGIN = 0.06;

export interface SceneInput {
  readonly data: ChartData;
  readonly view: Viewport;
  readonly style: ChartStyle;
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
  /** Whether the axis shows percentages, to compare stocks that cost different amounts. */
  readonly inPercent: boolean;
  readonly lines: readonly PlotLine[];
  readonly plotWidth: number;
  readonly barWidth: number;
  readonly priceBottom: number;
  readonly volumeTop: number;
  readonly volumeBottom: number;
  /** The last pane. The time axis is below it. */
  readonly strengthTop: number;
  readonly strengthBottom: number;
  /** Values at the bottom and the top of the price pane: prices, or percentages. */
  readonly low: number;
  readonly high: number;
  readonly maxVolume: number;
}

export function createScene(input: SceneInput): Scene {
  const { data, view, ratio, width, height, axisWidth } = input;
  const { bars } = data;
  const inPercent = data.compared.length > 0;
  const style = inPercent ? 'line' : input.style;
  const lines = inPercent ? percentLines(data, view) : priceLines(data);
  const { first, end } = visibleBars(view, bars.close.length);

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
      if (lows[i] < lowest) lowest = lows[i];
    }
    high = Math.max(high, highest * factor + shift);
    low = Math.min(low, lowest * factor + shift);
  }
  let maxVolume = 0;
  if (!inPercent) {
    for (let i = first; i < end; i++) if (bars.volume[i] > maxVolume) maxVolume = bars.volume[i];
  }
  const baseline = inPercent ? 0 : data.reference;
  if (baseline !== null) {
    high = Math.max(high, baseline);
    low = Math.min(low, baseline);
  }
  if (high < low) [low, high] = [0, 1];
  // Nothing trades below zero or loses more than everything, so do not leave room for it.
  const floor = inPercent ? -100 : 0;
  // A price that never moved still needs a scale around it. Its averages have rounding errors.
  const size = Math.abs(high - floor);
  const hasMoved = high - low > size * 1e-9;
  const margin = hasMoved ? (high - low) * PRICE_MARGIN : size * 0.01 || 1;

  const gap = Math.round(PANE_GAP * ratio);
  const strengthBottom = height - Math.round(TIME_AXIS_HEIGHT * ratio);
  const strengthTop = strengthBottom - (data.strength ? Math.round(STRENGTH_HEIGHT * ratio) : 0);
  const volumeBottom = data.strength ? strengthTop - gap : strengthBottom;
  const volumeHeight = maxVolume > 0 ? Math.round(volumeBottom * VOLUME_SHARE) : 0;
  const volumeTop = volumeBottom - volumeHeight;
  const plotWidth = width - axisWidth;
  return {
    ...input,
    style,
    inPercent,
    lines,
    plotWidth,
    barWidth: plotWidth / (view.to - view.from),
    priceBottom: volumeHeight > 0 ? volumeTop - gap : volumeBottom,
    volumeTop,
    volumeBottom,
    strengthTop,
    strengthBottom,
    low: low >= floor ? Math.max(floor, low - margin) : low - margin,
    high: high + margin,
    maxVolume,
  };
}

function priceLines({ symbol, bars, averages }: ChartData): PlotLine[] {
  const main = { symbol, color: 0, close: bars.close };
  return [main, ...averages].map((line) => ({ ...line, factor: 1, shift: 0 }));
}

/** Every stock starts at zero on the left edge of the chart. */
function percentLines(data: ChartData, view: Viewport): PlotLine[] {
  const main = { symbol: data.symbol, color: 0, close: data.bars.close, reference: data.reference };
  return [main, ...data.compared].flatMap(({ symbol, color, close, reference }) => {
    const start = close && startingPrice(close, view, reference);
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

export function yOf(scene: Scene, value: number): number {
  return ((scene.high - value) / (scene.high - scene.low)) * scene.priceBottom;
}

export function valueAt(scene: Scene, y: number): number {
  return scene.high - (y / scene.priceBottom) * (scene.high - scene.low);
}
