/**
 * How many neighbouring bars to draw as one so that each is at least `minWidth`
 * wide. Always a power of two: zooming in then splits buckets in half instead of
 * shuffling bars between them.
 */
export function bucketSize(barWidth: number, minWidth: number): number {
  return barWidth >= minWidth ? 1 : 2 ** Math.ceil(Math.log2(minWidth / barWidth));
}

/**
 * Picks the bars that matter at the current resolution: the lowest and highest
 * of every bucket, in order, plus both ends. The drawn line looks the same as
 * with all bars, because the rest would fall on pixels that are already covered.
 *
 * Buckets start at multiples of `size` rather than at `from`, so a line does not
 * shimmer while it is dragged. Writes indices to `out` and returns their number.
 */
export function decimate(
  values: Float64Array,
  from: number,
  to: number,
  size: number,
  out: Int32Array,
): number {
  let count = 0;
  if (size <= 2) {
    for (let i = from; i < to; i++) out[count++] = i;
    return count;
  }

  if (from < to) out[count++] = from;
  for (let start = from; start < to; ) {
    const end = Math.min(to, (Math.floor(start / size) + 1) * size);
    let lowest = start;
    let highest = start;
    for (let i = start + 1; i < end; i++) {
      if (values[i] < values[lowest]) lowest = i;
      else if (values[i] > values[highest]) highest = i;
    }
    const first = Math.min(lowest, highest);
    const second = Math.max(lowest, highest);
    if (first > out[count - 1]) out[count++] = first;
    if (second > out[count - 1]) out[count++] = second;
    start = end;
  }
  if (count > 0 && out[count - 1] < to - 1) out[count++] = to - 1;
  return count;
}
