import { Component } from '@angular/core';
import { LookupLink } from './search/lookup-link';
import { Watchlist } from './watchlist';

/** The start page. */
@Component({
  selector: 'app-welcome',
  imports: [LookupLink, Watchlist],
  template: `
    <h1>Look up a stock</h1>
    <p>
      Type a ticker symbol and press Enter to see its price chart, highs and lows, and key figures.
      Company names work too. Or
      <a appLookup="AAPL" [compared]="others">compare Apple, Microsoft and Alphabet</a>
      in one chart.
    </p>
    <app-watchlist />
  `,
})
export class Welcome {
  protected readonly others = ['MSFT', 'GOOG'];
}
