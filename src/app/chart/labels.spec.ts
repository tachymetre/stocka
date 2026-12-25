import * as fc from 'fast-check';
import { formatAxisPercent, spreadOut } from './labels';

describe('spreadOut', () => {
  it('leaves labels alone that have enough room', () => {
    expect(spreadOut([10, 40, 90], 20)).toEqual([10, 40, 90]);
  });

  it('moves labels that cover each other away from their middle', () => {
    expect(spreadOut([50, 50], 20)).toEqual([40, 60]);
    expect(spreadOut([10, 48, 50, 52, 90], 20)).toEqual([10, 30, 50, 70, 90]);
  });

  it('keeps labels inside when there is no room above or below', () => {
    expect(spreadOut([2, 3, 60], 20, 10, 90)).toEqual([10, 30, 60]);
    expect(spreadOut([10, 88, 89], 20, 10, 90)).toEqual([10, 70, 90]);
  });

  it('keeps every distance and the order, and moves no label without need', async () => {
    const positions = fc.array(fc.double({ min: 0, max: 400, noNaN: true }), { maxLength: 6 });
    await fc.assert(
      fc.property(positions, (unsorted) => {
        const wanted = unsorted.sort((a, b) => a - b);
        const placed = spreadOut(wanted, 18);
        expect(placed).toHaveLength(wanted.length);
        for (let i = 1; i < placed.length; i++) {
          expect(placed[i] - placed[i - 1]).toBeGreaterThan(18 - 1e-6);
        }
        const isCrowded = wanted.some((y, i) => i > 0 && y - wanted[i - 1] < 18);
        if (!isCrowded) for (const [i, y] of placed.entries()) expect(y).toBeCloseTo(wanted[i]);
        // They move up as much as down.
        const sum = (list: number[]) => list.reduce((total, y) => total + y, 0);
        expect(sum(placed)).toBeCloseTo(sum(wanted), 4);
      }),
    );
  });
});

describe('formatAxisPercent', () => {
  it.each([
    [0, 0, '0%'],
    [12.344, 2, '12.34%'],
    [-7.5, 1, '-7.5%'],
    [123.456, 2, '123.5%'],
    [1_234.56, 2, '1,235%'],
    [268_900, 0, '268.9K%'],
  ])('writes %d with %d decimals as %s', (value, decimals, text) => {
    expect(formatAxisPercent(value, decimals)).toBe(text);
  });

  it('never gets longer than seven characters', async () => {
    await fc.assert(
      fc.property(fc.double({ min: -100, max: 9e8, noNaN: true }), (value) => {
        expect(formatAxisPercent(value, 2).length).toBeLessThanOrEqual(7);
      }),
    );
  });
});
