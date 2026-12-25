import * as fc from 'fast-check';
import {
  MIN_VISIBLE_BARS,
  fitViewport,
  panViewport,
  sameViewport,
  visibleBars,
  zoomViewport,
} from './viewport';
import type { Viewport } from './viewport';

const count = fc.integer({ min: 0, max: 20_000 });
const position = fc.double({ min: -30_000, max: 30_000, noNaN: true });

/** A viewport that is already valid for `count` bars. */
const viewportOf = (bars: number) =>
  fc.tuple(position, position).map(([a, b]) => fitViewport(Math.min(a, b), Math.max(a, b), bars));

const caseOf = count.chain((bars) => fc.record({ bars: fc.constant(bars), view: viewportOf(bars) }));

const span = ({ from, to }: Viewport) => to - from;

function expectValid(view: Viewport, bars: number): void {
  expect(view.from).toBeGreaterThanOrEqual(0);
  expect(view.to).toBeLessThanOrEqual(bars + 1e-6);
  expect(span(view)).toBeGreaterThanOrEqual(Math.min(MIN_VISIBLE_BARS, bars) - 1e-6);
}

describe('viewport', () => {
  it('stays inside the data and never gets too narrow, whatever happens to it', async () => {
    await fc.assert(
      fc.property(
        caseOf,
        fc.double({ min: 0.001, max: 1_000, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        position,
        ({ bars, view }, factor, fraction, distance) => {
          expectValid(view, bars);
          expectValid(zoomViewport(view, factor, view.from + fraction * span(view), bars), bars);
          expectValid(panViewport(view, distance, bars), bars);
        },
      ),
    );
  });

  it('keeps the point under the pointer in place while zooming', () => {
    const view = { from: 400, to: 600 };
    const anchor = 450; // a quarter from the left
    const zoomed = zoomViewport(view, 0.5, anchor, 10_000);
    expect(span(zoomed)).toBe(100);
    expect((anchor - zoomed.from) / span(zoomed)).toBe(0.25);
  });

  it('comes back to where it was after zooming in and out again', () => {
    const view = { from: 400, to: 600 };
    const back = zoomViewport(zoomViewport(view, 0.5, 470, 10_000), 2, 470, 10_000);
    expect(back.from).toBeCloseTo(view.from);
    expect(back.to).toBeCloseTo(view.to);
  });

  it('stops zooming in at the narrowest window', () => {
    const narrow = zoomViewport({ from: 100, to: 110 }, 0.0001, 105, 1_000);
    expect(span(narrow)).toBe(MIN_VISIBLE_BARS);
    expect(sameViewport(zoomViewport(narrow, 0.5, 105, 1_000), narrow)).toBe(true);
  });

  it('stops zooming out at the full history', () => {
    const all = zoomViewport({ from: 100, to: 200 }, 1_000, 150, 1_000);
    expect(all).toEqual({ from: 0, to: 1_000 });
    expect(zoomViewport(all, 2, 150, 1_000)).toEqual(all);
  });

  it('keeps its width when it is pushed against either end', () => {
    expect(panViewport({ from: 100, to: 200 }, -500, 1_000)).toEqual({ from: 0, to: 100 });
    expect(panViewport({ from: 100, to: 200 }, 5_000, 1_000)).toEqual({ from: 900, to: 1_000 });
  });

  it('shows everything when there are fewer bars than the narrowest window', () => {
    expect(fitViewport(0, 3, 3)).toEqual({ from: 0, to: 3 });
    expect(zoomViewport({ from: 0, to: 3 }, 0.5, 1, 3)).toEqual({ from: 0, to: 3 });
    expect(zoomViewport({ from: 0, to: 0 }, 0.5, 0, 0)).toEqual({ from: 0, to: 0 });
  });
});

describe('visibleBars', () => {
  it('includes bars that are cut off at the edges', () => {
    expect(visibleBars({ from: 2.6, to: 7.3 }, 10)).toEqual({ first: 2, end: 8 });
  });

  it('is not fooled by rounding errors', () => {
    expect(visibleBars({ from: 1.999999, to: 7.000001 }, 10)).toEqual({ first: 2, end: 7 });
  });

  it('sees the same bars again after zooming in and out', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000 }),
        fc.integer({ min: 100, max: 5_000 }),
        fc.array(fc.double({ min: 0.4, max: 0.99, noNaN: true }), { minLength: 1, maxLength: 5 }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (from, span, factors, fraction) => {
          const start = { from, to: from + span };
          const anchor = from + fraction * span;
          const there = factors.reduce((view, factor) => zoomViewport(view, factor, anchor, 10_000), start);
          fc.pre(there.to - there.from > MIN_VISIBLE_BARS + 1);
          const back = factors.reduce((view, factor) => zoomViewport(view, 1 / factor, anchor, 10_000), there);
          expect(visibleBars(back, 10_000)).toEqual(visibleBars(start, 10_000));
        },
      ),
    );
  });

  it('ends with the data, not with the day', () => {
    expect(visibleBars({ from: 3, to: 20 }, 10)).toEqual({ first: 3, end: 10 });
    expect(visibleBars({ from: 12, to: 20 }, 10)).toEqual({ first: 10, end: 10 });
    expect(visibleBars({ from: 0, to: 0 }, 0)).toEqual({ first: 0, end: 0 });
  });
});
