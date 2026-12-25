import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { loadAssets } from './assets.ts';
import { Market } from './market.ts';
import { YahooClient } from './yahoo/client.ts';

// During development `ng serve` runs next to this and claims PORT for itself.
const port = Number(process.env['API_PORT'] ?? process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? 'localhost';
const site = fileURLToPath(new URL('../dist/stocka/browser', import.meta.url));

const yahoo = new YahooClient({
  queryUrl: process.env['YAHOO_QUERY_URL'],
  cookieUrl: process.env['YAHOO_COOKIE_URL'],
  timeoutMs: Number(process.env['YAHOO_TIMEOUT_MS']) || undefined,
});

const server = createServer(createApp(new Market(yahoo), loadAssets(site)));
// Keep connections open between lookups: a new one would cost a round trip.
server.keepAliveTimeout = 65_000;
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(
    `Port ${port} is already in use. Stop the other program or set API_PORT to another number.`,
  );
  process.exitCode = 1;
});
server.listen(port, host, () => console.log(`Stocka is listening on http://${host}:${port}`));
