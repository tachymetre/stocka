import { formatCompact, formatPrice } from '../shared/format';

/** As wide as a percentage on the axis can get. */
export const WIDEST_PERCENT = '-88.88%';
/** The only label next to the volume is a round number, like 500M. */
export const WIDEST_VOLUME = '888M';

/** Four digits at most, so that the axis never has to change its width. */
export function formatAxisPercent(value: number, decimals: number): string {
  const size = Math.abs(value);
  if (size >= 9_999.5) return `${formatCompact(value)}%`;
  const useful = size >= 999.95 ? 0 : size >= 99.995 ? 1 : 2;
  return `${formatPrice(value, Math.min(decimals, useful))}%`;
}

/**
 * Moves labels that would cover each other just far enough apart, up as much as down, but not
 * beyond `min` and `max`. Takes their positions in ascending order and keeps it.
 */
export function spreadOut(
  positions: readonly number[],
  gap: number,
  min = -Infinity,
  max = Infinity,
): number[] {
  // Without the gaps, labels that touch are labels at the same place: the middle of their group.
  const groups: { sum: number; count: number }[] = [];
  positions.forEach((position, i) => {
    let group = { sum: position - i * gap, count: 1 };
    for (;;) {
      const above = groups.at(-1);
      if (!above || above.sum / above.count <= group.sum / group.count) break;
      groups.pop();
      group = { sum: above.sum + group.sum, count: above.count + group.count };
    }
    groups.push(group);
  });
  return groups
    .flatMap(({ sum, count }) => new Array<number>(count).fill(sum / count))
    .map((middle, i, { length }) => {
      const above = i * gap;
      const below = (length - 1 - i) * gap;
      return Math.max(min + above, Math.min(max - below, middle + above));
    });
}
