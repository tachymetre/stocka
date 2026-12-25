import type { ChartData } from './chart-data';
import { drawHistory } from './painter';
import type { Theme } from './theme';
import { fitViewport, panViewport } from './viewport';
import type { Viewport } from './viewport';

/** How close to an edge of the window still grabs that edge, in CSS pixels. */
const GRAB_DISTANCE = 12;
/** A press that moves less than this is a click. */
const CLICK_DISTANCE = 4;

/**
 * The whole history in a strip below the chart, with a window over the visible part.
 *
 * Drag the window to move it, drag its edges to resize it, or draw a new one
 * outside of it. The strip is drawn once per data set; while zooming, only a few
 * CSS transforms change.
 */
export class Navigator {
  readonly #host: HTMLElement;
  readonly #onChange: (view: Viewport) => void;
  readonly #canvas = document.createElement('canvas');
  readonly #context: CanvasRenderingContext2D;
  readonly #before = part('chart-strip-shade before');
  readonly #after = part('chart-strip-shade after');
  readonly #left = part('chart-strip-handle');
  readonly #right = part('chart-strip-handle');
  #width = 0;
  #count = 0;
  #view: Viewport = { from: 0, to: 0 };
  /** Turns the pointer position, in bars, into the next window while a button is down. */
  #drag: ((position: number) => Viewport) | null = null;

  constructor(host: HTMLElement, onChange: (view: Viewport) => void, signal: AbortSignal) {
    this.#host = host;
    this.#onChange = onChange;
    this.#context = this.#canvas.getContext('2d', { alpha: false })!;
    host.replaceChildren(this.#canvas, this.#before, this.#after, this.#left, this.#right);
    host.addEventListener('pointerdown', (event) => this.#press(event), { signal });
    host.addEventListener('pointermove', (event) => this.#move(event), { signal });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      host.addEventListener(type, () => (this.#drag = null), { signal });
    }
  }

  resize(width: number, height: number, ratio: number): void {
    this.#width = width;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
  }

  draw(data: ChartData, isLog: boolean, theme: Theme, ratio: number): void {
    this.#count = data.time.length;
    const { width, height } = this.#canvas;
    if (width === 0 || height === 0) return;
    drawHistory(this.#context, { data, isLog, theme, ratio, width, height });
  }

  show(view: Viewport): void {
    this.#view = view;
    const isEmpty = this.#count === 0;
    this.#left.hidden = this.#right.hidden = isEmpty;
    const from = isEmpty ? 0 : view.from / this.#count;
    const to = isEmpty ? 1 : view.to / this.#count;
    this.#before.style.transform = `scaleX(${from})`;
    this.#after.style.transform = `scaleX(${1 - to})`;
    this.#left.style.transform = `translateX(${from * this.#width}px)`;
    this.#right.style.transform = `translateX(${to * this.#width}px)`;
  }

  #barAt(event: PointerEvent): number {
    const position = event.clientX - this.#host.getBoundingClientRect().left;
    return Math.min(Math.max(position / this.#width, 0), 1) * this.#count;
  }

  #press(event: PointerEvent): void {
    if (event.button !== 0 || this.#count === 0 || this.#width === 0) return;
    this.#host.setPointerCapture(event.pointerId);
    const count = this.#count;
    const start = this.#view;
    const grabbed = this.#barAt(event);
    const reach = (GRAB_DISTANCE / this.#width) * count;
    const toLeft = Math.abs(grabbed - start.from);
    const toRight = Math.abs(grabbed - start.to);

    if (Math.min(toLeft, toRight) <= reach) {
      const fixed = toLeft < toRight ? start.to : start.from;
      this.#drag = (position) => between(fixed, position, count);
    } else if (grabbed > start.from && grabbed < start.to) {
      this.#drag = (position) => panViewport(start, position - grabbed, count);
    } else {
      // A click centres the window there; dragging draws a new one.
      const click = (CLICK_DISTANCE / this.#width) * count;
      const centred = panViewport(start, grabbed - (start.from + start.to) / 2, count);
      this.#onChange(centred);
      this.#drag = (position) =>
        Math.abs(position - grabbed) < click ? centred : between(grabbed, position, count);
    }
  }

  #move(event: PointerEvent): void {
    const position = this.#barAt(event);
    if (this.#drag) {
      this.#onChange(this.#drag(position));
      return;
    }
    const reach = (GRAB_DISTANCE / this.#width) * this.#count;
    const { from, to } = this.#view;
    const edge = Math.min(Math.abs(position - from), Math.abs(position - to)) <= reach;
    this.#host.style.cursor = edge ? 'ew-resize' : position > from && position < to ? 'grab' : 'crosshair';
  }
}

function between(a: number, b: number, count: number): Viewport {
  return fitViewport(Math.min(a, b), Math.max(a, b), count);
}

function part(className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  return element;
}
