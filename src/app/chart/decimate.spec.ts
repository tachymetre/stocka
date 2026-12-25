import * as fc from 'fast-check';
import { bucketSize, decimate } from './decimate';

function picked(values: Float64Array, from: number, to: number, size: number): number[] {
  const out = new Int32Array(to - from);
  return [...out.subarray(0, decimate(values, from, to, size, out))];
}

const prices = fc
  .array(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 400 })
  .map((values) => Float64Array.from(values));
const size = fc.integer({ min: 0, max: 7 }).map((power) => 2 ** power);

const windowOf = prices.chain((values) =>
  fc
    .tuple(fc.nat(values.length - 1), fc.nat(values.length - 1))
    .map(([a, b]) => ({ values, from: Math.min(a, b), to: Math.max(a, b) + 1 })),
);

describe('decimate', () => {
  it('keeps the first, last, lowest and highest value and the order', async () => {
    await fc.assert(
      fc.property(windowOf, size, ({ values, from, to }, bucket) => {
        const indices = picked(values, from, to, bucket);
        const all = values.slice(from, to);
        const kept = indices.map((i) => values[i]);
        expect(indices[0]).toBe(from);
        expect(indices[indices.length - 1]).toBe(to - 1);
        expect(Math.min(...kept)).toBe(Math.min(...all));
        expect(Math.max(...kept)).toBe(Math.max(...all));
        for (let k = 1; k < indices.length; k++) expect(indices[k]).toBeGreaterThan(indices[k - 1]);
      }),
    );
  });

  it('keeps the lowest and highest value of every single bucket', async () => {
    await fc.assert(
      fc.property(windowOf, size, ({ values, from, to }, bucket) => {
        const indices = picked(values, from, to, bucket);
        for (let start = Math.floor(from / bucket) * bucket; start < to; start += bucket) {
          const [first, last] = [Math.max(from, start), Math.min(to, start + bucket)];
          const inside = indices.filter((i) => i >= first && i < last).map((i) => values[i]);
          const all = values.slice(first, last);
          expect(Math.min(...inside)).toBe(Math.min(...all));
          expect(Math.max(...inside)).toBe(Math.max(...all));
        }
      }),
    );
  });

  it('draws at most two points per bucket plus both ends', () => {
    const values = Float64Array.from({ length: 12_000 }, (_, i) => Math.sin(i) * i);
    expect(picked(values, 0, values.length, 16).length).toBeLessThanOrEqual(2 * (12_000 / 16) + 2);
  });

  it('picks the same bars after dragging, so that the line does not flicker', () => {
    const values = Float64Array.from({ length: 1_000 }, (_, i) => Math.sin(i * 1.7) * 50);
    const inner = (indices: number[]) => indices.filter((i) => i >= 120 && i < 480);
    expect(inner(picked(values, 101, 503, 8))).toEqual(inner(picked(values, 104, 497, 8)));
  });

  it('returns every bar when there is room for all of them', () => {
    expect(picked(Float64Array.of(5, 1, 9, 3), 1, 4, 1)).toEqual([1, 2, 3]);
  });

  it('returns nothing for an empty window', () => {
    expect(picked(Float64Array.of(1, 2, 3), 2, 2, 8)).toEqual([]);
  });
});

describe('bucketSize', () => {
  it.each([
    [10, 4, 1],
    [4, 4, 1],
    [3.9, 4, 2],
    [1, 4, 4],
    [0.9, 4, 8],
    [0.1, 1, 16],
  ])('with bars of %d px and at least %d px wanted, draws %d as one', (barWidth, minWidth, expected) => {
    expect(bucketSize(barWidth, minWidth)).toBe(expected);
  });
});
