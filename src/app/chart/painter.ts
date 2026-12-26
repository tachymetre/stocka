import { formatBarTime, formatCompact, formatPrice } from '../shared/format';
import { bucketSize, decimate } from './decimate';
import { describeEvent } from './events';
import type { BarEvent } from './events';
import { STRENGTH_NAME } from './indicators';
import { formatAxisPercent, spreadOut } from './labels';
import { logTicks, niceFloor, priceTicks } from './price-axis';
import { valueAt, valueOf, xOf, yOf } from './scene';
import type { PlotLine, Scene } from './scene';
import type { Theme } from './theme';
import type { TimeAxis } from './time-axis';
import { visibleBars } from './viewport';

type Context = CanvasRenderingContext2D;

/** All sizes are CSS pixels and get multiplied by the ratio of the scene. */
const LINE_WIDTH = 1.75;
const LABEL_GAP = 8;
const MIN_CANDLE_WIDTH = 4;
/** These get multiplied by the ratio for text. */
const FONT_SIZE = 11;
const PRICE_TICK_GAP = 44;
const TIME_TICK_GAP = 64;
const TAG_HEIGHT = 18;
/** The circle around the letter of a dividend or a split. */
const MARK_SIZE = 15;
/** What is left of a dividend when there is no room for all the letters. */
const TICK_HEIGHT = 8;
/** Closer together, they would turn into a solid bar. */
const TICK_GAP = 3;
/** Many traders call a stock oversold below the first, and overbought above the second. */
const STRENGTH_LEVELS = [30, 70];

export interface Cursor {
  readonly index: number;
  /** Pointer height in device pixels; null when the cursor is moved with the keyboard. */
  readonly y: number | null;
}

/** A label with a background on the price axis. */
interface Tag {
  readonly y: number;
  readonly text: string;
  /** Position in the list of line colours. */
  readonly color: number;
}

/** Reused between frames, so that drawing allocates next to nothing. */
let visible = new Int32Array(4096);

export function setFont(context: Context, { fontFamily, textScale }: Theme, ratio: number): void {
  context.font = `${FONT_SIZE * ratio * textScale}px ${fontFamily}`;
}

export function drawPlot(context: Context, scene: Scene, axis: TimeAxis): void {
  const { theme, width, height, plotWidth, volumeTop, volumeBottom, strengthBottom, ratio } = scene;
  const hasVolume = volumeTop < volumeBottom;
  context.fillStyle = theme.surface;
  context.fillRect(0, 0, width, height);
  setFont(context, theme, ratio);
  context.textBaseline = 'middle';

  const tags = tagsOf(scene);
  drawGrid(context, scene, axis, tags);

  context.save();
  context.beginPath();
  context.rect(0, 0, plotWidth, strengthBottom);
  context.clip();
  if (hasVolume) drawVolume(context, scene);
  if (scene.style === 'candles') drawCandles(context, scene);
  // The main stock comes last, on top of the others, unless it has been drawn already.
  for (const line of linesOf(scene).reverse()) drawLine(context, scene, line);
  drawReference(context, scene);
  drawEvents(context, scene);
  drawStrength(context, scene);
  context.restore();

  if (hasVolume) drawVolumeLabel(context, scene);
  if (scene.data.strength) drawStrengthLabels(context, scene);
  for (const { y, text, color } of tags) {
    drawTag(context, scene, y, text, theme.lines[color].color, theme.lines[color].text);
  }
}

/** Everything that is drawn as a line. Candles take the place of the first one. */
function linesOf({ style, lines }: Scene): PlotLine[] {
  return lines.slice(style === 'candles' ? 1 : 0);
}

/** The latest price, and the names of all other lines where they end. */
function tagsOf(scene: Scene): Tag[] {
  const { data, view, ratio, textRatio, priceBottom, inPercent, lines } = scene;
  const count = data.bars.close.length;
  const last = visibleBars(view, count).end - 1;
  const tags = lines
    .map((line) => {
      const isPrice = line.color === 0 && !inPercent;
      // In an older part of the history, the price at the edge is not the latest.
      const y = isPrice && last < count - 1 ? NaN : yOf(scene, valueOf(line, last));
      const text = isPrice ? formatPrice(line.close[last] ?? 0, data.decimals) : line.symbol;
      return { y, text, color: line.color };
    })
    .filter(({ y }) => !Number.isNaN(y))
    .sort((a, b) => a.y - b.y);
  const height = TAG_HEIGHT * textRatio;
  const places = spreadOut(tags.map(({ y }) => y), height + ratio, height / 2, priceBottom - height / 2);
  return tags.map((tag, i) => ({ ...tag, y: places[i] }));
}

function drawGrid(context: Context, scene: Scene, axis: TimeAxis, tags: readonly Tag[]): void {
  const { theme, ratio, textRatio, plotWidth, priceBottom, volumeBottom } = scene;
  const { isLog, low, high, floor, strengthBottom, height } = scene;
  const line = Math.max(1, Math.floor(ratio));
  const labelX = plotWidth + LABEL_GAP * ratio;

  const room = priceBottom / (PRICE_TICK_GAP * textRatio);
  const prices = isLog ? logTicks(low, high, room, floor) : priceTicks(low, high, room);
  const times = axis.ticks(scene.view, scene.barWidth, TIME_TICK_GAP * textRatio);

  context.fillStyle = theme.grid;
  for (const { value } of prices) {
    context.fillRect(0, Math.round(yOf(scene, value)), plotWidth, line);
  }
  for (const { index } of times) {
    context.fillRect(Math.round(xOf(scene, index)), 0, line, strengthBottom);
  }
  for (const bottom of [volumeBottom, strengthBottom]) context.fillRect(0, bottom, plotWidth, line);

  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  for (const { value, decimals } of prices) {
    const y = yOf(scene, value);
    // No half labels at the top edge or behind a tag.
    const isCovered = tags.some((tag) => Math.abs(y - tag.y) < TAG_HEIGHT * 0.8 * textRatio);
    if (y >= FONT_SIZE * 0.6 * textRatio && !isCovered) {
      context.fillText(formatValue(scene, value, decimals), labelX, y);
    }
  }
  context.textAlign = 'center';
  const labelY = (strengthBottom + height) / 2;
  for (const { index, label, major } of times) {
    const x = xOf(scene, index);
    if (x < 20 * textRatio || x > plotWidth) continue;
    context.fillStyle = major ? theme.ink : theme.muted;
    context.fillText(label, x, labelY);
  }
}

function formatValue({ inPercent }: Scene, value: number, decimals: number): string {
  return inPercent ? formatAxisPercent(value, decimals) : formatPrice(value, decimals);
}

function drawLine(context: Context, scene: Scene, { close, color, factor, shift }: PlotLine): void {
  const { theme, priceBottom } = scene;
  const line = trace(scene, close, (price) => yOf(scene, price * factor + shift));
  if (!line) return;

  if (color === 0 && !scene.inPercent) {
    const area = new Path2D(line.path);
    area.lineTo(line.right, priceBottom);
    area.lineTo(line.left, priceBottom);
    context.fillStyle = theme.area;
    context.fill(area);
  }
  strokeLine(context, scene, line.path, color);
}

/** The visible part of a line from its first to its last value, or null when it has none there. */
function trace(
  { view, barWidth }: Scene,
  values: Float64Array,
  toY: (value: number) => number,
): { path: Path2D; left: number; right: number } | null {
  // One bar more on both sides, so that the line runs off the edges.
  let from = Math.max(0, Math.floor(view.from) - 1);
  const to = Math.min(values.length, Math.ceil(view.to) + 1);
  // Younger stocks and averages start later.
  while (from < to && Number.isNaN(values[from])) from++;
  if (from >= to) return null;
  if (visible.length < to - from) visible = new Int32Array(to - from);
  const count = decimate(values, from, to, bucketSize(barWidth, 1), visible);

  const start = (0.5 - view.from) * barWidth;
  const path = new Path2D();
  for (let k = 0; k < count; k++) {
    const i = visible[k];
    path.lineTo(start + i * barWidth, toY(values[i]));
  }
  return {
    path,
    left: start + visible[0] * barWidth,
    right: start + visible[count - 1] * barWidth,
  };
}

function strokeLine(context: Context, { theme, ratio }: Scene, path: Path2D, color: number): void {
  context.strokeStyle = theme.lines[color].color;
  context.lineWidth = LINE_WIDTH * ratio;
  context.lineJoin = 'bevel';
  context.stroke(path);
}

function drawStrength(context: Context, scene: Scene): void {
  const { strength } = scene.data;
  if (!strength) return;
  for (const level of STRENGTH_LEVELS) drawDashes(context, scene, yOfStrength(scene, level));
  const line = trace(scene, strength, (value) => yOfStrength(scene, value));
  if (line) strokeLine(context, scene, line.path, 0);
}

function drawStrengthLabels(context: Context, scene: Scene): void {
  const { theme, ratio, textRatio, plotWidth, strengthTop } = scene;
  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  for (const level of STRENGTH_LEVELS) {
    context.fillText(String(level), plotWidth + LABEL_GAP * ratio, yOfStrength(scene, level));
  }
  context.fillText(STRENGTH_NAME, LABEL_GAP * ratio, strengthTop + FONT_SIZE * textRatio);
}

function yOfStrength({ strengthTop, strengthBottom }: Scene, value: number): number {
  return strengthBottom - (value / 100) * (strengthBottom - strengthTop);
}

/** Where the group of bars at the left edge begins, when so many of them are drawn as one. */
function firstGroup({ view, data: { anchor } }: Scene, size: number): number {
  return anchor + Math.floor((view.from - anchor) / size) * size;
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
  for (let start = firstGroup(scene, size); start < end; start += size) {
    const oldest = Math.max(0, start);
    const stop = Math.min(close.length, start + size);
    let highest = high[oldest];
    let lowest = low[oldest];
    for (let i = oldest + 1; i < stop; i++) {
      if (high[i] > highest) highest = high[i];
      if (low[i] < lowest) lowest = low[i];
    }
    const first = open[oldest];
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
  for (let start = firstGroup(scene, size); start < end; start += size) {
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

/**
 * Dividends come four times a year, so a few decades have no room for all their letters. Then
 * there is a fine line for each. Splits are rare, and always worth a letter.
 */
function drawEvents(context: Context, scene: Scene): void {
  const { data, theme, ratio, textRatio, plotWidth, eventY, hasLetters } = scene;
  if (eventY === null) return;
  const size = MARK_SIZE * textRatio;
  const line = Math.max(1, Math.round(ratio));
  const height = Math.round(TICK_HEIGHT * textRatio);

  const marks: BarEvent[] = [];
  let free = -Infinity;
  context.beginPath();
  for (const event of data.events) {
    const x = xOf(scene, event.index);
    if (x < -size || x > plotWidth + size) continue;
    if (hasLetters || event.split !== null) {
      marks.push(event);
    } else if (x >= free) {
      context.rect(Math.round(x - line / 2), Math.round(eventY - height / 2), line, height);
      free = x + TICK_GAP * ratio;
    }
  }
  context.fillStyle = theme.muted;
  context.fill();
  // Splits come last, on top of dividends from the weeks around them.
  marks.sort((a, b) => Number(a.split !== null) - Number(b.split !== null));
  for (const event of marks) drawMark(context, scene, event, event.split !== null);
}

function drawMark(context: Context, scene: Scene, event: BarEvent, isSolid: boolean): void {
  const { theme, ratio, textRatio, eventY } = scene;
  const x = xOf(scene, event.index);
  context.beginPath();
  context.arc(x, eventY!, (MARK_SIZE / 2) * textRatio, 0, 2 * Math.PI);
  context.fillStyle = isSolid ? theme.ink : theme.surface;
  context.fill();
  context.strokeStyle = isSolid ? theme.surface : theme.muted;
  context.lineWidth = ratio;
  context.stroke();
  context.fillStyle = isSolid ? theme.surface : theme.ink;
  context.textAlign = 'center';
  context.fillText(event.split === null ? 'D' : 'S', x, eventY!);
}

function drawReference(context: Context, scene: Scene): void {
  const { theme, ratio, textRatio, plotWidth } = scene;
  const { reference, decimals } = scene.data;
  const line = Math.max(1, Math.floor(ratio));
  if (scene.inPercent) {
    // Above it are the stocks that gained, and below it those that lost.
    context.fillStyle = theme.muted;
    context.fillRect(0, Math.round(yOf(scene, 0)), plotWidth, line);
    return;
  }
  if (reference === null) return;
  const y = Math.round(yOf(scene, reference)) + line / 2;
  // Above the line, or below it when that would be outside.
  const labelY = y + (y > 2 * FONT_SIZE * textRatio ? -1 : 1) * FONT_SIZE * textRatio;
  context.fillStyle = theme.muted;
  context.textAlign = 'left';
  context.fillText(`Previous close ${formatPrice(reference, decimals)}`, LABEL_GAP * ratio, labelY);
  drawDashes(context, scene, yOf(scene, reference));
}

/** A level to compare with, across the whole chart. */
function drawDashes(context: Context, { theme, ratio, plotWidth }: Scene, height: number): void {
  const line = Math.max(1, Math.floor(ratio));
  const y = Math.round(height) + line / 2;
  context.strokeStyle = theme.muted;
  context.lineWidth = line;
  context.setLineDash([4 * ratio, 4 * ratio]);
  context.beginPath();
  context.moveTo(0, y);
  context.lineTo(plotWidth, y);
  context.stroke();
  context.setLineDash([]);
}

function drawTag(
  context: Context,
  scene: Scene,
  y: number,
  text: string,
  background: string,
  color: string,
): void {
  const { ratio, textRatio, plotWidth, width } = scene;
  const height = TAG_HEIGHT * textRatio;
  context.fillStyle = background;
  context.beginPath();
  context.roundRect(plotWidth + 2 * ratio, y - height / 2, width - plotWidth - 2 * ratio, height, 3 * ratio);
  context.fill();
  context.fillStyle = color;
  context.textAlign = 'left';
  context.fillText(text, plotWidth + LABEL_GAP * ratio, y);
}

/** The crosshair has a canvas of its own, so that moving it never redraws the chart. */
export function drawCursor(context: Context, scene: Scene, cursor: Cursor | null): void {
  const { theme, ratio, textRatio, width, height, plotWidth, data } = scene;
  const { priceBottom, eventY, strengthTop, strengthBottom } = scene;
  context.clearRect(0, 0, width, height);
  if (!cursor) return;

  const { index } = cursor;
  const line = Math.max(1, Math.floor(ratio));
  const x = xOf(scene, index);
  const y = cursor.y ?? (scene.lines.length > 0 ? yOf(scene, valueOf(scene.lines[0], index)) : Infinity);
  setFont(context, theme, ratio);
  context.textBaseline = 'middle';

  context.fillStyle = theme.muted;
  const isVisible = x >= 0 && x <= plotWidth;
  if (isVisible) context.fillRect(Math.round(x - line / 2), 0, line, strengthBottom);
  let label = '';
  if (y <= priceBottom) {
    label = formatValue(scene, valueAt(scene, y), scene.inPercent ? 2 : data.decimals);
  } else if (y >= strengthTop && y <= strengthBottom && data.strength) {
    label = ((100 * (strengthBottom - y)) / (strengthBottom - strengthTop)).toFixed(1);
  }
  if (label) {
    context.fillRect(0, Math.round(y - line / 2), plotWidth, line);
    drawTag(context, scene, y, label, theme.ink, theme.surface);
  }

  if (isVisible) {
    for (const plotLine of linesOf(scene).reverse()) {
      drawDot(context, scene, x, yOf(scene, valueOf(plotLine, index)), plotLine.color);
    }
    if (data.strength) drawDot(context, scene, x, yOfStrength(scene, data.strength[index]), 0);
    const event = data.events.find((event) => event.index === index);
    if (event) {
      drawMark(context, scene, event, true);
      const top = eventY! - (MARK_SIZE / 2 + 4 + TAG_HEIGHT) * textRatio;
      drawNote(context, scene, x, top, describeEvent(event, data));
    }
  }
  const time = formatBarTime(data.bars.time[index], data.intraday);
  drawNote(context, scene, x, strengthBottom + 4 * textRatio, time);
}

function drawDot(context: Context, { theme, ratio }: Scene, x: number, y: number, color: number): void {
  if (Number.isNaN(y)) return;
  context.beginPath();
  context.arc(x, y, 4.5 * ratio, 0, 2 * Math.PI);
  context.fillStyle = theme.lines[color].color;
  context.fill();
  context.strokeStyle = theme.surface;
  context.lineWidth = 2 * ratio;
  context.stroke();
}

/** A text on the line of the crosshair, or next to it at the edges of the chart. */
function drawNote(context: Context, scene: Scene, x: number, top: number, text: string): void {
  const { theme, ratio, textRatio, plotWidth } = scene;
  const width = context.measureText(text).width + 2 * LABEL_GAP * ratio;
  const left = Math.min(Math.max(x - width / 2, 0), plotWidth - width);
  context.fillStyle = theme.ink;
  context.beginPath();
  context.roundRect(left, top, width, TAG_HEIGHT * textRatio, 3 * ratio);
  context.fill();
  context.fillStyle = theme.surface;
  context.textAlign = 'center';
  context.fillText(text, left + width / 2, top + (TAG_HEIGHT / 2) * textRatio);
}

/** The whole history in a narrow strip. */
export function drawHistory(
  context: Context,
  scene: Pick<Scene, 'data' | 'isLog' | 'theme' | 'ratio' | 'width' | 'height'>,
): void {
  const { data, isLog, theme, ratio, width, height } = scene;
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
    const price = close[visible[k]];
    if (price < low && (price > 0 || !isLog)) low = price;
    if (price > high) high = price;
  }
  const toHeight = (price: number) => (isLog ? Math.log(Math.max(price, low)) : price);
  const margin = 3 * ratio;
  const bottom = toHeight(low);
  const pixelsPerUnit = high > low ? (height - 2 * margin) / (toHeight(high) - bottom) : 0;

  const line = new Path2D();
  for (let k = 0; k < count; k++) {
    const i = visible[k];
    const y = height - margin - (toHeight(close[i]) - bottom) * pixelsPerUnit;
    line.lineTo((i + 0.5) * barWidth, y);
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
