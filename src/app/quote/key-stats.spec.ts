import type { QuoteDetails } from '../../../shared/api';
import { sampleDetails, sampleQuote } from '../../testing/fake-server';
import { catchDownloads, change, find, readList, render } from '../../testing/render';
import { KeyStats } from './key-stats';

const ready = (details?: Partial<QuoteDetails>) => ({ state: 'ready', value: sampleDetails(details) });

describe('KeyStats', () => {
  it('shows all figures', () => {
    const page = render(KeyStats, { quote: sampleQuote(), details: ready() });
    expect(readList(page)).toEqual({
      'Previous close': '270.00',
      Open: '271.00',
      'Day low – high': '269.00 – 275.00',
      '52-week low – high': '200.00 – 300.00',
      Bid: '273.40',
      Ask: '273.60',
      Volume: '59,554,756',
      'Average volume': '48,210,000',
      'Market cap': '4.012T',
      Beta: '1.11',
      'P/E ratio (12 months)': '36.62',
      'EPS (12 months)': '7.47',
      'Dividend (yield)': '1.04 (0.38%)',
      'Ex-dividend date': 'Nov 9, 2026',
      'Next earnings': 'Jan 28, 2027',
      '1-year target': '287.71',
      Sector: 'Technology',
      Industry: 'Consumer Electronics',
    });
  });

  it('fills in what it has while the rest is on its way', () => {
    const page = render(KeyStats, { quote: null, details: { state: 'loading' } });
    expect(new Set(Object.values(readList(page)))).toEqual(new Set(['']));
    const rows = Object.keys(readList(page)).length;

    change(page, { quote: sampleQuote() });
    expect(readList(page)).toMatchObject({ Open: '271.00', 'Market cap': '' });
    // Every row is there from the start, so nothing below has to move.
    expect(Object.keys(readList(page))).toHaveLength(rows);
  });

  it('marks what does not exist for an instrument', () => {
    const quote = sampleQuote({ open: null, volume: null, dayLow: null, yearHigh: null });
    const none = Object.fromEntries(Object.keys(sampleDetails()).map((key) => [key, null]));
    const page = render(KeyStats, { quote, details: ready(none) });
    const { 'Previous close': close, ...rest } = readList(page);
    expect(close).toBe('270.00');
    expect(new Set(Object.values(rest))).toEqual(new Set(['–']));
  });

  it('shows a dividend without its yield', () => {
    const page = render(KeyStats, { quote: sampleQuote(), details: ready({ dividendYield: null }) });
    expect(readList(page)['Dividend (yield)']).toBe('1.04');
  });

  it.each([
    [269, '0'],
    [272, '0.5'],
    [275, '1'],
    // The last trade can be newer than the high of the day.
    [280, '1'],
  ])('marks where a price of %d is between low and high', (price, position) => {
    const page = render(KeyStats, { quote: sampleQuote({ price }), details: ready() });
    expect(find(page, '.position').style.getPropertyValue('--at')).toBe(position);
  });

  it('puts the mark in the middle when low and high are the same', () => {
    const quote = sampleQuote({ price: 10, dayLow: 10, dayHigh: 10 });
    const page = render(KeyStats, { quote, details: ready() });
    expect(find(page, '.position').style.getPropertyValue('--at')).toBe('0.5');
  });

  it('offers another try when the details failed', () => {
    const page = render(KeyStats, { quote: sampleQuote(), details: { state: 'failed' } });
    const retried = vi.fn();
    page.componentInstance.retry.subscribe(retried);
    expect(readList(page)).toMatchObject({ Open: '271.00', 'Market cap': '–' });
    find(page, 'button', 'Try again').click();
    expect(retried).toHaveBeenCalledOnce();
  });

  it('saves the figures as a file', async () => {
    const files = catchDownloads();
    const page = render(KeyStats, { quote: sampleQuote(), details: ready() });
    find(page, 'button', 'Download CSV').click();
    expect(files[0].name).toBe('stock_summary_AAPL.csv');
    const lines = (await files[0].text).split('\r\n');
    expect(lines[0]).toBe('"field","value"');
    expect(lines).toContain('"price",273.5');
    expect(lines).toContain('"time","Dec 23, 2026, 4:00 PM EST"');
    expect(lines).toContain('"marketCap",4012345000000');
    expect(lines).toContain('"earningsDate","Jan 28, 2027"');
  });

  it('also saves them without details, but not without a quote', async () => {
    const files = catchDownloads();
    const page = render(KeyStats, { quote: null, details: { state: 'loading' } });
    const button = find<HTMLButtonElement>(page, 'button', 'Download CSV');
    expect(button.disabled).toBe(true);
    change(page, { quote: sampleQuote() });
    button.click();
    expect(await files[0].text).toContain('"price",273.5');
  });
});
