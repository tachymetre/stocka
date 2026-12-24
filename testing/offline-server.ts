import type { AddressInfo } from 'node:net';
import { createFakeYahoo } from './fake-yahoo.ts';

/** Runs the real server against simulated market data: no internet, same prices every time. */
const { server } = createFakeYahoo();
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address() as AddressInfo;
  process.env['YAHOO_QUERY_URL'] = `http://127.0.0.1:${port}`;
  process.env['YAHOO_COOKIE_URL'] = `http://127.0.0.1:${port}`;
  // Nobody wants to wait eight seconds for a simulated failure.
  process.env['YAHOO_TIMEOUT_MS'] ??= '2500';
  await import('../server/main.ts');
});
