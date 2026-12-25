import { isOpen, tradedNow } from './trading-hours';

const NEW_YORK = { start: 10_000, end: 20_000 };
const TOKYO = { start: 0, end: 5_000 };

describe('isOpen', () => {
  it('is true from the opening until the closing bell', () => {
    const at = [9_999, 10_000, 19_999, 20_000];
    expect(at.map((now) => isOpen(NEW_YORK, now))).toEqual([false, true, true, false]);
    expect(isOpen(null, 15_000)).toBe(false);
  });
});

describe('tradedNow', () => {
  const sessions = { AAPL: NEW_YORK, '7203.T': TOKYO, NEW: null };
  const symbols = Object.keys(sessions) as (keyof typeof sessions)[];
  const at = (now: number) => tradedNow(symbols, (symbol) => sessions[symbol], now);

  it('leaves out exchanges that are closed', () => {
    expect(at(4_000)).toEqual(['7203.T']);
    expect(at(15_000)).toEqual(['AAPL']);
  });

  it('waits half an hour for the last prices of a day', () => {
    expect(at(20_000 + 1_799)).toEqual(['AAPL']);
    expect(at(5_000 + 1_799)).toEqual(['7203.T']);
  });

  it('is nothing when everything is closed', () => {
    expect(at(8_000)).toEqual([]);
    expect(at(20_000 + 1_800)).toEqual([]);
  });
});
