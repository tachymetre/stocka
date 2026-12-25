import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FakeServer, chartUrl, settle } from '../../testing/fake-server';
import { find, render } from '../../testing/render';
import { QuoteStore } from '../data/quote-store';
import { LookupLink } from './lookup-link';

@Component({
  selector: 'app-test-page',
  imports: [LookupLink],
  template: `
    <a appLookup="^GSPC">S&amp;P 500</a>
    <a appLookup="AAPL" [compared]="['MSFT', '^GSPC']">Apple and others</a>
  `,
})
class TestPage {}

let server: FakeServer;
let store: QuoteStore;
let page: ReturnType<typeof render<TestPage>>;
let link: HTMLAnchorElement;

beforeEach(() => {
  history.replaceState(null, '', '/');
  server = new FakeServer();
  server.stock({ symbol: '^GSPC' });
  store = TestBed.inject(QuoteStore);
  page = render(TestPage);
  link = find<HTMLAnchorElement>(page, 'a');
});

/** Clicks the link and tells whether the browser would have followed it. */
function follows(options: MouseEventInit = {}): boolean {
  let isLeftToBrowser = false;
  const catchIt = (event: Event) => {
    isLeftToBrowser = !event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener('click', catchIt, { once: true });
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...options }));
  return isLeftToBrowser;
}

describe('LookupLink', () => {
  it('is a real link that also works in a new tab', () => {
    expect(link.getAttribute('href')).toBe('/?symbol=%5EGSPC');
  });

  it('opens the stock without loading the page again', async () => {
    expect(follows()).toBe(false);
    expect(store.lookup()).toEqual({ symbol: '^GSPC', frame: '1y' });
    await settle();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }])(
    'leaves a click with %j to the browser',
    (options) => {
      expect(follows(options)).toBe(true);
      expect(store.lookup()).toBeNull();
    },
  );

  it.each(['pointerenter', 'focus'])('fetches the prices on %s', (type) => {
    link.dispatchEvent(new Event(type));
    expect(server.requests).toEqual([chartUrl('^GSPC', '1y')]);
  });

  it('can lead to several stocks in one chart', async () => {
    link = find<HTMLAnchorElement>(page, 'a', 'Apple and others');
    expect(link.getAttribute('href')).toBe('/?symbol=AAPL&compare=MSFT+%5EGSPC');
    link.dispatchEvent(new Event('pointerenter'));
    expect(server.requests).toEqual(['AAPL', 'MSFT', '^GSPC'].map((symbol) => chartUrl(symbol, '1y')));
    expect(follows()).toBe(false);
    expect(store.comparison.symbols()).toEqual(['MSFT', '^GSPC']);
    expect(location.search).toBe('?symbol=AAPL&compare=MSFT+%5EGSPC');
    await settle();
  });
});
