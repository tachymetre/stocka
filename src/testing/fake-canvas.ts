type Step = readonly [command: string, ...values: number[]];

export interface Drawn {
  readonly kind: 'rect' | 'text' | 'fill' | 'stroke';
  readonly color: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly text: string;
  readonly steps: readonly Step[];
}

class FakePath2D {
  readonly steps: Step[];

  constructor(other?: FakePath2D) {
    this.steps = [...(other?.steps ?? [])];
  }

  moveTo(x: number, y: number): void {
    this.steps.push(['moveTo', x, y]);
  }
  lineTo(x: number, y: number): void {
    this.steps.push(['lineTo', x, y]);
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.steps.push(['rect', x, y, width, height]);
  }
}

/**
 * jsdom has no canvas. This one remembers what is drawn instead of drawing it,
 * and starts over whenever something covers the whole canvas.
 */
export class FakeContext {
  /** What is visible, from back to front. */
  drawn: Drawn[] = [];
  /** How many times the canvas was painted from scratch. */
  repaints = 0;

  fillStyle = '';
  strokeStyle = '';
  font = '';
  lineWidth = 1;
  lineJoin = '';
  textAlign = '';
  textBaseline = '';
  #path = new FakePath2D();

  constructor(readonly canvas: { readonly width: number; readonly height: number }) {}

  texts(): string[] {
    return this.drawn.filter(({ kind }) => kind === 'text').map(({ text }) => text);
  }

  find(kind: Drawn['kind'], color: string): Drawn | undefined {
    return this.drawn.find((drawn) => drawn.kind === kind && drawn.color === color);
  }

  fillRect(x: number, y: number, width: number, height: number): void {
    if (width >= this.canvas.width && height >= this.canvas.height) this.#startOver();
    this.#add('rect', this.fillStyle, { x, y, width, height });
  }
  clearRect(): void {
    this.#startOver();
  }
  fillText(text: string, x: number, y: number): void {
    this.#add('text', this.fillStyle, { text, x, y });
  }
  /** Every letter is a bit wider than half of its size, but a 1 is narrow in most fonts. */
  measureText(text: string): { width: number } {
    const letters = [...text].reduce((sum, letter) => sum + (letter === '1' ? 0.7 : 1), 0);
    return { width: (letters * parseFloat(this.font) * 6) / 11 };
  }
  fill(path?: FakePath2D | string): void {
    this.#add('fill', this.fillStyle, { steps: this.#stepsOf(path) });
  }
  stroke(path?: FakePath2D): void {
    this.#add('stroke', this.strokeStyle, { steps: this.#stepsOf(path) });
  }

  beginPath(): void {
    this.#path = new FakePath2D();
  }
  moveTo(x: number, y: number): void {
    this.#path.moveTo(x, y);
  }
  lineTo(x: number, y: number): void {
    this.#path.lineTo(x, y);
  }
  rect(x: number, y: number, width: number, height: number): void {
    this.#path.rect(x, y, width, height);
  }
  roundRect(x: number, y: number, width: number, height: number): void {
    this.#path.rect(x, y, width, height);
  }
  arc(x: number, y: number, radius: number): void {
    this.#path.steps.push(['arc', x, y, radius]);
  }

  save(): void {}
  restore(): void {}
  clip(): void {}
  setLineDash(): void {}

  #stepsOf(path?: FakePath2D | string): readonly Step[] {
    return path instanceof FakePath2D ? path.steps : this.#path.steps;
  }

  #startOver(): void {
    this.drawn = [];
    this.repaints++;
  }

  #add(kind: Drawn['kind'], color: string, rest: Partial<Drawn>): void {
    this.drawn.push({ kind, color, x: 0, y: 0, width: 0, height: 0, text: '', steps: [], ...rest });
  }
}

const contexts = new WeakMap<HTMLCanvasElement, FakeContext>();

export function contextOf(canvas: Element | null | undefined): FakeContext {
  const context = contexts.get(canvas as HTMLCanvasElement);
  if (!context) throw new Error('Nothing asked for a context of this canvas.');
  return context;
}

/** Elements report this size to whoever observes them. */
let observedSize = { width: 800, height: 400 };
const observers = new Set<FakeResizeObserver>();

class FakeResizeObserver {
  readonly #targets = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) {
    observers.add(this);
  }
  observe(target: Element): void {
    this.#targets.add(target);
    // Like the real one: not right away, but before the next frame is painted.
    queueMicrotask(() => this.notify());
  }
  unobserve(target: Element): void {
    this.#targets.delete(target);
  }
  disconnect(): void {
    this.#targets.clear();
    observers.delete(this);
  }
  notify(): void {
    if (this.#targets.size === 0) return;
    const entries = [...this.#targets].map((target) => ({ target, contentRect: observedSize }));
    this.callback(entries as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver);
  }
}

export function resizeTo(width: number, height: number): void {
  observedSize = { width, height };
  for (const observer of observers) observer.notify();
}

class FakeMediaQuery extends EventTarget {
  matches = false;
}
const mediaQueries = new Map<string, FakeMediaQuery>();

function mediaQuery(query: string): FakeMediaQuery {
  let known = mediaQueries.get(query);
  if (!known) mediaQueries.set(query, (known = new FakeMediaQuery()));
  return known;
}

/** What happens when someone turns on dark mode. */
export function changeColorScheme(): void {
  mediaQuery('(prefers-color-scheme: dark)').dispatchEvent(new Event('change'));
}

/** What happens when someone moves the window to another screen, or zooms the whole page. */
export function changeResolution(ratio: number): void {
  const before = mediaQuery(`(resolution: ${devicePixelRatio}dppx)`);
  vi.stubGlobal('devicePixelRatio', ratio);
  before.dispatchEvent(new Event('change'));
}

/** Adds the browser features that the chart needs and jsdom lacks. */
export function installFakeCanvas(): void {
  observedSize = { width: 800, height: 400 };
  observers.clear();
  mediaQueries.clear();
  vi.stubGlobal('Path2D', FakePath2D);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('matchMedia', mediaQuery);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    let context = contexts.get(this);
    if (!context) contexts.set(this, (context = new FakeContext(this)));
    return context as unknown as RenderingContext;
  } as HTMLCanvasElement['getContext']);
  Element.prototype.setPointerCapture = () => {};
}

/** Theme colours that are easy to recognise in assertions. */
export const COLORS = {
  surface: 'surface',
  ink: 'ink',
  muted: 'muted',
  grid: 'grid',
  accent: 'accent',
  area: 'area',
  up: 'up',
  down: 'down',
  volume: 'volume',
  lines: ['accent', 'line 1', 'line 2', 'line 3', 'line 4'].map((color) => ({ color, text: `on ${color}` })),
  fontFamily: 'sans-serif',
  textScale: 1,
};
