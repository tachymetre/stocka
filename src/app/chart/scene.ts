import type { ChartData, ChartStyle } from './chart-data';
import type { Theme } from './theme';
import type { Viewport } from './viewport';

/** Heights in CSS pixels. */
const TIME_AXIS_HEIGHT = 26;
const PANE_GAP = 10;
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

/**
 * Where everything goes in one frame.
 *
 * All positions are device pixels. Lines and bars that start and end on whole
 * device pixels come out sharp and need no anti-aliasing.
 */
export interface Scene extends SceneInput {
  readonly plotWidth: number;
  readonly barWidth: number;
  readonly priceBottom: number;
  readonly volumeTop: number;
  readonly volumeBottom: number;
  /** Prices at the bottom and the top of the price pane. */
  readonly low: number;
  readonly high: number;
  readonly maxVolume: number;
}

export function createScene(input: SceneInput): Scene {
  const { data, view, style, ratio, width, height, axisWidth } = input;
  const { bars, reference } = data;
  const first = Math.max(0, Math.floor(view.from));
  const last = Math.min(bars.close.length, Math.ceil(view.to));
  const highs = style === 'candles' ? bars.high : bars.close;
  const lows = style === 'candles' ? bars.low : bars.close;

  let high = -Infinity;
  let low = Infinity;
  let maxVolume = 0;
  for (let i = first; i < last; i++) {
    if (highs[i] > high) high = highs[i];
    if (lows[i] < low) low = lows[i];
    if (bars.volume[i] > maxVolume) maxVolume = bars.volume[i];
  }
  if (reference !== null) {
    high = Math.max(high, reference);
    low = Math.min(low, reference);
  }
  if (high < low) [low, high] = [0, 1];
  // A price that never moved still needs a scale around it.
  const margin = (high - low) * PRICE_MARGIN || Math.abs(high) * 0.01 || 1;

  const plotHeight = height - Math.round(TIME_AXIS_HEIGHT * ratio);
  const volumeHeight = maxVolume > 0 ? Math.round(plotHeight * VOLUME_SHARE) : 0;
  const volumeTop = plotHeight - volumeHeight;
  const plotWidth = width - axisWidth;
  return {
    ...input,
    plotWidth,
    barWidth: plotWidth / (view.to - view.from),
    priceBottom: volumeHeight > 0 ? volumeTop - Math.round(PANE_GAP * ratio) : plotHeight,
    volumeTop,
    volumeBottom: plotHeight,
    // Nothing trades below zero, so do not leave room for it.
    low: low >= 0 ? Math.max(0, low - margin) : low - margin,
    high: high + margin,
    maxVolume,
  };
}

/** Centre of a bar. */
export function xOf(scene: Scene, index: number): number {
  return (index + 0.5 - scene.view.from) * scene.barWidth;
}

export function yOf(scene: Scene, price: number): number {
  return ((scene.high - price) / (scene.high - scene.low)) * scene.priceBottom;
}

export function priceAt(scene: Scene, y: number): number {
  return scene.high - (y / scene.priceBottom) * (scene.high - scene.low);
}
