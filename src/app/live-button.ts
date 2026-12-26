import { Component, inject } from '@angular/core';
import { LivePrices } from './data/live-prices';

/**
 * Shows that the prices follow the market, and pauses that for those who want to read in peace.
 * While there is nothing to follow, it shows its content instead.
 */
@Component({
  selector: 'app-live-button',
  template: `
    <!-- Whoever has paused the prices must be able to go on, also after the closing bell. -->
    @if (live.isOpen() || live.isPaused()) {
      <button
        type="button"
        [attr.aria-pressed]="!live.isPaused()"
        [title]="live.isPaused() ? 'Prices are paused' : 'Prices follow the market'"
        (click)="live.toggle()"
      >
        Live
      </button>
    } @else {
      <ng-content />
    }
  `,
})
export class LiveButton {
  protected readonly live = inject(LivePrices);
}
