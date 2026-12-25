import {
  ApplicationRef,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { LivePrices } from './app/data/live-prices';
import { QuoteStore } from './app/data/quote-store';

const searchField = () => document.querySelector<HTMLInputElement>('#symbol');

// The prerendered page can be typed into before this code has loaded, and Angular
// is about to replace it. Whatever is in the search box by now has to survive that.
const early = searchField();
const typed = early?.value ?? '';
const hadFocus = early !== null && early === document.activeElement;

bootstrapApplication(App, {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideAppInitializer(() => {
      const store = inject(QuoteStore);
      // The first lookup started when the page was opened.
      store.openLocation(0);
      inject(LivePrices).start();
      const app = inject(ApplicationRef);
      window.addEventListener('popstate', () => {
        store.openLocation();
        // The browser is about to scroll to where someone has left this page. It has to be there.
        app.tick();
      });
    }),
  ],
})
  .then(() => {
    delete document.documentElement.dataset['view'];
    const field = searchField();
    if (field && hadFocus) field.focus();
    if (field && typed) {
      field.value = typed;
      field.dispatchEvent(new Event('input'));
    }
    // Shows up in the browser's profiler, and tells the end-to-end tests when to start.
    performance.mark('interactive');
  })
  .catch((error: unknown) => console.error(error));
