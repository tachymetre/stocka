const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Building an `Intl.NumberFormat` is far more expensive than using one, so keep them. */
const priceFormats = new Map<number, Intl.NumberFormat>();

export function formatPrice(value: number, decimals = 2): string {
  let format = priceFormats.get(decimals);
  if (!format) {
    format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    priceFormats.set(decimals, format);
  }
  return format.format(value);
}

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 4 });
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** 4,012,345,000,000 as `4.012T`. */
export function formatCompact(value: number): string {
  return compact.format(value);
}

export function formatWhole(value: number): string {
  return whole.format(value);
}

/** A fraction as a percentage without sign: `0.0312` as `3.12%`. */
export function formatPercent(fraction: number): string {
  return `${formatPrice(Math.abs(fraction) * 100)}%`;
}

/** ▲ and ▼ say what the colours say, for readers who cannot tell the colours apart. */
export function changeArrow(change: number): string {
  return change > 0 ? '▲' : change < 0 ? '▼' : '■';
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
