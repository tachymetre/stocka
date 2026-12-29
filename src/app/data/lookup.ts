import { normalizeSymbol } from '../../../shared/api';
import { DEFAULT_TIME_FRAME, parseTimeFrame } from '../chart/time-frame';
import type { TimeFrame } from '../chart/time-frame';

/** What someone asked to see. The address bar always holds the current one. */
export interface Lookup {
  readonly symbol: string;
  readonly frame: TimeFrame;
}

export function readLookup(query: string): Lookup | null {
  const parameters = new URLSearchParams(query);
  const symbol = normalizeSymbol(parameters.get('symbol') ?? '');
  return symbol ? { symbol, frame: parseTimeFrame(parameters.get('range')) } : null;
}

/** The other stocks in the chart. Spaces separate them, and those look like `+` in an address. */
export function readCompared(query: string): string[] {
  return readSymbols(new URLSearchParams(query).get('compare') ?? '');
}

/** A list of symbols, typed or from a link. The `&` of a company name alone is not one of them. */
export function readSymbols(text: string): string[] {
  return text.split(/[\s,]+/).map(normalizeSymbol).filter((symbol) => /\w/.test(symbol));
}

export function lookupUrl({ symbol, frame }: Lookup, compared: readonly string[] = []): string {
  const parameters = new URLSearchParams({ symbol });
  if (compared.length > 0) parameters.set('compare', compared.join(' '));
  if (frame !== DEFAULT_TIME_FRAME) parameters.set('range', frame);
  return `/?${parameters}`;
}
