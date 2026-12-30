import { TIME_FRAMES } from '../chart/time-frame';
import { lookupUrl, readCompared, readLookup } from './lookup';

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

  it.each([
    ['?symbol=AAPL&compare=MSFT+GOOG', ['MSFT', 'GOOG']],
    ['?compare=msft%20brk.b', ['MSFT', 'BRK-B']],
    // Typed by hand.
    ['?compare=MSFT,GOOG,+SPY,', ['MSFT', 'GOOG', 'SPY']],
    // Company names have such signs, symbols have at least one letter.
    ['?compare=AT%26T+%26+M%26M.NS+-', ['AT&T', 'M&M.NS']],
    ['?symbol=AAPL&compare=', []],
    ['?symbol=AAPL', []],
  ])('reads the other stocks in %s', (query, expected) => {
    expect(readCompared(query)).toEqual(expected);
  });

  it('writes the other stocks so that people can read them', () => {
    const url = lookupUrl({ symbol: 'AAPL', frame: '5y' }, ['MSFT', '^GSPC']);
    expect(url).toBe('/?symbol=AAPL&compare=MSFT+%5EGSPC&range=5y');
    expect(readCompared(new URL(url, 'http://localhost').search)).toEqual(['MSFT', '^GSPC']);
  });

  it.each(['^GSPC', 'EURUSD=X', 'M&M.NS', '7203.T'])('survives a round trip with %s', (symbol) => {
    for (const { id: frame } of TIME_FRAMES) {
      const url = new URL(lookupUrl({ symbol, frame }), 'http://localhost');
      expect(readLookup(url.search)).toEqual({ symbol, frame });
    }
  });
});
