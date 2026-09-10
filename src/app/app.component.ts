import { Component } from '@angular/core';
import { StockComponent } from './components/stock/stock.component';

@Component({
  selector: 'app-root',
  imports: [StockComponent],
  template: `
    <div class="container py-4">
      <header class="border-bottom pb-2 mb-4">
        <h2 class="text-body-secondary">Stocka</h2>
      </header>
      <main>
        <app-stock />
      </main>
    </div>
  `,
})
export class AppComponent {}
