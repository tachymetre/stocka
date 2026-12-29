# Stocka — Stock symbol lookup

[![Tests](https://github.com/tachymetre/stocka/actions/workflows/test.yml/badge.svg)](https://github.com/tachymetre/stocka/actions/workflows/test.yml)

Type a ticker symbol, press Enter, and see the stock: price chart, highs and lows, key figures and
price history. **Stocka** is a small portfolio project with one priority: speed.

It is built with [Angular](https://angular.dev/) 22 (zoneless, signals) and a small
[Node.js](https://nodejs.org/) server without any dependencies. Prices come from Yahoo Finance.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/stock-dark.webp">
  <img src="docs/stock-light.webp" alt="Apple's price chart over one year with a mark for each dividend. Someone points at one of them and reads “Dividend 0.27 USD”, with the prices of that day above the chart, the volume below it, and a strip with the whole history">
</picture>

<sub>Real prices, on the evening of December 24, 2026.</sub>

## Getting started

You need Node.js `^22.22.3 || ^24.15.0 || >=26.0.0` (see [.nvmrc](.nvmrc)). There is no API key to
apply for.

```bash
git clone https://github.com/tachymetre/stocka.git
cd stocka
npm install
npm start
```

This opens `http://localhost:4200/`. Without internet, or when Yahoo has a bad day, use
`npm run start:offline`: the same app and the same server, with simulated prices. The server uses
port 3000. If that is taken, set the environment variable `API_PORT` to another number.

To see it at full speed, run the production build at `http://localhost:3000/`:

```bash
npm run build
npm run serve
```

| Command                 | Description                                                    |
| ----------------------- | -------------------------------------------------------------- |
| `npm start`             | Server and app for development, with live reload               |
| `npm run start:offline` | The same with simulated prices                                 |
| `npm run build`         | Production build into `dist/stocka`                            |
| `npm run serve`         | Serve the production build and the API                         |
| `npm test`              | Type checks, unit, component and server tests                  |
| `npm run e2e`           | End-to-end tests in Chromium                                   |
| `npm run e2e:ui`        | The same, in Playwright's interactive window                   |
| `npm run check:live`    | Ask the real Yahoo for one of everything and check the answers |

## What it does

- **Look up** stocks, funds, indices, currencies and cryptocurrencies by symbol or company name,
  with suggestions while typing.
- **Watchlist** on the start page: each stock with its price, the change of the day and a tiny chart
  of the past year. The button "Watch" on the page of a stock adds it. The list is saved in the
  browser, so it needs no account.
- **Live prices.** While a market is open, the watchlist, the headline and the chart follow it on
  their own. The button "Live" pauses that.
- **Eight time frames** from one day to the full history, as a line or as candles.
- **Compare** up to four stocks in one chart, in percent and across time zones.
- **Linear or logarithmic scale.** On the second one, the same height is always the same change in
  percent. That keeps decades readable, and stocks that grew at very different speeds comparable.
- **Indicators**: moving averages of 50 and 200 bars, and the relative strength index (RSI).
- **Dividends and splits** as small marks below the prices, for the whole history. Point at one to
  see what was paid, or how a stock was split.
- **Zoom and move** with the wheel, by dragging, pinching, double-clicking, with buttons or the
  keyboard, or by moving the window in the strip that shows the whole history.
- **Highs, lows and change** of whatever is visible, and all values of the day under the pointer.
- **Key figures**: day and 52-week range, volume, market cap, P/E, dividend, next earnings and more.
- **Price history** as a table that follows the chart, and CSV downloads of what is on screen.
- **Links** for each stock and time frame, Back and Forward, and links that open in new tabs.
- **Dark mode, phones, screen readers**, and text in the size that is set in the browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/watchlist-dark.webp">
  <img src="docs/watchlist-light.webp" width="750" alt="The start page with a watchlist: nine stocks, funds, indices and currencies, each with a tiny chart of the past year, its price and the change of the day. The price of Bitcoin has a green background, because it has just gone up">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/compare-dark.webp">
  <img src="docs/compare-light.webp" alt="Four lines in one chart: how much Apple, Microsoft, Nvidia and the S&P 500 have gained or lost since the start of the year shown, each with its name at the end of its line">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/log-dark.webp">
  <img src="docs/log-light.webp" alt="The same four on a logarithmic scale since 1980: all lines rise steadily from 0%, up to several hundred thousand percent, and every one of them can be followed">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/indicators-dark.webp">
  <img src="docs/indicators-light.webp" alt="Apple as a candle chart over one year with two moving averages, the volume, and the relative strength index in a pane of its own">
</picture>

<img src="docs/phone.webp" width="280" alt="Microsoft as a candle chart over six months on a phone">

## How fast it is

Compared with the version before the rewrite, which drew SVG charts with D3 and used Bootstrap:

|                                                     | Before  | After   |
| --------------------------------------------------- | ------- | ------- |
| Start page on a slow phone, until it can be read    | 1160 ms | 280 ms  |
| Download for the start page                         | 125 KB  | 74 KB   |
| JavaScript and CSS after unpacking                  | 522 KB  | 220 KB  |
| Show the full history (46 years, 12,000 days)       | 204 ms  | 20 ms   |
| One step of zooming in the full history             | 52 ms   | 1.8 ms  |

In the running app, a stock that was looked up before takes 2 to 4 ms to draw again, so it is there
with the next frame. A new one is on screen 25 to 40 ms after pressing Enter, plus the time that
Yahoo needs to answer. Often nobody notices that time either, because the server already asks Yahoo
while the symbol is being typed. With the real Yahoo and a third of a second between the last letter
and Enter, a new stock was on screen after 31 ms; with 150 ms in between, after 98 ms. Zooming runs
at 60 frames per second, no matter how many days are visible.

[Lighthouse](https://developer.chrome.com/docs/lighthouse/) gives 100 of 100 points in every
category, both for the start page and for a stock, on a phone and on a desktop. There is one
exception: a stock on a phone gets 98 to 100 points for speed, because Lighthouse also counts the
full history, which the page loads in the background.

<details>
<summary>How this was measured</summary>

Production builds of both versions in Chromium 159 on the same machine, with simulated prices;
medians of 5 to 7 runs. "Slow phone" is Chrome's throttling to 1.6 Mbit/s with 150 ms latency and a
four times slower processor. The time is that of the largest contentful paint. "Show the full
history" is the time from the click until the next frame is painted. For the old version, with
11,600 days, it includes reading the prepared answer. A step of zooming counts script, style and
layout, and so does a new price. Lighthouse 13.9 ran with its default settings. The old version had
no server of its own and was served with gzip; with Brotli, which the new server uses, its download
would have been about 106 KB.

With the real Yahoo, 12 and 8 different stocks were typed, one letter every 130 ms. The times are
medians, from pressing Enter until the chart was painted. Yahoo itself took 60 to 140 ms for a year
of prices.

</details>

## Why it is fast

**The page is there before the application.** The start page is prerendered with its styles inside,
so the first response can be painted. A tiny inline script requests the prices of the watchlist or of
a linked stock while the browser is still downloading the application, so they can be part of its
first picture. Typing and pressing Enter work from the first moment, too, because the search box is a
plain HTML form.

**The script is compiled while it downloads.** Usually, a browser compiles each function when it is
first called. A comment in the first line, which the server adds, makes Chrome do all of that in the
background. With a four times slower processor, a linked stock is on screen after 360 instead of
510 ms.

**Most of the work is done before Enter.** As soon as the letters in the search box could be a
symbol, the server asks Yahoo for its chart, together with the suggestions. And the page for the
first stock is built while the start page has nothing to do, so a lookup only has to fill it in.

**The whole watchlist is one request.** The answer has a line for each stock, and each line leaves
the server as soon as it is ready, so a slow stock keeps nobody waiting. With the real Yahoo and
nothing in memory, six stocks are there after 0.4 seconds and a full list of 30 after less than one.
By then, the server also has all their charts in memory, ready for the next click.

**The chart is a canvas.** It has no element per bar, draws at most once per frame, and combines the
days that share a pixel into their high and low. That is why 46 years cost about as much as one, and
why the S&P 500 since 1927, almost 25,000 days, is there 21 ms after the click. Everything around
the chart, like the table, only follows when zooming pauses.

**Few requests, little data.** The server sends whole numbers and only the difference between one day
and the next. That makes 12,000 days 130 KB instead of 270 KB, both compressed. Everything from six
months up is cut from the same data, so switching between those time frames needs no request at all.
Dividends and splits come along with the prices: 66 bytes for a year of Apple, and 0.5 KB for its
full history.

**Comparing stocks costs next to nothing.** Every stock comes in the same small answer as on its own
page and stays in the same memory. The browser lays them on top of each other: for each bar of the
first stock, it takes the latest price that the others had at that moment. This takes 0.15 ms for 46
years. Drawing four full histories instead of one adds 0.6 ms per frame. Indicators are calculated in
the browser as well: both averages and the RSI of 46 years take 0.3 ms.

**Nobody waits twice.** The browser and the server each remember what they have seen, show it at
once, and refresh it in the background. While Yahoo is out of reach, the server shows the last prices
it knows, for up to a day. When ten people ask for the same stock at the same time, Yahoo is asked
once. A remembered answer leaves the server in less than half a millisecond.

**Live prices stay out of the way.** One second after it has opened, and then every 15 seconds, a
page asks for news about what it shows and what is traded right now: 2 to 3 KB for a stock, 2 KB for
the six examples of the watchlist, and nothing at all when no price has changed. Long lists ask less
often, pages in the background not at all, and after an error the pauses get longer. A page that
stays open overnight is live again in the morning. A new price takes the browser 7 ms, even with the
full histories of four stocks in the chart, so it is there within one frame. Nothing else moves:
whoever has zoomed in, scrolled down the table or is dragging the chart right now stays where they
are. Everybody who looks at the same stock shares one answer from Yahoo.

**No library without a reason.** The whole application is 67 KB compressed. These are the things it
does without, and what each of them added in an experiment (compressed):

| Left out                    | Would have added | Instead                                       |
| --------------------------- | ---------------- | --------------------------------------------- |
| AG Grid, smallest setup     | 190 KB           | A table that only creates the visible rows    |
| Lightweight Charts          | 49 KB            | A chart engine for exactly this purpose       |
| Angular Router              | 24 KB            | The address bar as the only state             |
| Angular Forms               | 14 KB            | One HTML form                                 |
| Hydration                   | 14 KB            | Replacing the small prerendered page          |
| Angular HttpClient          | 8 KB             | `fetch`                                       |
| `Intl.NumberFormat`         | 11 to 15 ms      | A few lines, tested against `Intl`            |

A size budget in [angular.json](angular.json) and the performance tests keep it that way.

## How it is built

```
server/        Node server: API, cache, compression, static files
  yahoo/         everything that knows about Yahoo: session, limits, formats, time zones
shared/        what both sides agree on: the API and the compact price format
src/app/
  chart/         the canvas chart engine and its Angular component
  data/          requests, memory, live prices, and the stores behind the page and the watchlist
  quote/         headline, key figures, price history
  search/        search box and links
testing/       a simulated Yahoo for tests and for working offline
e2e/           end-to-end tests
```

The browser never talks to Yahoo itself, because Yahoo does not allow requests from other websites.
The server also makes the data easier to use: it removes gaps, duplicates and rounding errors,
completes the latest day, which Yahoo leaves unfinished for hours after the closing bell, converts
times to those of the exchange, sorts dividends and splits, and turns every failure into a message
that makes sense. With charts within a day, it also says how far the exchange is from UTC. That is
all the browser needs to compare New York with Tokyo or Bitcoin at the same moment.

The colours of the four lines were calculated, not chosen by eye. Every pair of them can be told
apart, in light and in dark mode, also with red-green colour blindness. The same is true for the
averages next to a line or to candles. And nobody has to rely on colours, because each line has its
name at its end.

On a logarithmic axis, labels at equal steps would be crowded at the top and leave holes at the
bottom. So the steps grow with the price: 4, 20, 100, 400 and 2,000 for the S&P 500 since 1927. A
price below zero, like that of oil in April 2020, has no logarithm. The chart shows it at the bottom.

## Tests

`npm test` runs more than 900 tests in about ten seconds:

- **Unit tests** for all calculations. Some of them do not check examples but rules, with a hundred
  or more random cases each: zooming never leaves the data, decoding returns what was encoded,
  prices look exactly like those of `Intl`, a line never uses a price from the future, labels never
  come too close. The RSI has to give the numbers of the example that is in every textbook.
- **Component tests** for each part of the page and for the page as a whole.
- **Integration tests** for the server with real connections to a simulated Yahoo that also
  misbehaves: it hangs, breaks off in the middle of an answer, limits requests, sends HTML instead
  of data, and lets sessions expire.

`npm run e2e` runs more than 270 tests in about two minutes, against the production build in a real
browser. The first time, get that browser with `npx playwright install chromium`. For the live
prices, the tests set the clock of the page to the trading hours of New York. The main flows were
also compared in Firefox 162 and WebKitGTK 2.52, which shares its engine with Safari: every value on
the page was the same.

GitHub runs all of these tests for every pull request and every change of `master`, see
[test.yml](.github/workflows/test.yml).

| File                                                     | What it covers                                                                    |
| -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [smoke](e2e/smoke.spec.ts)                               | Every example opens, nothing is loaded from elsewhere, readable without scripts   |
| [lookup](e2e/lookup.spec.ts)                             | The way from a ticker to all its figures, suggestions, links, history             |
| [watchlist](e2e/watchlist.spec.ts)                       | The same numbers as on the pages of the stocks, other tabs, slow stocks           |
| [live](e2e/live.spec.ts)                                 | Prices that follow the market: nothing jumps, pausing, outages, the closing bell  |
| [chart](e2e/chart.spec.ts)                               | Time frames, every way to zoom and move, values, candles, both scales, dark mode  |
| [compare](e2e/compare.spec.ts)                           | Several stocks in one chart: the same numbers as on their own pages, time zones   |
| [indicators](e2e/indicators.spec.ts)                     | Averages and RSI, calculated again from the raw prices, and their menu            |
| [events](e2e/events.spec.ts)                             | Dividends and splits: every mark against the raw data, by mouse and by keyboard   |
| [downloads](e2e/downloads.spec.ts)                       | The contents of the CSV files                                                     |
| [trouble](e2e/trouble.spec.ts)                           | Unknown symbols, attacks, outages, strange prices, answers in the wrong order     |
| [phone](e2e/phone.spec.ts)                               | Touch gestures, narrow screens                                                    |
| [accessibility](e2e/accessibility.spec.ts)               | Automatic checks in light and dark, keyboard, screen readers                      |
| [text-size](e2e/text-size.spec.ts)                       | Twice the font size in the browser: every text grows, fits and covers nothing     |
| [performance](e2e/performance.spec.ts)                   | Size, speed, nothing jumps, no memory leaks, no work while idle                   |

## Where the prices come from

Yahoo Finance has the most complete free data, without a key. But its API is not official: it can
change or refuse to answer at any time, and it is meant for personal use. When something looks wrong,
`npm run check:live` tells what has changed. All code that knows about Yahoo is in
[server/yahoo](server/yahoo), so another source could take its place.

Prices can be delayed and are not investment advice.

## License

**Stocka** is written and maintained by [Minh Pham](https://github.com/tachymetre), and is licensed
under [MIT](https://opensource.org/licenses/MIT).
