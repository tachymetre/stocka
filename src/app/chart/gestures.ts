export interface Point {
  readonly x: number;
  readonly y: number;
}

/** What gestures do. Positions are CSS pixels from the top left corner of the element. */
export interface GestureTarget {
  /** Zooms around a horizontal position; below 1 zooms in. Returns false when nothing changed. */
  zoomAt(factor: number, x: number): boolean;
  /** Drags the content to the right. Returns false when nothing changed. */
  dragBy(distance: number): boolean;
  pointAt(point: Point | null): void;
  reset(): void;
}

/** Wheel events this soon after the page scrolled still belong to that scroll. */
const SCROLL_PAUSE_MS = 250;
const WHEEL_SPEED = 0.002;
/** Browsers report a trackpad pinch as a wheel with Ctrl held down and small deltas. */
const PINCH_SPEED = 0.01;

/** Translates mouse, trackpad and touch input: wheel and pinch zoom, dragging pans. */
export function trackGestures(
  element: HTMLElement,
  target: GestureTarget,
  signal: AbortSignal,
): void {
  const pressed = new Map<number, Point>();
  let pageScrolledAt = -Infinity;

  const positionOf = (event: MouseEvent): Point => {
    const box = element.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  document.addEventListener('scroll', (event) => (pageScrolledAt = event.timeStamp), {
    passive: true,
    signal,
  });

  element.addEventListener(
    'wheel',
    (event) => {
      // Someone scrolling down the page must not get stuck when the chart slides under the pointer.
      if (!event.ctrlKey && event.timeStamp - pageScrolledAt < SCROLL_PAUSE_MS) return;
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16;
      const sideways = event.shiftKey && event.deltaX === 0;
      const dx = (sideways ? event.deltaY : event.deltaX) * unit;
      const dy = (sideways ? 0 : event.deltaY) * unit;
      const changed =
        Math.abs(dx) > Math.abs(dy)
          ? target.dragBy(-dx)
          : target.zoomAt(Math.exp(dy * (event.ctrlKey ? PINCH_SPEED : WHEEL_SPEED)), positionOf(event).x);
      // At the limits the page scrolls instead.
      if (changed || event.ctrlKey) event.preventDefault();
    },
    { passive: false, signal },
  );

  element.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return;
      const point = positionOf(event);
      pressed.set(event.pointerId, point);
      element.setPointerCapture(event.pointerId);
      target.pointAt(pressed.size === 1 ? point : null);
    },
    { signal },
  );

  element.addEventListener(
    'pointermove',
    (event) => {
      const now = positionOf(event);
      const before = pressed.get(event.pointerId);
      if (before) {
        pressed.set(event.pointerId, now);
        const other = [...pressed].find(([id]) => id !== event.pointerId)?.[1];
        if (other) {
          const distance = Math.hypot(now.x - other.x, now.y - other.y);
          const distanceBefore = Math.hypot(before.x - other.x, before.y - other.y);
          target.zoomAt(Math.max(distanceBefore, 1) / Math.max(distance, 1), (now.x + other.x) / 2);
          target.dragBy((now.x - before.x) / 2);
          return;
        }
        // A finger covers what it points at, so a touch either points or drags.
        if (target.dragBy(now.x - before.x) && event.pointerType === 'touch') {
          target.pointAt(null);
          return;
        }
      }
      target.pointAt(now);
    },
    { signal },
  );

  element.addEventListener('pointerup', (event) => pressed.delete(event.pointerId), { signal });
  element.addEventListener(
    'pointercancel',
    (event) => {
      // The browser scrolls the page instead, so the finger was not pointing at anything.
      pressed.delete(event.pointerId);
      target.pointAt(null);
    },
    { signal },
  );
  element.addEventListener(
    'pointerleave',
    // Lifting a finger counts as leaving, but what it pointed at should stay readable.
    (event) => event.pointerType !== 'touch' && target.pointAt(null),
    { signal },
  );
  element.addEventListener('dblclick', () => target.reset(), { signal });
}
