import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../environments/environment';

export interface StockQuote {
  symbol: string;
  open: number;
  high: number;
  low: number;
  price: number;
  volume: number;
  latestTradingDay: string;
  previousClose: number;
  change: number;
  changePercent: string;
}

export interface StockDailyPoint {
  date: Date;
  high: number;
  low: number;
  close: number;
  average: number;
  volume: number;
}

type AlphaVantageResponse = Record<string, unknown>;
type GlobalQuotePayload = Record<string, string>;
type DailySeriesPayload = Record<string, Record<string, string>>;

@Injectable({ providedIn: 'root' })
export class StockService {
  private readonly http = inject(HttpClient);

  getQuote(symbol: string): Observable<StockQuote> {
    return this.request('GLOBAL_QUOTE', symbol).pipe(
      map((response) => {
        const quote = response['Global Quote'] as GlobalQuotePayload | undefined;
        if (!quote || Object.keys(quote).length === 0) {
          throw new Error(`No quote data returned for "${symbol}".`);
        }
        return {
          symbol: quote['01. symbol'],
          open: Number(quote['02. open']),
          high: Number(quote['03. high']),
          low: Number(quote['04. low']),
          price: Number(quote['05. price']),
          volume: Number(quote['06. volume']),
          latestTradingDay: quote['07. latest trading day'],
          previousClose: Number(quote['08. previous close']),
          change: Number(quote['09. change']),
          changePercent: quote['10. change percent'],
        };
      }),
    );
  }

  getDailySeries(symbol: string): Observable<StockDailyPoint[]> {
    return this.request('TIME_SERIES_DAILY', symbol, { outputsize: 'compact' }).pipe(
      map((response) => {
        const series = response['Time Series (Daily)'] as DailySeriesPayload | undefined;
        if (!series) {
          throw new Error(`No historical data returned for "${symbol}".`);
        }
        return Object.entries(series)
          .map(([date, values]) => {
            const high = Number(values['2. high']);
            const low = Number(values['3. low']);
            return {
              date: new Date(date),
              high,
              low,
              close: Number(values['4. close']),
              average: (high + low) / 2,
              volume: Number(values['5. volume']),
            };
          })
          .sort((a, b) => a.date.getTime() - b.date.getTime());
      }),
    );
  }

  private request(
    fn: string,
    symbol: string,
    extraParams: Record<string, string> = {},
  ): Observable<AlphaVantageResponse> {
    const params = new HttpParams({
      fromObject: {
        function: fn,
        symbol,
        apikey: environment.alphaVantageApiKey,
        ...extraParams,
      },
    });

    return this.http
      .get<AlphaVantageResponse>(environment.alphaVantageBaseUrl, { params })
      .pipe(map((response) => this.assertNoApiError(response)));
  }

  // AlphaVantage reports failures and throttling with HTTP 200 and a message body.
  private assertNoApiError(response: AlphaVantageResponse): AlphaVantageResponse {
    for (const key of ['Error Message', 'Note', 'Information'] as const) {
      const message = response[key];
      if (typeof message === 'string') {
        throw new Error(message);
      }
    }
    return response;
  }
}
