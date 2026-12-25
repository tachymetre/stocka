import { sampleQuote } from '../../testing/fake-server';
import { find, render, textOf } from '../../testing/render';
import { Headline } from './headline';

const session = { start: 1_000_000, end: 1_023_400 };

describe('Headline', () => {
  it('shows name, price and the change since the previous close', () => {
    const quote = sampleQuote({ price: 273.5, previousClose: 270 });
    const page = render(Headline, { symbol: 'AAPL', quote });
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    expect(textOf(page.nativeElement)).toContain('AAPL · NasdaqGS');
    expect(textOf(find(page, '[data-testid=price]'))).toBe('273.50');
    const change = find(page, '[data-testid=change]');
    expect(textOf(change)).toBe('▲ 3.50 (1.30%)');
    expect(change.className).toBe('up');
  });

  it.each([
    [265, '▼ 5.00 (1.85%)', 'down'],
    [270, '■ 0.00 (0.00%)', ''],
  ])('does not rely on colour for a price of %d', (price, text, className) => {
    const page = render(Headline, { symbol: 'AAPL', quote: sampleQuote({ price, previousClose: 270 }) });
    const change = find(page, '[data-testid=change]');
    expect(textOf(change)).toBe(text);
    expect(change.className).toBe(className);
  });

  // A new listing has no previous close, and in April 2020, oil once closed below zero.
  it.each([null, 0, -37.63])('leaves the change out for a previous close of %s', (previousClose) => {
    const page = render(Headline, { symbol: 'NEW', quote: sampleQuote({ previousClose }) });
    expect(page.nativeElement.querySelector('[data-testid=change]')).toBeNull();
  });

  it('uses the decimals of the instrument', () => {
    const quote = sampleQuote({ price: 1.17821, previousClose: 1.1762, decimals: 4 });
    const page = render(Headline, { symbol: 'EURUSD=X', quote });
    expect(textOf(find(page, '[data-testid=price]'))).toBe('1.1782');
    expect(textOf(find(page, '[data-testid=change]'))).toBe('▲ 0.0020 (0.17%)');
  });

  it.each([
    ['during the session', session.start, 'Market open'],
    ['at the bell', session.end, 'Market closed'],
    ['before the session', session.start - 1, 'Market closed'],
  ])('knows whether the market is open %s', (_, now, expected) => {
    vi.spyOn(Date, 'now').mockReturnValue(now * 1000);
    const page = render(Headline, { symbol: 'AAPL', quote: sampleQuote({ session }) });
    expect(textOf(page.nativeElement)).toContain(`${expected} · Dec 23, 2026, 4:00 PM EST`);
  });

  it('names the symbol while the quote is on its way', () => {
    const page = render(Headline, { symbol: 'AAPL', quote: null });
    expect(textOf(find(page, 'h1'))).toBe('AAPL');
    expect(textOf(page.nativeElement)).toContain('Loading prices');
  });
});
