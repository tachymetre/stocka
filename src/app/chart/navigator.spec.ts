import { COLORS, contextOf, installFakeCanvas } from '../../testing/fake-canvas';
import { barsAt, chartData, weekdays } from '../../testing/sample-bars';
import { Navigator } from './navigator';
import { MIN_VISIBLE_BARS } from './viewport';
import type { Viewport } from './viewport';

const data = chartData(barsAt(weekdays('2023-02-27', '2026-12-25').slice(0, 1_000)));
/** One pixel per bar, which keeps the numbers below readable. */
const WIDTH = 1_000;
const START = { from: 600, to: 800 };

let host: HTMLElement;
let view: Viewport;
let onChange: ReturnType<typeof vi.fn<(view: Viewport) => void>>;

beforeEach(() => {
  installFakeCanvas();
  host = document.createElement('div');
  onChange = vi.fn((next: Viewport) => {
    view = next;
    navigator.show(next);
  });
  const navigator = new Navigator(host, onChange, new AbortController().signal);
  navigator.resize(WIDTH, 40, 1);
  navigator.draw(data, false, COLORS, 1);
  navigator.show(START);
  view = START;
});

function drag(from: number, ...to: number[]): void {
  const send = (type: string, clientX: number) =>
    host.dispatchEvent(new PointerEvent(`pointer${type}`, { clientX, pointerId: 1 }));
  send('down', from);
  for (const x of to) send('move', x);
  send('up', to[to.length - 1] ?? from);
}

describe('Navigator', () => {
  it('draws the history once and moves only the window after that', () => {
    const context = contextOf(host.querySelector('canvas'));
    expect(context.repaints).toBe(1);
    drag(700, 650, 640, 630);
    expect(context.repaints).toBe(1);
    const [left, right] = host.querySelectorAll<HTMLElement>('.chart-strip-handle');
    expect(left.style.transform).toBe('translateX(530px)');
    expect(right.style.transform).toBe('translateX(730px)');
    expect(host.querySelector<HTMLElement>('.before')!.style.transform).toBe('scaleX(0.53)');
    expect(host.querySelector<HTMLElement>('.after')!.style.transform).toBe('scaleX(0.27)');
  });

  it('moves the window when it is dragged', () => {
    drag(700, 750);
    expect(view).toEqual({ from: 650, to: 850 });
  });

  it('stops the window at the end without squeezing it', () => {
    drag(700, 2_000);
    expect(view).toEqual({ from: 800, to: 1_000 });
  });

  it('resizes the window at its edges', () => {
    drag(605, 400);
    expect(view).toEqual({ from: 400, to: 800 });
    drag(795, 900);
    expect(view).toEqual({ from: 400, to: 900 });
  });

  it('turns the window around when one edge is dragged past the other', () => {
    drag(600, 950);
    expect(view).toEqual({ from: 800, to: 950 });
  });

  it('draws a new window outside of the current one', () => {
    drag(100, 150, 300);
    expect(view).toEqual({ from: 100, to: 300 });
    drag(550, 500);
    expect(view).toEqual({ from: 500, to: 550 });
  });

  it('jumps to where it was clicked and keeps its width', () => {
    drag(200, 201);
    expect(view).toEqual({ from: 100, to: 300 });
  });

  it('never gets narrower than the chart allows', () => {
    drag(600, 799);
    expect(view.to - view.from).toBe(MIN_VISIBLE_BARS);
  });

  it('stops when the button is released', () => {
    drag(700, 710);
    onChange.mockClear();
    host.dispatchEvent(new PointerEvent('pointermove', { clientX: 300 }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows with the pointer what a press would do', () => {
    const cursorAt = (clientX: number) => {
      host.dispatchEvent(new PointerEvent('pointermove', { clientX }));
      return host.style.cursor;
    };
    expect(cursorAt(605)).toBe('ew-resize');
    expect(cursorAt(700)).toBe('grab');
    expect(cursorAt(100)).toBe('crosshair');
  });
});
