import { TIME_FRAMES } from '../chart/time-frame';
import { lookupUrl, readLookup } from './lookup';

describe('lookups in the address bar', () => {
  it.each([
    ['?symbol=AAPL', { symbol: 'AAPL', frame: '1y' }],
    ['?symbol=aapl&range=5d', { symbol: 'AAPL', frame: '5d' }],
    ['?symbol=%5EGSPC&range=max', { symbol: '^GSPC', frame: 'max' }],
    // What a form sends when someone types before the application has loaded.
    ['?symbol=+brk.b+', { symbol: 'BRK-B', frame: '1y' }],
    ['?symbol=AAPL&range=nonsense', { symbol: 'AAPL', frame: '1y' }],
  ])('reads %s', (query, expected) => {
    expect(readLookup(query)).toEqual(expected);
  });

  it.each(['', '?symbol=', '?symbol=%20%20', '?range=5d'])('finds no lookup in %j', (query) => {
    expect(readLookup(query)).toBeNull();
  });

  it('leaves the default time frame out', () => {
    expect(lookupUrl({ symbol: 'AAPL', frame: '1y' })).toBe('/?symbol=AAPL');
    expect(lookupUrl({ symbol: 'AAPL', frame: '1d' })).toBe('/?symbol=AAPL&range=1d');
  });

  it.each(['^GSPC', 'EURUSD=X', 'M&M.NS', '7203.T'])('survives a round trip with %s', (symbol) => {
    for (const { id: frame } of TIME_FRAMES) {
      const url = new URL(lookupUrl({ symbol, frame }), 'http://localhost');
      expect(readLookup(url.search)).toEqual({ symbol, frame });
    }
  });
});
