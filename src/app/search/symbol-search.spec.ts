import { TestBed } from '@angular/core/testing';
import type { SearchMatch } from '../../../shared/api';
import { FakeServer, chartUrl, settle } from '../../testing/fake-server';
import { find, render, textOf } from '../../testing/render';
import { QuoteStore } from '../data/quote-store';
import { SymbolSearch } from './symbol-search';

const match = (symbol: string, name: string): SearchMatch => ({
  symbol,
  name,
  exchange: 'NasdaqGS',
  type: 'EQUITY',
});
const APPLE = match('AAPL', 'Apple Inc.');
const APPLIED = match('AMAT', 'Applied Materials, Inc.');
const AMAZON = match('AMZN', 'Amazon.com, Inc.');

let server: FakeServer;
let store: QuoteStore;
let page: ReturnType<typeof render<SymbolSearch>>;
let field: HTMLInputElement;
let isTouch: boolean;

beforeEach(() => {
  history.replaceState(null, '', '/');
  isTouch = false;
  vi.stubGlobal('matchMedia', () => ({ matches: isTouch }));
  server = new FakeServer();
  server.stock({ symbol: 'AAPL' });
  server.stock({ symbol: 'AMAT' });
  server.matches('a', [AMAZON, APPLE, APPLIED]);
  server.matches('app', [APPLE, APPLIED]);
  server.matches('aapl', [match('AAPL.MX', 'Apple Inc.'), APPLE]);
  store = TestBed.inject(QuoteStore);
  page = render(SymbolSearch);
  field = find<HTMLInputElement>(page, 'input');
  field.focus();
});

/** Types without pausing, and does not wait for suggestions. */
function type(text: string): void {
  field.value = text;
  field.dispatchEvent(new Event('input'));
}

/** Types and waits for suggestions. */
async function search(text: string): Promise<void> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  type(text);
  vi.advanceTimersByTime(200);
  vi.useRealTimers();
  await settle();
  await page.whenStable();
}

async function press(key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  field.dispatchEvent(event);
  // The browser submits the form when nothing prevents it.
  if (key === 'Enter' && !event.defaultPrevented) field.form!.requestSubmit();
  await page.whenStable();
  return event;
}

function options(): string[] {
  const elements = page.nativeElement.querySelectorAll('[role=option] strong');
  return [...elements].map((element) => textOf(element as Element));
}

function activeOption(): string | null {
  const id = field.getAttribute('aria-activedescendant');
  return id && textOf(page.nativeElement.querySelector(`#${id} strong`));
}

describe('SymbolSearch', () => {
  it('works as a plain form before the application has loaded', () => {
    const { action, method } = field.form!;
    expect(new URL(action).pathname).toBe('/');
    expect(method).toBe('get');
    expect(field.name).toBe('symbol');
    expect(textOf(field.labels![0])).toBe('Ticker symbol or company name');
  });

  describe('looking up', () => {
    it('takes exactly what was typed when Enter is pressed', async () => {
      type('aapl');
      await press('Enter');
      expect(store.lookup()).toEqual({ symbol: 'AAPL', frame: '1y' });
      expect(field.value).toBe('AAPL');
    });

    it('does the same with the button', async () => {
      type('brk.b');
      find(page, 'button', 'Look up').click();
      expect(store.lookup()!.symbol).toBe('BRK-B');
      await settle();
    });

    it('does not wait for suggestions', async () => {
      type('aapl');
      await press('Enter');
      await settle();
      expect(server.requests.some((url) => url.startsWith('/api/search'))).toBe(false);
      expect(options()).toEqual([]);
    });

    it('ignores an empty box', async () => {
      type('   ');
      await press('Enter');
      expect(store.lookup()).toBeNull();
    });

    it('selects the text, ready for the next symbol', async () => {
      type('aapl');
      await press('Enter');
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4]);
      expect(document.activeElement).toBe(field);
    });

    it('closes the keyboard of a phone instead', async () => {
      isTouch = true;
      type('aapl');
      await press('Enter');
      expect(document.activeElement).not.toBe(field);
    });

    it('names the stock on the page, wherever the lookup came from', async () => {
      store.lookUp('AMAT');
      await page.whenStable();
      expect(field.value).toBe('AMAT');
      history.replaceState(null, '', '/');
      store.openLocation();
      await page.whenStable();
      expect(field.value).toBe('');
    });
  });

  describe('suggestions', () => {
    it('appear while typing', async () => {
      expect(field.getAttribute('aria-expanded')).toBe('false');
      await search('app');
      expect(options()).toEqual(['AAPL', 'AMAT']);
      expect(field.getAttribute('aria-expanded')).toBe('true');
      expect(field.getAttribute('aria-controls')).toBe(find(page, '[role=listbox]').id);
      expect(activeOption()).toBeNull();
    });

    it('wait for a pause, and then ask once', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      for (const text of ['a', 'ap', 'app']) {
        type(text);
        vi.advanceTimersByTime(60);
      }
      vi.advanceTimersByTime(200);
      expect(server.requests).toEqual(['/api/search?q=app']);
    });

    it('narrow down without waiting for the next answer', async () => {
      await search('a');
      expect(options()).toEqual(['AMZN', 'AAPL', 'AMAT']);
      type('appl');
      await page.whenStable();
      expect(options()).toEqual(['AAPL', 'AMAT']);
    });

    it('show everything that was found for the text, also under another name', async () => {
      const found = [match('GOOP', 'Google Income ETF'), match('GOOG', 'Alphabet Inc.')];
      server.matches('google', found);
      await search('google');
      expect(options()).toEqual(['GOOP', 'GOOG']);
    });

    it('stay while typing on, whatever the accents and the punctuation', async () => {
      server.matches('coca', [match('KO', 'The Coca-Cola Company')]);
      await search('coca');
      type('coca cola');
      await page.whenStable();
      expect(options()).toEqual(['KO']);
      server.matches('nes', [match('NESN.SW', 'Nestlé S.A.')]);
      await search('nes');
      type('nestle s');
      await page.whenStable();
      expect(options()).toEqual(['NESN.SW']);
    });

    it('keep what was chosen when the next answer arrives', async () => {
      await search('a');
      server.matches('ap', [APPLIED, AMAZON, APPLE]);
      server.matches('app', [APPLIED]);
      for (const [text, chosen] of [['ap', 'AAPL'], ['app', null]]) {
        const release = server.hold(`/api/search?q=${text}`);
        await search(text!);
        while (activeOption() !== 'AAPL') await press('ArrowDown');
        release();
        await settle();
        await page.whenStable();
        expect(options()[0]).toBe('AMAT');
        expect(activeOption()).toBe(chosen);
      }
    });

    it('put the exact symbol first and fetch its chart right away', async () => {
      await search('aapl');
      expect(options()).toEqual(['AAPL', 'AAPL.MX']);
      expect(server.countOf(chartUrl('AAPL', '1y'))).toBe(1);
    });

    it('can be chosen with the arrow keys', async () => {
      await search('app');
      const event = await press('ArrowDown');
      expect(event.defaultPrevented).toBe(true);
      expect(activeOption()).toBe('AAPL');
      await press('ArrowDown');
      expect(activeOption()).toBe('AMAT');
      expect(server.countOf(chartUrl('AMAT', '1y'))).toBe(1);
      await press('Enter');
      expect(store.lookup()!.symbol).toBe('AMAT');
      expect(field.value).toBe('AMAT');
      expect(options()).toEqual([]);
    });

    it('lead back to the typed text at both ends', async () => {
      await search('app');
      await press('ArrowUp');
      expect(activeOption()).toBe('AMAT');
      await press('ArrowDown');
      expect(activeOption()).toBeNull();
      await press('Enter');
      expect(store.lookup()!.symbol).toBe('APP');
      await settle();
    });

    it('can be chosen with a click', async () => {
      await search('app');
      const option = find(page, '[role=option]');
      const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true });
      option.dispatchEvent(down);
      // Otherwise the box would lose the focus, and the list would close before the click.
      expect(down.defaultPrevented).toBe(true);
      option.click();
      expect(store.lookup()!.symbol).toBe('AAPL');
    });

    it('do not change what Enter does when they open below a resting mouse', async () => {
      await search('app');
      const second = page.nativeElement.querySelectorAll('[role=option]')[1];
      second.dispatchEvent(new PointerEvent('pointerenter'));
      expect(server.countOf(chartUrl('AMAT', '1y'))).toBe(1);
      await press('Enter');
      expect(store.lookup()!.symbol).toBe('APP');
      await settle();
    });

    it('close with Escape and open again with an arrow key', async () => {
      await search('app');
      await press('Escape');
      expect(options()).toEqual([]);
      expect(field.value).toBe('app');
      await press('ArrowDown');
      expect(options()).toEqual(['AAPL', 'AMAT']);
    });

    it('close when the focus leaves', async () => {
      await search('app');
      field.blur();
      await page.whenStable();
      expect(options()).toEqual([]);
    });

    it('come from memory the second time', async () => {
      await search('app');
      await search('a');
      type('app');
      await page.whenStable();
      expect(options()).toEqual(['AAPL', 'AMAT']);
      expect(server.countOf('/api/search?q=app')).toBe(1);
    });

    it('are not asked for any more when the search box has gone', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      type('app');
      page.destroy();
      vi.advanceTimersByTime(200);
      vi.useRealTimers();
      await settle();
      expect(server.requests).toEqual([]);
    });

    it('ignore an answer that arrives too late', async () => {
      const release = server.hold('/api/search?q=app');
      await search('app');
      type('amz');
      release();
      await settle();
      await page.whenStable();
      expect(options()).toEqual([]);
    });

    it('are not needed to look something up', async () => {
      server.fail('/api/search?q=app');
      await search('app');
      expect(options()).toEqual([]);
      type('aapl');
      await press('Enter');
      expect(store.lookup()!.symbol).toBe('AAPL');
    });
  });
});

describe('the search box for other stocks', () => {
  beforeEach(async () => {
    store.lookUp('AAPL', '5d');
    server.stock({ symbol: 'AMZN' });
    page = render(SymbolSearch, { compare: true });
    field = find<HTMLInputElement>(page, 'input');
    field.focus();
    await settle();
  });

  it('adds what was typed to the chart, and is empty for the next one', async () => {
    type('amat');
    await press('Enter');
    expect(store.lookup()!.symbol).toBe('AAPL');
    expect(store.comparison.symbols()).toEqual(['AMAT']);
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
    type('amzn');
    await press('Enter');
    expect(store.comparison.symbols()).toEqual(['AMAT', 'AMZN']);
  });

  it('suggests symbols, and gets the prices for the current time frame ready', async () => {
    await search('app');
    expect(options()).toEqual(['AAPL', 'AMAT']);
    const [, option] = page.nativeElement.querySelectorAll('[role=option]');
    option.dispatchEvent(new PointerEvent('pointerenter'));
    expect(server.countOf(chartUrl('AMAT', '5d'))).toBe(1);
    (option as HTMLElement).click();
    await page.whenStable();
    expect(store.comparison.symbols()).toEqual(['AMAT']);
    expect(options()).toEqual([]);
  });

  it('can be told apart from the other box by everyone', async () => {
    const other = render(SymbolSearch);
    await search('app');
    await press('ArrowDown');
    expect(field.id).toBe('compare');
    expect(textOf(find(page, 'label'))).toBe('Compare with');
    expect(find(page, 'label').getAttribute('for')).toBe('compare');
    expect(field.getAttribute('aria-controls')).toBe(find(page, '[role=listbox]').id);
    expect(field.getAttribute('aria-activedescendant')).toBe(find(page, '[aria-selected=true]').id);
    expect(find(other, 'input').getAttribute('aria-controls')).not.toBe(field.getAttribute('aria-controls'));
    expect(page.nativeElement.querySelector('[role=search]')).toBeNull();
  });

  it('says when there are enough', async () => {
    for (const symbol of ['AMAT', 'AMZN']) store.compareWith(symbol);
    await page.whenStable();
    expect(field.placeholder).toBe('Compare with…');
    store.compareWith('MSFT');
    await page.whenStable();
    expect(field.readOnly).toBe(true);
    expect(field.placeholder).toBe('No more than 4 stocks');
    store.stopComparing('AMZN');
    await page.whenStable();
    expect(field.readOnly).toBe(false);
  });
});
