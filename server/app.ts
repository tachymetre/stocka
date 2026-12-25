import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { DATASETS, SYMBOL_PATTERN, normalizeSymbol } from '../shared/api.ts';
import type { Dataset, ErrorResponse } from '../shared/api.ts';
import type { Asset } from './assets.ts';
import { ApiError, HTTP_STATUS } from './errors.ts';
import type { Answer, Market } from './market.ts';
import { Payload, sendPayload } from './payload.ts';

/** How long a browser may reuse an answer, in seconds. */
const MAX_AGE = { chart: 15, details: 60, search: 3600 } as const;
type Resource = keyof typeof MAX_AGE;

const MAX_QUERY_LENGTH = 40;

export function createApp(market: Market, assets: ReadonlyMap<string, Asset>): RequestListener {
  return (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    handle(request, response, market, assets).catch((error: unknown) =>
      sendError(request, response, error),
    );
  };
}

async function handle(
  request: IncomingMessage,
  response: ServerResponse,
  market: Market,
  assets: ReadonlyMap<string, Asset>,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }

  const url = URL.parse(request.url ?? '/', 'http://localhost');
  if (!url) throw new ApiError('bad_request', 'That is not a valid address.');
  if (url.pathname.startsWith('/api/')) {
    const startedAt = performance.now();
    const [resource, answer] = await query(url, market);
    await sendPayload(request, response, answer.value, {
      'cache-control': `public, max-age=${MAX_AGE[resource]}`,
      'server-timing': `cache;desc=${answer.state}, app;dur=${(performance.now() - startedAt).toFixed(1)}`,
    });
    return;
  }

  const asset = assets.get(url.pathname);
  if (asset) {
    await sendPayload(request, response, asset.payload, asset.headers);
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(assets.size === 0 ? 'Run "npm run build" first.' : 'Not found');
}

async function query(url: URL, market: Market): Promise<[Resource, Answer]> {
  const [, , resource, symbol, ...rest] = url.pathname.split('/');
  if (rest.length === 0) {
    switch (resource) {
      case 'chart':
        return [resource, await market.chart(parseSymbol(symbol), parseDataset(url))];
      case 'details':
        return [resource, await market.details(parseSymbol(symbol))];
      case 'search':
        return [resource, await market.search(parseQuery(url))];
    }
  }
  throw new ApiError('not_found', 'There is no such endpoint.');
}

function parseSymbol(segment = ''): string {
  let symbol: string;
  try {
    symbol = normalizeSymbol(decodeURIComponent(segment));
  } catch {
    symbol = '';
  }
  if (!SYMBOL_PATTERN.test(symbol)) {
    throw new ApiError('bad_request', 'That is not a valid ticker symbol.');
  }
  return symbol;
}

function parseDataset(url: URL): Dataset {
  const range = url.searchParams.get('range') ?? '1y';
  const dataset = DATASETS.find((known) => known === range);
  if (!dataset) {
    throw new ApiError('bad_request', `The range must be one of ${DATASETS.join(', ')}.`);
  }
  return dataset;
}

function parseQuery(url: URL): string {
  const text = (url.searchParams.get('q') ?? '').trim();
  if (text === '' || text.length > MAX_QUERY_LENGTH) {
    throw new ApiError('bad_request', `Search for 1 to ${MAX_QUERY_LENGTH} characters.`);
  }
  return text;
}

async function sendError(
  request: IncomingMessage,
  response: ServerResponse,
  error: unknown,
): Promise<void> {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const known = error instanceof ApiError;
  if (!known) console.error(error);
  const body: ErrorResponse = {
    error: known
      ? { code: error.code, message: error.message }
      : { code: 'upstream', message: 'Something went wrong on the server.' },
  };
  const status = known ? HTTP_STATUS[error.code] : 500;
  await sendPayload(request, response, Payload.json(body), { 'cache-control': 'no-store' }, status);
}
