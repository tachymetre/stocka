import { Component, inject } from '@angular/core';
import { LivePrices } from './data/live-prices';

/** Shows that the prices follow the market, and pauses that for those who want to read in peace. */
@Component({
  selector: 'app-live-button',
  template: `
    <button
      type="button"
      [attr.aria-pressed]="!live.isPaused()"
      [title]="live.isPaused() ? 'Prices are paused' : 'Prices follow the market'"
      (click)="live.toggle()"
    >
      Live
    </button>
  `,
})
export class LiveButton {
  protected readonly live = inject(LivePrices);
}
