/**
 * The visible part of a chart, measured in bars: bar `i` covers `[i, i + 1)`.
 * Fractions are allowed, which is what makes zooming and panning smooth.
 */
export interface Viewport {
  readonly from: number;
  readonly to: number;
}

/** Closer than this, a chart turns into a few blocks. */
export const MIN_VISIBLE_BARS = 8;
/** Less of a bar than this is not worth mentioning, and may be nothing but a rounding error. */
const SLIVER = 0.01;

/** The nearest allowed viewport: inside the data and not too narrow. */
export function fitViewport(from: number, to: number, count: number): Viewport {
  const span = Math.min(Math.max(to - from, MIN_VISIBLE_BARS), count);
  const start = Math.min(Math.max(from, 0), count - span);
  return { from: start, to: start + span };
}

/** Scales the visible span by `factor` (below 1 zooms in) and keeps `anchor` where it is on screen. */
export function zoomViewport(view: Viewport, factor: number, anchor: number, count: number): Viewport {
  const span = view.to - view.from;
  if (span === 0) return view;
  const target = Math.min(Math.max(span * factor, Math.min(MIN_VISIBLE_BARS, count)), count);
  const start = anchor - ((anchor - view.from) / span) * target;
  return fitViewport(start, start + target, count);
}

export function panViewport(view: Viewport, bars: number, count: number): Viewport {
  return fitViewport(view.from + bars, view.to + bars, count);
}

/** The bars on screen, from `first` up to but not including `end`. */
export function visibleBars({ from, to }: Viewport, count: number): { first: number; end: number } {
  const end = Math.max(0, Math.min(Math.ceil(to - SLIVER), count));
  return { first: Math.min(Math.max(0, Math.floor(from + SLIVER)), end), end };
}

export function sameViewport(a: Viewport, b: Viewport): boolean {
  return a.from === b.from && a.to === b.to;
}
