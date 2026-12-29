import { trackGestures } from './gestures';
import type { GestureTarget } from './gestures';

const target = {
  zoomAt: vi.fn<GestureTarget['zoomAt']>(),
  dragBy: vi.fn<GestureTarget['dragBy']>(),
  pointAt: vi.fn<GestureTarget['pointAt']>(),
  reset: vi.fn<GestureTarget['reset']>(),
};
let element: HTMLElement;
let listeners: AbortController;

beforeEach(() => {
  vi.resetAllMocks();
  target.zoomAt.mockReturnValue(true);
  target.dragBy.mockReturnValue(true);
  element = document.createElement('div');
  element.setPointerCapture = vi.fn();
  // The chart starts 100 px from the left and 50 px from the top.
  element.getBoundingClientRect = () => new DOMRect(100, 50, 800, 400);
  listeners = new AbortController();
  trackGestures(element, target, listeners.signal);
});

afterEach(() => listeners.abort());

function wheel(init: WheelEventInit & { at?: number }): WheelEvent {
  const event = new WheelEvent('wheel', { cancelable: true, ...init });
  Object.defineProperty(event, 'timeStamp', { value: init.at ?? 10_000 });
  element.dispatchEvent(event);
  return event;
}

function pointer(type: string, clientX: number, clientY = 60, init: PointerEventInit = {}): void {
  element.dispatchEvent(new PointerEvent(`pointer${type}`, { clientX, clientY, pointerId: 1, ...init }));
}

describe('wheel', () => {
  it('zooms in at the pointer when scrolling up, and out when scrolling down', () => {
    wheel({ deltaY: -100, clientX: 300 });
    const [zoomIn, x] = target.zoomAt.mock.lastCall!;
    expect(zoomIn).toBeLessThan(1);
    expect(x).toBe(200);
    wheel({ deltaY: 100, clientX: 300 });
    expect(target.zoomAt.mock.lastCall![0]).toBeCloseTo(1 / zoomIn);
  });

  it('pans when scrolling sideways, or with Shift on a plain mouse', () => {
    wheel({ deltaX: 40, deltaY: 5 });
    expect(target.dragBy).toHaveBeenLastCalledWith(-40);
    wheel({ deltaY: 100, shiftKey: true });
    expect(target.dragBy).toHaveBeenLastCalledWith(-100);
    expect(target.zoomAt).not.toHaveBeenCalled();
  });

  it('points at what has moved under the pointer', () => {
    wheel({ deltaX: 40, clientX: 300, clientY: 60 });
    const [point] = target.pointAt.mock.lastCall!;
    expect(point!.x).toBe(200);
    expect(target.pointAt.mock.invocationCallOrder[0]).toBeGreaterThan(
      target.dragBy.mock.invocationCallOrder[0],
    );
    wheel({ deltaY: 100, clientX: 340, clientY: 60 });
    expect(target.pointAt.mock.lastCall![0]!.x).toBe(240);
  });

  it('leaves the crosshair alone when the page scrolls instead', () => {
    target.dragBy.mockReturnValue(false);
    target.zoomAt.mockReturnValue(false);
    wheel({ deltaX: 40 });
    wheel({ deltaY: 100 });
    expect(target.pointAt).not.toHaveBeenCalled();
  });

  it('reads the line units of Firefox', () => {
    wheel({ deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    const lines = target.zoomAt.mock.lastCall![0];
    wheel({ deltaY: 48 });
    expect(target.zoomAt.mock.lastCall![0]).toBe(lines);
  });

  it('reacts more strongly to a trackpad pinch, which has small deltas', () => {
    wheel({ deltaY: -5 });
    const scroll = target.zoomAt.mock.lastCall![0];
    wheel({ deltaY: -5, ctrlKey: true });
    expect(target.zoomAt.mock.lastCall![0]).toBeLessThan(scroll);
  });

  it('lets the page scroll once the chart cannot zoom any further', () => {
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(true);
    target.zoomAt.mockReturnValue(false);
    expect(wheel({ deltaY: 100 }).defaultPrevented).toBe(false);
  });

  it('never lets a pinch zoom the whole page', () => {
    target.zoomAt.mockReturnValue(false);
    expect(wheel({ deltaY: 5, ctrlKey: true }).defaultPrevented).toBe(true);
  });

  it('does not catch someone who is scrolling down the page', () => {
    const scroll = new Event('scroll');
    Object.defineProperty(scroll, 'timeStamp', { value: 10_000 });
    document.dispatchEvent(scroll);
    expect(wheel({ deltaY: 100, at: 10_016 }).defaultPrevented).toBe(false);
    expect(target.zoomAt).not.toHaveBeenCalled();
    wheel({ deltaY: 100, at: 10_500 });
    expect(target.zoomAt).toHaveBeenCalledOnce();
  });
});

describe('trackpad pinch in Safari', () => {
  // No other browser has these events, so they are put together by hand.
  function pinch(type: 'start' | 'change', scale: number, clientX = 300): Event {
    const event = new MouseEvent(`gesture${type}`, { clientX, cancelable: true });
    element.dispatchEvent(Object.assign(event, { scale }));
    return event;
  }

  it('zooms by what the fingers moved since the event before', () => {
    pinch('start', 1);
    pinch('change', 1.25);
    pinch('change', 1.5, 340);
    pinch('start', 1);
    pinch('change', 0.5);
    expect(target.zoomAt.mock.calls).toEqual([[1 / 1.25, 200], [1.25 / 1.5, 240], [1 / 0.5, 200]]);
  });

  it('never zooms the whole page', () => {
    target.zoomAt.mockReturnValue(false);
    expect(pinch('start', 1).defaultPrevented).toBe(true);
    expect(pinch('change', 0.9).defaultPrevented).toBe(true);
  });

  it('is not counted twice on an iPhone, where the fingers are pointers as well', () => {
    pointer('down', 300, 60, { pointerType: 'touch', pointerId: 1 });
    pointer('down', 500, 60, { pointerType: 'touch', pointerId: 2 });
    pinch('start', 1);
    pinch('change', 1.5);
    expect(target.zoomAt).not.toHaveBeenCalled();
  });
});

describe('mouse', () => {
  it('points while hovering and stops when it leaves', () => {
    pointer('move', 300, 150);
    expect(target.pointAt).toHaveBeenLastCalledWith({ x: 200, y: 100 });
    expect(target.dragBy).not.toHaveBeenCalled();
    pointer('leave', 0);
    expect(target.pointAt).toHaveBeenLastCalledWith(null);
  });

  it('drags while the button is down', () => {
    pointer('down', 300);
    pointer('move', 310);
    pointer('move', 290);
    expect(target.dragBy.mock.calls).toEqual([[10], [-20]]);
    pointer('up', 290);
    pointer('move', 500);
    expect(target.dragBy).toHaveBeenCalledTimes(2);
  });

  it('keeps following outside of the chart', () => {
    pointer('down', 300);
    expect(element.setPointerCapture).toHaveBeenCalledWith(1);
  });

  it('ignores the other buttons', () => {
    pointer('down', 300, 60, { button: 2 });
    pointer('move', 310);
    expect(target.dragBy).not.toHaveBeenCalled();
  });

  it('resets on a double click', () => {
    element.dispatchEvent(new MouseEvent('dblclick'));
    expect(target.reset).toHaveBeenCalledOnce();
  });
});

describe('touch', () => {
  const touch = { pointerType: 'touch' };

  it('points at what was tapped, and keeps pointing after the finger is gone', () => {
    pointer('down', 300, 60, touch);
    pointer('up', 300, 60, touch);
    pointer('leave', 300, 60, touch);
    expect(target.pointAt.mock.calls).toEqual([[{ x: 200, y: 10 }]]);
  });

  it('stops pointing while dragging', () => {
    pointer('down', 300, 60, touch);
    pointer('move', 320, 60, touch);
    expect(target.dragBy).toHaveBeenCalledWith(20);
    expect(target.pointAt).toHaveBeenLastCalledWith(null);
  });

  it('stops pointing when the browser takes over to scroll the page', () => {
    pointer('down', 300, 60, { pointerType: 'touch' });
    pointer('cancel', 300, 60, { pointerType: 'touch' });
    expect(target.pointAt).toHaveBeenLastCalledWith(null);
    pointer('move', 340, 60, { pointerType: 'touch' });
    expect(target.dragBy).not.toHaveBeenCalled();
  });

  it('moves the crosshair instead when there is nothing to drag', () => {
    target.dragBy.mockReturnValue(false);
    pointer('down', 300, 60, touch);
    pointer('move', 320, 60, touch);
    expect(target.pointAt).toHaveBeenLastCalledWith({ x: 220, y: 10 });
  });

  it('zooms with two fingers around the point between them', () => {
    pointer('down', 300, 60, { ...touch, pointerId: 1 });
    pointer('down', 500, 60, { ...touch, pointerId: 2 });
    pointer('move', 600, 60, { ...touch, pointerId: 2 });
    // From 200 to 300 px apart; the middle is 350 px from the left of the chart.
    expect(target.zoomAt).toHaveBeenCalledWith(200 / 300, 350);
    expect(target.dragBy).toHaveBeenCalledWith(50);
  });

  it('goes back to dragging when one of two fingers is lifted', () => {
    pointer('down', 300, 60, { ...touch, pointerId: 1 });
    pointer('down', 500, 60, { ...touch, pointerId: 2 });
    pointer('cancel', 500, 60, { ...touch, pointerId: 2 });
    pointer('move', 330, 60, { ...touch, pointerId: 1 });
    expect(target.zoomAt).not.toHaveBeenCalled();
    expect(target.dragBy).toHaveBeenCalledWith(30);
  });
});

it('stops listening when it is told to', () => {
  listeners.abort();
  wheel({ deltaY: 100 });
  pointer('move', 300);
  document.dispatchEvent(new Event('scroll'));
  expect(target.zoomAt).not.toHaveBeenCalled();
  expect(target.pointAt).not.toHaveBeenCalled();
});
