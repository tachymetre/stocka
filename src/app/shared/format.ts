const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const THOUSANDS = /\B(?=(\d{3})+$)/g;
const UNITS = ['', 'K', 'M', 'B', 'T'];

/**
 * 1234.5 as `1,234.50`, just like `Intl.NumberFormat('en-US')`.
 *
 * The first use of `Intl` makes a browser load its language data. That takes 11
 * to 15 ms on a laptop, a third of the whole start-up, and all for a few commas.
 */
export function formatPrice(value: number, decimals = 2): string {
  const [whole, fraction] = value.toFixed(decimals).split('.');
  const grouped = whole.replace(THOUSANDS, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

export function formatWhole(value: number): string {
  return formatPrice(value, 0);
}

/** Four digits are enough for large numbers: 4,012,345,000,000 as `4.012T`. */
export function formatCompact(value: number): string {
  let unit = 0;
  let digits = Number(value.toPrecision(4));
  // Rounding comes first, or 999,960 would turn into 1000K instead of 1M.
  while (Math.abs(digits) >= 1000 && unit < UNITS.length - 1) {
    unit++;
    digits = Number((value / 1000 ** unit).toPrecision(4));
  }
  return digits + UNITS[unit];
}

/** A fraction as a percentage without sign: `0.0312` as `3.12%`. */
export function formatPercent(fraction: number): string {
  return `${formatPrice(Math.abs(fraction) * 100)}%`;
}

/** ▲ and ▼ say what the colours say, for readers who cannot tell the colours apart. */
export function changeArrow(change: number): string {
  return change > 0 ? '▲' : change < 0 ? '▼' : '■';
}

/** `▲ 3.12%`, or a dash when nobody knows. */
export function formatChange(change: number | null): string {
  return change === null ? '–' : `${changeArrow(change)} ${formatPercent(change)}`;
}

// Times of bars and quotes are exchange wall-clock seconds, so only UTC getters are right here.

export function formatDate(time: number): string {
  const date = new Date(time * 1000);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

export function formatDay(time: number): string {
  const date = new Date(time * 1000);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

export function formatMonth(time: number): string {
  return MONTHS[new Date(time * 1000).getUTCMonth()];
}

export function formatYear(time: number): string {
  return String(new Date(time * 1000).getUTCFullYear());
}

export function formatTime(time: number): string {
  const date = new Date(time * 1000);
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function formatDateTime(time: number): string {
  return `${formatDate(time)}, ${formatTime(time)}`;
}

/** Names a bar: `Dec 23, 12:58 PM` on an intraday chart, or else `Dec 23, 2026`. */
export function formatBarTime(time: number, intraday: boolean): string {
  return intraday ? `${formatDay(time)}, ${formatTime(time)}` : formatDate(time);
}
