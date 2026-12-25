import { Component } from '@angular/core';
import { LookupLink } from './search/lookup-link';

/** What the page shows before the first lookup. */
@Component({
  selector: 'app-welcome',
  imports: [LookupLink],
  template: `
    <h1>Look up a stock</h1>
    <p>
      Type a ticker symbol and press Enter to see its price chart, highs and lows, and key figures.
      Company names work too.
    </p>
    <ul class="examples" aria-label="Examples">
      @for (example of examples; track example.symbol) {
        <li>
          <a [appLookup]="example.symbol"><strong>{{ example.symbol }}</strong> {{ example.name }}</a>
        </li>
      }
      <li>
        <a appLookup="AAPL" [compared]="others"><strong>AAPL, MSFT, GOOG</strong> in one chart</a>
      </li>
    </ul>
  `,
})
export class Welcome {
  protected readonly examples = [
    { symbol: 'AAPL', name: 'Apple' },
    { symbol: 'MSFT', name: 'Microsoft' },
    { symbol: 'GOOG', name: 'Alphabet' },
    { symbol: 'SPY', name: 'S&P 500 ETF' },
    { symbol: '^GSPC', name: 'S&P 500 index' },
    { symbol: 'BTC-USD', name: 'Bitcoin' },
  ];
  protected readonly others = ['MSFT', 'GOOG'];
}
