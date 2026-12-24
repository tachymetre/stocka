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

export function lookupUrl({ symbol, frame }: Lookup): string {
  const parameters = new URLSearchParams({ symbol });
  if (frame !== DEFAULT_TIME_FRAME) parameters.set('range', frame);
  return `/?${parameters}`;
}
