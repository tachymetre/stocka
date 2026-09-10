# Stocka — Stock symbol lookup

**Stocka** is a small web application built with [Angular](https://angular.dev/) and [D3](https://d3js.org/) that lets you look up a stock symbol, visualize its recent price history, and download a quote summary as a CSV file.

Market data is provided by [Alpha Vantage](https://www.alphavantage.co/).

## Prerequisites

- [Node.js](https://nodejs.org/) `^22.22.3 || ^24.15.0 || >=26.0.0` (see [.nvmrc](.nvmrc))
- npm 10+

## Getting started

```bash
git clone https://github.com/tachymetre/stocka.git
cd stocka
nvm use          # optional, picks the Node version from .nvmrc
npm install
npm start
```

The app is served at `http://localhost:4200/`.

### API key

Alpha Vantage requires an API key. The repository ships with the public `demo` key, which only
works for a couple of sample requests. Claim a free key at
<https://www.alphavantage.co/support/#api-key> and set it in
[src/environments/environment.ts](src/environments/environment.ts):

```ts
alphaVantageApiKey: 'YOUR_KEY_HERE',
```

> Any key bundled into a browser application is publicly readable. For anything beyond local
> development, proxy the API through a backend that holds the key.

## Available scripts

| Command         | Description                                     |
| --------------- | ----------------------------------------------- |
| `npm start`     | Start the dev server and open the browser       |
| `npm run build` | Production build into `dist/stocka`             |
| `npm run watch` | Development build in watch mode                 |
| `npm test`      | Run unit tests (Vitest, via `@angular/build`)   |

## Project structure

```
stocka/
  public/                                   --> static assets copied verbatim into the build
  src/
    app/
      components/
        stock/stock.component.ts            --> symbol input, CSV download
        stock-visualizer/…component.ts      --> D3 price/average chart with brush zoom
      services/stock.service.ts             --> Alpha Vantage client
      app.component.ts                      --> root component
      app.config.ts                         --> application providers
    environments/environment.ts             --> API key and base URL
    index.html
    main.ts
    styles.css
  angular.json
  tsconfig*.json
  package.json
```

## License

**Stocka** is written and maintained by [Minh Pham](https://github.com/tachymetre), and is licensed
under [MIT](https://opensource.org/licenses/MIT).
