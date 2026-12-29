import { firstBarAt } from '../../../shared/bars';
import { formatPrice } from '../shared/format';
import type { ChartData, ChartStyle } from './chart-data';
import { nextEvent } from './events';
import { trackGestures } from './gestures';
import type { GestureTarget, Point } from './gestures';
import { WIDEST_PERCENT, WIDEST_VOLUME } from './labels';
import { Navigator } from './navigator';
import { drawCursor, drawPlot, setFont } from './painter';
import type { Cursor } from './painter';
import { createScene, eventAt, movedTo } from './scene';
import type { Scene } from './scene';
import { readTheme } from './theme';
import type { Theme } from './theme';
import { TimeAxis } from './time-axis';
import { fitViewport, panViewport, sameViewport, zoomViewport } from './viewport';
import type { Viewport } from './viewport';

/** One press of a zoom button. */
const ZOOM_STEP = 1.6;
/** Space around a price label, in CSS pixels. */
const LABEL_PADDING = 16;

export interface ChartEvents {
  /** The visible part changed. At most once per frame. */
  viewChanged(view: Viewport): void;
  /** The bar under the crosshair, or null without one. */
  cursorChanged(index: number | null): void;
  /** The chart was drawn in this many milliseconds. */
  drawn(milliseconds: number): void;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

const NO_SIZE: Size = { width: 0, height: 0 };

/**
 * An interactive price chart on a canvas.
 *
 * It keeps its own state and knows nothing about Angular. Input only records what
 * should change; the next animation frame draws once, no matter how many events
 * arrived in between. New data and new sizes are drawn right away instead, since
 * waiting for a frame would show the old picture for one frame longer.
 */
export class ChartEngine implements GestureTarget {
  readonly #host: HTMLElement;
  readonly #events: ChartEvents;
  readonly #plot: CanvasRenderingContext2D;
  readonly #overlay: CanvasRenderingContext2D;
  readonly #navigator: Navigator;
  readonly #sizes: ResizeObserver;
  readonly #listeners = new AbortController();
  #theme: Theme;

  #data: ChartData | null = null;
  #axis: TimeAxis | null = null;
  #style: ChartStyle = 'line';
  #isLog = false;
  #view: Viewport = { from: 0, to: 0 };
  /** Where a reset returns to. */
  #home: Viewport = this.#view;
  #cursor: Cursor | null = null;

  /** CSS pixels. */
  #size = NO_SIZE;
  #stripSize = NO_SIZE;
  #ratio = 1;
  /** Device pixels. */
  #axisWidth = 0;

  #scene: Scene | null = null;
  #frame = 0;
  #plotIsStale = false;

  constructor(host: HTMLElement, strip: HTMLElement, events: ChartEvents) {
    this.#host = host;
    this.#events = events;
    const { signal } = this.#listeners;

    const plot = document.createElement('canvas');
    const overlay = document.createElement('canvas');
    // The compositor does not have to blend an opaque canvas.
    this.#plot = plot.getContext('2d', { alpha: false })!;
    this.#overlay = overlay.getContext('2d')!;
    host.replaceChildren(plot, overlay);
    this.#navigator = new Navigator(strip, (view) => this.#moveTo(view), signal);
    this.#theme = readTheme(host);
    // A new canvas is 300 by 150; without this, early data would be drawn at that size.
    this.#resize();

    trackGestures(host, this, signal);
    host.addEventListener('keydown', (event) => this.#press(event), { signal });
    host.addEventListener('blur', () => this.#setCursor(null), { signal });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.#restyle(), {
      signal,
    });
    this.#watchRatio();

    this.#sizes = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        if (target === host) this.#size = contentRect;
        else this.#stripSize = contentRect;
      }
      this.#resize();
      this.#drawAll();
    });
    this.#sizes.observe(host);
    this.#sizes.observe(strip);
  }

  /** Shows a history from the start. A reset returns to `view`. */
  setData(data: ChartData, view: Viewport): void {
    this.#home = view;
    this.#cursor = null;
    this.#replaceData(data, view);
    this.#events.cursorChanged(null);
  }

  /**
   * Shows other bars of the same history, without moving what is on screen. Only a
   * chart that ends at the newest bar moves on to the new newest one.
   */
  update(data: ChartData): void {
    const before = this.#data;
    if (!before || before.time.length === 0) {
      this.setData(data, { from: 0, to: data.time.length });
      return;
    }
    // Older bars can appear, and a chart of some days loses the first when a new one begins.
    const moved = firstBarAt(data.time, before.time[0]) - firstBarAt(before.time, data.time[0]);
    const follow = ({ from, to }: Viewport) => {
      const shift = to >= before.time.length ? data.time.length - to : moved;
      return fitViewport(from + shift, to + shift, data.time.length);
    };
    this.#home = follow(this.#home);
    const cursor = this.#cursor;
    if (cursor) {
      const index = Math.min(cursor.index + moved, data.bars.close.length - 1);
      this.#cursor = index < 0 ? null : { ...cursor, index };
    }
    this.#replaceData(data, follow(this.#view));
    if (cursor) this.#events.cursorChanged(this.#cursor?.index ?? null);
  }

  setStyle(style: ChartStyle): void {
    if (style === this.#style) return;
    this.#style = style;
    this.#refreshPlot();
  }

  /** On a logarithmic scale, the same height is always the same change in percent. */
  setLog(isLog: boolean): void {
    if (isLog === this.#isLog) return;
    this.#isLog = isLog;
    this.#drawAll();
  }

  zoomIn(): void {
    this.#zoom(1 / ZOOM_STEP);
  }

  zoomOut(): void {
    this.#zoom(ZOOM_STEP);
  }

  reset(): void {
    this.#moveTo(this.#home);
  }

  zoomAt(factor: number, x: number): boolean {
    return this.#moveTo(zoomViewport(this.#view, factor, this.#barAt(x), this.#count));
  }

  dragBy(distance: number): boolean {
    const bars = this.#barAt(0) - this.#barAt(distance);
    return this.#moveTo(panViewport(this.#view, bars, this.#count));
  }

  pointAt(point: Point | null): void {
    const bars = this.#data?.bars.close.length ?? 0;
    if (!point || bars === 0) {
      this.#setCursor(null);
      return;
    }
    const [x, y] = [point.x * this.#ratio, point.y * this.#ratio];
    // Nobody could hit the exact day of a dividend when there are decades in the chart.
    const event = this.#scene && eventAt(movedTo(this.#scene, this.#view), x, y);
    // In the empty hours of a running day the latest bar answers.
    const index = Math.min(Math.max(Math.floor(this.#barAt(point.x)), 0), bars - 1);
    this.#setCursor({ index: event?.index ?? index, y });
  }

  destroy(): void {
    cancelAnimationFrame(this.#frame);
    this.#listeners.abort();
    this.#sizes.disconnect();
  }

  get #count(): number {
    return this.#data?.time.length ?? 0;
  }

  /** The position on the time axis, in bars, at a distance from the left edge in CSS pixels. */
  #barAt(x: number): number {
    const plotWidth = this.#plot.canvas.width - this.#axisWidth;
    const { from, to } = this.#view;
    return plotWidth > 0 ? from + ((x * this.#ratio) / plotWidth) * (to - from) : from;
  }

  #replaceData(data: ChartData, view: Viewport): void {
    this.#data = data;
    this.#axis = new TimeAxis(data.time, data.intraday);
    this.#view = view;
    this.#measureAxis();
    this.#drawAll();
    this.#events.viewChanged(view);
  }

  #moveTo(view: Viewport): boolean {
    if (sameViewport(view, this.#view)) return false;
    this.#view = view;
    this.#refreshPlot();
    return true;
  }

  /** Buttons and keys have no position: they keep the newest bar in place, or else the middle. */
  #zoom(factor: number): void {
    const { from, to } = this.#view;
    const anchor = to >= this.#count ? to : (from + to) / 2;
    this.#moveTo(zoomViewport(this.#view, factor, anchor, this.#count));
  }

  #press(event: KeyboardEvent): void {
    const bars = this.#data?.bars.close.length ?? 0;
    if (bars === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const { from, to } = this.#view;
    const page = Math.max(1, Math.round((to - from) / 10));
    const step = (by: number) => {
      const lastVisible = Math.min(bars, Math.ceil(to)) - 1;
      this.#walkTo(this.#cursor ? this.#cursor.index + by : lastVisible, bars);
    };
    const jump = (direction: 1 | -1) => {
      const edge = direction > 0 ? Math.floor(from) - 1 : Math.ceil(to);
      const next = nextEvent(this.#data!.events, this.#cursor?.index ?? edge, direction);
      if (next) this.#walkTo(next.index, bars);
    };
    // The keys of a slider, because to a screen reader that is what the crosshair is.
    const actions: Record<string, () => void> = {
      ArrowLeft: () => (event.shiftKey ? jump(-1) : step(-1)),
      ArrowDown: () => step(-1),
      ArrowRight: () => (event.shiftKey ? jump(1) : step(1)),
      ArrowUp: () => step(1),
      PageDown: () => step(-page),
      PageUp: () => step(page),
      Home: () => this.#walkTo(0, bars),
      End: () => this.#walkTo(bars - 1, bars),
      Escape: () => this.#setCursor(null),
      '+': () => this.zoomIn(),
      '=': () => this.zoomIn(),
      '-': () => this.zoomOut(),
      '0': () => this.reset(),
    };
    const action = Object.hasOwn(actions, event.key) ? actions[event.key] : null;
    if (!action) return;
    action();
    event.preventDefault();
  }

  /** Puts the crosshair on a bar and scrolls it into view. */
  #walkTo(target: number, bars: number): void {
    const index = Math.min(Math.max(target, 0), bars - 1);
    this.#setCursor({ index, y: null });
    const { from, to } = this.#view;
    const hidden = index < from ? index - from : Math.max(0, index + 1 - to);
    if (hidden !== 0) this.#moveTo(panViewport(this.#view, hidden, this.#count));
  }

  #setCursor(cursor: Cursor | null): void {
    const before = this.#cursor;
    if (cursor === before) return;
    this.#cursor = cursor;
    this.#schedule();
    if (cursor?.index !== before?.index) this.#events.cursorChanged(cursor?.index ?? null);
  }

  #refreshPlot(): void {
    this.#plotIsStale = true;
    this.#schedule();
  }

  #schedule(): void {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      if (this.#plotIsStale) {
        this.#drawPlot();
        this.#events.viewChanged(this.#view);
      }
      this.#drawOverlay();
    });
  }

  #drawAll(): void {
    if (!this.#data) return;
    this.#navigator.draw(this.#data, this.#isLog, this.#theme, this.#ratio);
    this.#drawPlot();
    this.#drawOverlay();
  }

  #drawPlot(): void {
    this.#plotIsStale = false;
    const { width, height } = this.#plot.canvas;
    if (!this.#data || !this.#axis || width <= this.#axisWidth || height === 0) return;

    const startedAt = performance.now();
    this.#scene = createScene({
      data: this.#data,
      view: this.#view,
      style: this.#style,
      isLog: this.#isLog,
      theme: this.#theme,
      ratio: this.#ratio,
      width,
      height,
      axisWidth: this.#axisWidth,
    });
    drawPlot(this.#plot, this.#scene, this.#axis);
    this.#navigator.show(this.#view);
    this.#events.drawn(performance.now() - startedAt);
  }

  #drawOverlay(): void {
    if (this.#scene) drawCursor(this.#overlay, this.#scene, this.#cursor);
  }

  #resize(): void {
    this.#ratio = devicePixelRatio;
    for (const { canvas } of [this.#plot, this.#overlay]) {
      canvas.width = Math.round(this.#size.width * this.#ratio);
      canvas.height = Math.round(this.#size.height * this.#ratio);
    }
    this.#navigator.resize(this.#stripSize.width, this.#stripSize.height, this.#ratio);
    this.#measureAxis();
  }

  /** Fits the widest label of the whole data set, so that the plot does not jump while zooming. */
  #measureAxis(): void {
    if (!this.#data) return;
    setFont(this.#plot, this.#theme, this.#ratio);
    const widths = widestLabels(this.#data).map((label) => this.#plot.measureText(label).width);
    this.#axisWidth = Math.ceil(Math.max(...widths) + LABEL_PADDING * this.#ratio);
  }

  /**
   * On another screen, or when someone zooms the page, a chart of the same size can
   * need another number of pixels. The query only matches the current ratio.
   */
  #watchRatio(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        this.#watchRatio();
        this.#resize();
        this.#drawAll();
      },
      { once: true, signal: this.#listeners.signal },
    );
  }

  #restyle(): void {
    this.#theme = readTheme(this.#host);
    this.#drawAll();
  }
}

function widestLabels({ symbol, bars, decimals, compared, averages }: ChartData): string[] {
  if (compared.length > 0) {
    return [WIDEST_PERCENT, symbol, ...compared.map((line) => line.symbol)];
  }
  let price = 0;
  for (const high of bars.high) if (high > price) price = high;
  const names = averages.map((line) => line.symbol);
  // Some digits are wider than others, and prices that arrive later can have any of them.
  const widest = formatPrice(price, decimals).replace(/\d/g, '8');
  return bars.volume.some((volume) => volume > 0)
    ? [widest, WIDEST_VOLUME, ...names]
    : [widest, ...names];
}
