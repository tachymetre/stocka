import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { loadAssets } from './assets.ts';
import { Market } from './market.ts';
import { YahooClient } from './yahoo/client.ts';

const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? 'localhost';
const site = fileURLToPath(new URL('../dist/stocka/browser', import.meta.url));

const yahoo = new YahooClient({
  queryUrl: process.env['YAHOO_QUERY_URL'],
  cookieUrl: process.env['YAHOO_COOKIE_URL'],
});

const server = createServer(createApp(new Market(yahoo), loadAssets(site)));
// Keep connections open between lookups: a new one would cost a round trip.
server.keepAliveTimeout = 65_000;
server.listen(port, host, () => console.log(`Stocka is listening on http://${host}:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}
