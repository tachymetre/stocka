import { formatBarTime, formatCompact, formatPrice } from '../shared/format';
import { bucketSize, decimate } from './decimate';
import { niceFloor, priceTicks } from './price-axis';
import { priceAt, xOf, yOf } from './scene';
import type { Scene } from './scene';
import type { TimeAxis } from './time-axis';

type Context = CanvasRenderingContext2D;

/** All sizes are CSS pixels and get multiplied by the ratio of the scene. */
const FONT_SIZE = 11;
const LINE_WIDTH = 1.75;
const LABEL_GAP = 8;
const MIN_CANDLE_WIDTH = 4;
const PRICE_TICK_GAP = 44;
const TIME_TICK_GAP = 64;
const TAG_HEIGHT = 18;

export interface Cursor {
  readonly index: number;
  /** Pointer height in device pixels; null when the cursor is moved with the keyboard. */
  readonly y: number | null;
}

/** Reused between frames, so that drawing allocates next to nothing. */
let visible = new Int32Array(4096);

export function setFont(context: Context, fontFamily: string, ratio: number): void {
  context.font = `${FONT_SIZE * ratio}px ${fontFamily}`;
}

export function drawPlot(context: Context, scene: Scene, axis: TimeAxis): void {
  const { theme, width, height, plotWidth, volumeTop, volumeBottom, ratio } = scene;
  const hasVolume = volumeTop < volumeBottom;
  context.fillStyle = theme.surface;
  context.fillRect(0, 0, width, height);
  setFont(context, theme.fontFamily, ratio);
  context.textBaseline = 'middle';

  drawGrid(context, scene, axis);

  context.save();
  context.beginPath();
  context.rect(0, 0, plotWidth, volumeBottom);
  context.clip();
  if (hasVolume) drawVolume(context, scene);
  if (scene.style === 'candles') drawCandles(context, scene);
  else drawLine(context, scene);
  drawReference(context, scene);
  context.restore();

  if (hasVolume) drawVolumeLabel(context, scene);
  drawLastPrice(context, scene);
}

function drawGrid(context: Context, scene: Scene, axis: TimeAxis): void {
  const { theme, ratio, plotWidth, priceBottom, volumeBottom, low, high, height } = scene;
  const line = Math.max(1, Math.floor(ratio));
  const labelX = plotWidth + LABEL_GAP * ratio;

  const prices = priceTicks(low, high, priceBottom / (PRICE_TICK_GAP * ratio));
  const times = axis.ticks(scene.view, scene.barWidth, TIME_TICK_GAP * ratio);

  context.fillStyle = theme.grid;
  for (const price of prices.values) {
    context.fillRect(0, Math.round(yOf(scene, price)), plotWidth, line);
  }
  for (const { index } of times) {
    context.fillRect(Math.round(xOf(scene, index)), 0, line, volumeBottom);
  }
  context.fillRect(0, volumeBottom, plotWidth, line);

  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  const lastPrice = visibleLastPrice(scene);
  const tagY = lastPrice === null ? -Infinity : yOf(scene, lastPrice);
  for (const price of prices.values) {
    const y = yOf(scene, price);
    // No half labels at the top edge or behind the tag with the latest price.
    if (y < FONT_SIZE * 0.6 * ratio || Math.abs(y - tagY) < TAG_HEIGHT * 0.8 * ratio) continue;
    context.fillText(formatPrice(price, prices.decimals), labelX, y);
  }
  context.textAlign = 'center';
  const labelY = (volumeBottom + height) / 2;
  for (const { index, label, major } of times) {
    const x = xOf(scene, index);
    if (x < 20 * ratio || x > plotWidth) continue;
    context.fillStyle = major ? theme.ink : theme.muted;
    context.fillText(label, x, labelY);
  }
}

function drawLine(context: Context, scene: Scene): void {
  const { theme, ratio, view, barWidth, priceBottom, high, low } = scene;
  const close = scene.data.bars.close;
  // One bar more on both sides, so that the line runs off the edges.
  const from = Math.max(0, Math.floor(view.from) - 1);
  const to = Math.min(close.length, Math.ceil(view.to) + 1);
  if (from >= to) return;
  if (visible.length < to - from) visible = new Int32Array(to - from);
  const count = decimate(close, from, to, bucketSize(barWidth, 1), visible);

  // Written out instead of calling xOf and yOf: this is the hot loop.
  const left = (0.5 - view.from) * barWidth;
  const pixelsPerUnit = priceBottom / (high - low);
  const line = new Path2D();
  for (let k = 0; k < count; k++) {
    const i = visible[k];
    line.lineTo(left + i * barWidth, (high - close[i]) * pixelsPerUnit);
  }
  const area = new Path2D(line);
  area.lineTo(left + visible[count - 1] * barWidth, priceBottom);
  area.lineTo(left + visible[0] * barWidth, priceBottom);

  context.fillStyle = theme.area;
  context.fill(area);
  context.strokeStyle = theme.accent;
  context.lineWidth = LINE_WIDTH * ratio;
  context.lineJoin = 'bevel';
  context.stroke(line);
}

/** Rising bars are hollow and falling ones solid, so that the colour is not the only difference. */
function drawCandles(context: Context, scene: Scene): void {
  const { theme, ratio, view, barWidth } = scene;
  const { open, high, low, close } = scene.data.bars;
  const size = bucketSize(barWidth, MIN_CANDLE_WIDTH * ratio);
  const line = Math.max(1, Math.round(ratio));
  // Same parity as the wick, which puts the wick exactly in the middle.
  const half = Math.max(1, Math.floor((size * barWidth * 0.7 - line) / 2));
  const bodyWidth = 2 * half + line;

  const up = new Path2D();
  const down = new Path2D();
  const end = Math.min(close.length, Math.ceil(view.to));
  for (let start = Math.floor(view.from / size) * size; start < end; start += size) {
    const stop = Math.min(close.length, start + size);
    let highest = high[start];
    let lowest = low[start];
    for (let i = start + 1; i < stop; i++) {
      if (high[i] > highest) highest = high[i];
      if (low[i] < lowest) lowest = low[i];
    }
    const first = open[start];
    const last = close[stop - 1];
    const rising = last >= first;
    const path = rising ? up : down;

    const wickX = Math.round(xOf(scene, start + (size - 1) / 2) - line / 2);
    const bodyX = wickX - half;
    const top = Math.round(yOf(scene, Math.max(first, last)));
    const bottom = Math.max(top + line, Math.round(yOf(scene, Math.min(first, last))));
    const wickTop = Math.round(yOf(scene, highest));
    const wickBottom = Math.round(yOf(scene, lowest));

    if (wickTop < top) path.rect(wickX, wickTop, line, top - wickTop);
    path.rect(bodyX, top, bodyWidth, bottom - top);
    if (rising && half > line && bottom - top > 2 * line) {
      // The even-odd rule turns a rectangle inside a rectangle into a hole.
      path.rect(bodyX + line, top + line, bodyWidth - 2 * line, bottom - top - 2 * line);
    }
    if (wickBottom > bottom) path.rect(wickX, bottom, line, wickBottom - bottom);
  }
  context.fillStyle = theme.up;
  context.fill(up, 'evenodd');
  context.fillStyle = theme.down;
  context.fill(down);
}

/**
 * A bar that stands for several days shows the busiest of them, not their sum:
 * the scale then means the same at every zoom level.
 */
function drawVolume(context: Context, scene: Scene): void {
  const { theme, ratio, view, barWidth, volumeTop, volumeBottom, maxVolume } = scene;
  const volume = scene.data.bars.volume;
  const size = bucketSize(barWidth, MIN_CANDLE_WIDTH * ratio);
  const slot = size * barWidth;
  const gap = Math.max(1, Math.round(Math.min(slot * 0.25, 2 * ratio)));
  const height = volumeBottom - volumeTop;

  context.fillStyle = theme.volume;
  context.beginPath();
  const end = Math.min(volume.length, Math.ceil(view.to));
  for (let start = Math.floor(view.from / size) * size; start < end; start += size) {
    const stop = Math.min(volume.length, start + size);
    let highest = 0;
    for (let i = start; i < stop; i++) if (volume[i] > highest) highest = volume[i];
    if (highest === 0) continue;
    const left = Math.round((start - view.from) * barWidth);
    const right = Math.round((start + size - view.from) * barWidth);
    const barHeight = Math.max(1, Math.round((highest / maxVolume) * height));
    context.rect(left, volumeBottom - barHeight, Math.max(1, right - left - gap), barHeight);
  }
  context.fill();
}

function drawVolumeLabel(context: Context, scene: Scene): void {
  const { theme, ratio, plotWidth, volumeTop, volumeBottom, maxVolume } = scene;
  const value = niceFloor(maxVolume);
  const y = volumeBottom - (value / maxVolume) * (volumeBottom - volumeTop);
  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  context.fillText(formatCompact(value), plotWidth + LABEL_GAP * ratio, y);
}

function drawReference(context: Context, scene: Scene): void {
  const { theme, ratio, plotWidth } = scene;
  const { reference, decimals } = scene.data;
  if (reference === null) return;
  const line = Math.max(1, Math.floor(ratio));
  const y = Math.round(yOf(scene, reference)) + line / 2;
  // Above the line, or below it when that would be outside.
  const labelY = y + (y > 2 * FONT_SIZE * ratio ? -1 : 1) * FONT_SIZE * ratio;
  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  context.fillText(`Previous close ${formatPrice(reference, decimals)}`, LABEL_GAP * ratio, labelY);
  context.strokeStyle = theme.muted;
  context.lineWidth = line;
  context.setLineDash([4 * ratio, 4 * ratio]);
  context.beginPath();
  context.moveTo(0, y);
  context.lineTo(plotWidth, y);
  context.stroke();
  context.setLineDash([]);
}

function visibleLastPrice({ data, view }: Scene): number | null {
  const last = data.bars.close.length - 1;
  return last >= 0 && last < view.to ? data.bars.close[last] : null;
}

function drawLastPrice(context: Context, scene: Scene): void {
  const { accent, surface } = scene.theme;
  const price = visibleLastPrice(scene);
  if (price !== null) drawPriceTag(context, scene, yOf(scene, price), price, accent, surface);
}

function drawPriceTag(
  context: Context,
  scene: Scene,
  y: number,
  price: number,
  background: string,
  color: string,
): void {
  const { ratio, plotWidth, width } = scene;
  const height = TAG_HEIGHT * ratio;
  context.fillStyle = background;
  context.beginPath();
  context.roundRect(plotWidth + 2 * ratio, y - height / 2, width - plotWidth - 2 * ratio, height, 3 * ratio);
  context.fill();
  context.fillStyle = color;
  context.textAlign = 'left';
  context.fillText(formatPrice(price, scene.data.decimals), plotWidth + LABEL_GAP * ratio, y);
}

/** The crosshair has a canvas of its own, so that moving it never redraws the chart. */
export function drawCursor(context: Context, scene: Scene, cursor: Cursor | null): void {
  const { theme, ratio, width, height, plotWidth, priceBottom, volumeBottom } = scene;
  context.clearRect(0, 0, width, height);
  if (!cursor) return;

  const { data } = scene;
  const close = data.bars.close[cursor.index];
  const line = Math.max(1, Math.floor(ratio));
  const x = xOf(scene, cursor.index);
  const y = cursor.y ?? yOf(scene, close);
  setFont(context, theme.fontFamily, ratio);
  context.textBaseline = 'middle';

  context.fillStyle = theme.muted;
  if (x >= 0 && x <= plotWidth) context.fillRect(Math.round(x - line / 2), 0, line, volumeBottom);
  if (y <= priceBottom) {
    context.fillRect(0, Math.round(y - line / 2), plotWidth, line);
    drawPriceTag(context, scene, y, priceAt(scene, y), theme.ink, theme.surface);
  }

  if (scene.style === 'line' && x >= 0 && x <= plotWidth) {
    context.beginPath();
    context.arc(x, yOf(scene, close), 4.5 * ratio, 0, 2 * Math.PI);
    context.fillStyle = theme.accent;
    context.fill();
    context.strokeStyle = theme.surface;
    context.lineWidth = 2 * ratio;
    context.stroke();
  }

  const label = formatBarTime(data.bars.time[cursor.index], data.intraday);
  const labelWidth = context.measureText(label).width + 2 * LABEL_GAP * ratio;
  const labelX = Math.min(Math.max(x - labelWidth / 2, 0), plotWidth - labelWidth);
  context.fillStyle = theme.ink;
  context.beginPath();
  context.roundRect(labelX, volumeBottom + 4 * ratio, labelWidth, TAG_HEIGHT * ratio, 3 * ratio);
  context.fill();
  context.fillStyle = theme.surface;
  context.textAlign = 'center';
  context.fillText(label, labelX + labelWidth / 2, volumeBottom + (4 + TAG_HEIGHT / 2) * ratio);
}

/** The whole history in a narrow strip. */
export function drawHistory(
  context: Context,
  scene: Pick<Scene, 'data' | 'theme' | 'ratio' | 'width' | 'height'>,
): void {
  const { data, theme, ratio, width, height } = scene;
  const close = data.bars.close;
  context.fillStyle = theme.surface;
  context.fillRect(0, 0, width, height);
  if (close.length === 0) return;

  const barWidth = width / data.time.length;
  if (visible.length < close.length) visible = new Int32Array(close.length);
  const count = decimate(close, 0, close.length, bucketSize(barWidth, 1), visible);
  let low = Infinity;
  let high = -Infinity;
  for (let k = 0; k < count; k++) {
    low = Math.min(low, close[visible[k]]);
    high = Math.max(high, close[visible[k]]);
  }
  const margin = 3 * ratio;
  const pixelsPerUnit = high > low ? (height - 2 * margin) / (high - low) : 0;

  const line = new Path2D();
  for (let k = 0; k < count; k++) {
    const i = visible[k];
    line.lineTo((i + 0.5) * barWidth, height - margin - (close[i] - low) * pixelsPerUnit);
  }
  const area = new Path2D(line);
  area.lineTo((visible[count - 1] + 0.5) * barWidth, height);
  area.lineTo(0.5 * barWidth, height);
  context.fillStyle = theme.area;
  context.fill(area);
  context.strokeStyle = theme.accent;
  context.lineWidth = ratio;
  context.lineJoin = 'bevel';
  context.stroke(line);
}
