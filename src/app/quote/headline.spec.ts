import { TestBed } from '@angular/core/testing';
import { MAX_OVERVIEWS } from '../../../shared/api';
import { sampleQuote } from '../../testing/fake-server';
import { change, find, render, textOf } from '../../testing/render';
import { LivePrices } from '../data/live-prices';
import { WatchlistStore } from '../data/watchlist-store';
import { Headline } from './headline';

const session = { start: 1_000_000, end: 1_023_400 };

describe('Headline', () => {
  it('shows name, price and the change since the previous close', () => {
    const quote = sampleQuote({ price: 273.5, previousClose: 270 });
    const page = render(Headline, { symbol: 'AAPL', quote });
    expect(textOf(find(page, 'h1'))).toBe('Apple Inc.');
    expect(textOf(page.nativeElement)).toContain('AAPL · NasdaqGS');
    expect(textOf(find(page, '[data-testid=price]'))).toBe('273.50');
    const element = find(page, '[data-testid=change]');
    expect(textOf(element)).toBe('▲ 3.50 (1.30%)');
    expect(element.className).toBe('up');
  });

  it.each([
    [265, '▼ 5.00 (1.85%)', 'down'],
    [270, '■ 0.00 (0.00%)', ''],
  ])('does not rely on colour for a price of %d', (price, text, className) => {
    const page = render(Headline, { symbol: 'AAPL', quote: sampleQuote({ price, previousClose: 270 }) });
    const element = find(page, '[data-testid=change]');
    expect(textOf(element)).toBe(text);
    expect(element.className).toBe(className);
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
    ['during the session', session.start, 'Live'],
    ['at the bell', session.end, 'Market closed'],
    ['before the session', session.start - 1, 'Market closed'],
  ])('knows whether the market is open %s', (_, now, expected) => {
    vi.spyOn(Date, 'now').mockReturnValue(now * 1000);
    const page = render(Headline, { symbol: 'AAPL', quote: sampleQuote({ session }) });
    expect(textOf(page.nativeElement)).toContain(`${expected} · Dec 23, 2026, 4:00 PM EST`);
  });

  it('has a button that pauses the prices of an open market', () => {
    vi.spyOn(Date, 'now').mockReturnValue(session.start * 1000);
    const page = render(Headline, { symbol: 'AAPL', quote: sampleQuote({ session }) });
    const button = find<HTMLButtonElement>(page, 'app-live-button button');
    expect(button.ariaPressed).toBe('true');
    button.click();
    page.detectChanges();
    expect(TestBed.inject(LivePrices).isPaused()).toBe(true);
    expect(button.ariaPressed).toBe('false');
    expect(button.title).toBe('Prices are paused');
    button.click();
    page.detectChanges();
    expect(button.ariaPressed).toBe('true');
  });

  it('names the symbol while the quote is on its way', () => {
    const page = render(Headline, { symbol: 'AAPL', quote: null });
    expect(textOf(find(page, 'h1'))).toBe('AAPL');
    expect(textOf(page.nativeElement)).toContain('Loading prices');
  });

  describe('the button for the watchlist', () => {
    const NVIDIA = sampleQuote({ symbol: 'NVDA', name: 'NVIDIA Corporation' });
    const show = (quote: typeof NVIDIA | null) => {
      const page = render(Headline, { symbol: 'NVDA', quote });
      return { page, button: find<HTMLButtonElement>(page, 'button') };
    };

    it('adds the stock with its name, and removes it again', () => {
      const { page, button } = show(NVIDIA);
      const store = TestBed.inject(WatchlistStore);
      expect(textOf(button)).toBe('☆ Watch');
      expect(button.ariaPressed).toBe('false');
      button.click();
      page.detectChanges();
      expect(store.stocks()[0]).toEqual({ symbol: 'NVDA', name: 'NVIDIA Corporation' });
      expect(textOf(button)).toBe('★ Watch');
      expect(button.ariaPressed).toBe('true');
      button.click();
      page.detectChanges();
      expect(store.has('NVDA')).toBe(false);
      expect(button.ariaPressed).toBe('false');
    });

    it('keeps its place free until it is known which stock this is', () => {
      const { page, button } = show(null);
      expect(button.style.visibility).toBe('hidden');
      change(page, { quote: NVIDIA });
      expect(button.style.visibility).toBe('');
    });

    it('has no use when the list is full, except to make room', () => {
      const store = TestBed.inject(WatchlistStore);
      for (let i = 0; i < MAX_OVERVIEWS; i++) store.add({ symbol: `S${i}`, name: '' });
      const { page, button } = show(NVIDIA);
      expect(button.disabled).toBe(true);
      expect(button.title).toBe('The watchlist is full');
      store.remove('S0');
      store.add({ symbol: 'AAPL', name: '' });
      change(page, { quote: sampleQuote({ symbol: 'AAPL' }) });
      expect(button.disabled).toBe(false);
      expect(button.title).toBe('Show this on the start page');
      button.click();
      change(page, { quote: NVIDIA });
      expect(button.disabled).toBe(false);
    });
  });
});
