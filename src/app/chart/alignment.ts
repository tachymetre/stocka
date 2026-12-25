/**
 * The price of another stock at every bar of this one: always the latest known at the end of the
 * bar, or `NaN` before the first. All times have to be of the same clock.
 *
 * @param reach How long a bar lasts, in seconds.
 */
export function pricesAt(
  slots: Float64Array,
  reach: number,
  time: Float64Array,
  close: Float64Array,
): Float64Array {
  const prices = new Float64Array(slots.length);
  let latest = NaN;
  let next = 0;
  for (let i = 0; i < slots.length; i++) {
    const end = slots[i] + reach;
    while (next < time.length && time[next] < end) latest = close[next++];
    prices[i] = latest;
  }
  return prices;
}
