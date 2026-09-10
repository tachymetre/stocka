import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { StockQuote, StockService } from '../../services';
import { StockVisualizerComponent } from '../stock-visualizer';

@Component({
  selector: 'app-stock',
  imports: [FormsModule, StockVisualizerComponent],
  template: `
    <h1 class="h3 mb-3">Stock Information Lookup</h1>

    <div class="mb-3">
      <label class="form-label" for="stockInput">Stock Symbol</label>
      <input
        id="stockInput"
        type="text"
        class="form-control"
        placeholder="ex: AAPL, GOOG, etc"
        autocomplete="off"
        [(ngModel)]="requestSymbol"
      />
    </div>

    <div class="d-flex gap-2">
      <button
        class="btn btn-success"
        type="button"
        title="Show a graph of the requested symbol"
        [disabled]="!requestSymbol().trim()"
        (click)="visualizeData()"
      >
        Visualize Data
      </button>
      <button
        class="btn btn-outline-secondary"
        type="button"
        title="Download details into CSV"
        [disabled]="!requestSymbol().trim() || isDownloading()"
        (click)="getStockData()"
      >
        Get Details
      </button>
    </div>

    @if (errorMessage(); as message) {
      <p class="alert alert-danger mt-3">{{ message }}</p>
    }

    @if (chartSymbol(); as symbol) {
      <app-stock-visualizer [symbol]="symbol" />
    }
  `,
})
export class StockComponent {
  private readonly stockService = inject(StockService);

  readonly requestSymbol = signal('');
  readonly chartSymbol = signal('');
  readonly errorMessage = signal('');
  readonly isDownloading = signal(false);

  visualizeData(): void {
    const symbol = this.normalizedSymbol();
    if (!symbol) {
      return;
    }
    this.errorMessage.set('');
    this.chartSymbol.set(symbol);
  }

  getStockData(): void {
    const symbol = this.normalizedSymbol();
    if (!symbol) {
      return;
    }

    this.errorMessage.set('');
    this.isDownloading.set(true);
    this.stockService.getQuote(symbol).subscribe({
      next: (quote) => {
        this.isDownloading.set(false);
        this.downloadCsv(quote);
      },
      error: (error: Error) => {
        this.isDownloading.set(false);
        this.errorMessage.set(error.message);
      },
    });
  }

  private normalizedSymbol(): string {
    return this.requestSymbol().trim().toUpperCase();
  }

  private downloadCsv(quote: StockQuote): void {
    const rows = Object.entries(quote).map(
      ([key, value]) => `${this.escapeCsv(key)},${this.escapeCsv(String(value))}`,
    );
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `stock_summary_${quote.symbol}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    // Revoking synchronously can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url));
  }

  // Guards against both CSV quoting issues and spreadsheet formula injection.
  private escapeCsv(value: string): string {
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  }
}
