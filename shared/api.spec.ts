import { describe, expect, it } from 'vitest';
import { SYMBOL_PATTERN, normalizeSymbol } from './api.ts';

describe('symbols', () => {
  it.each([
    'AAPL',
    'BRK-B',
    '^GSPC',
    'EURUSD=X',
    '7203.T',
    'M&M.NS',
    'BTC-USD',
    'NIFTY_FIN_SERVICE.NS',
  ])('accepts %s', (symbol) => {
    expect(SYMBOL_PATTERN.test(symbol)).toBe(true);
    expect(normalizeSymbol(symbol)).toBe(symbol);
  });

  it.each(['', 'aapl', 'APPLE INC', '../etc/passwd', '<SCRIPT>', '.T', 'A'.repeat(21), 'AAPL\n'])(
    'rejects %j',
    (text) => {
      expect(SYMBOL_PATTERN.test(text)).toBe(false);
    },
  );

  it.each([
    [' aapl ', 'AAPL'],
    ['brk.b', 'BRK-B'],
    ['BRK/B', 'BRK-B'],
    ['bf.a', 'BF-A'],
    // Not share classes but stock exchanges.
    ['7203.t', '7203.T'],
    ['vod.l', 'VOD.L'],
  ])('turns %j into %s', (typed, symbol) => {
    expect(normalizeSymbol(typed)).toBe(symbol);
  });
});
