import { createHash } from 'node:crypto';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);

type Encoding = 'br' | 'gzip' | 'identity';

/** Below this size, compressing costs more than it saves. */
const MIN_COMPRESS_BYTES = 1_000;

/**
 * A response body that is hashed and compressed at most once, then sent as is.
 * That is what makes a cached answer cost well under a millisecond.
 */
export class Payload {
  readonly type: string;
  readonly etag: string;
  readonly #raw: Buffer;
  readonly #quality: number;
  readonly #encoded = new Map<Encoding, Promise<Buffer>>();

  constructor(body: string | Buffer, type: string, brotliQuality: number) {
    this.type = type;
    this.#raw = Buffer.from(body);
    this.#quality = brotliQuality;
    this.etag = `"${createHash('sha256').update(this.#raw).digest('base64url').slice(0, 22)}"`;
  }

  static json(value: unknown): Payload {
    // Lists of small numbers do not get smaller with the levels 4 to 9, only slower. Level 11
    // saves 13 percent, but needs half a second for the longest history. This one needs 4 ms.
    return new Payload(JSON.stringify(value), 'application/json; charset=utf-8', 3);
  }

  get compressible(): boolean {
    return this.#raw.length >= MIN_COMPRESS_BYTES && /^(text\/|application\/json|image\/svg)/.test(this.type);
  }

  encoded(encoding: Encoding): Promise<Buffer> {
    let body = this.#encoded.get(encoding);
    if (!body) {
      body = this.#encode(encoding);
      this.#encoded.set(encoding, body);
    }
    return body;
  }

  #encode(encoding: Encoding): Promise<Buffer> {
    switch (encoding) {
      case 'br':
        return compressBrotli(this.#raw, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: this.#quality,
            [constants.BROTLI_PARAM_SIZE_HINT]: this.#raw.length,
          },
        });
      case 'gzip':
        return compressGzip(this.#raw);
      case 'identity':
        return Promise.resolve(this.#raw);
    }
  }
}

export async function sendPayload(
  request: IncomingMessage,
  response: ServerResponse,
  payload: Payload,
  headers: OutgoingHttpHeaders,
  status = 200,
): Promise<void> {
  const shared = { ...headers, etag: payload.etag, vary: 'accept-encoding' };
  if (status === 200 && matchesEtag(request.headers['if-none-match'], payload.etag)) {
    response.writeHead(304, shared).end();
    return;
  }

  const encoding = payload.compressible
    ? pickEncoding(request.headers['accept-encoding'])
    : 'identity';
  const body = await payload.encoded(encoding);
  response.writeHead(status, {
    ...shared,
    'content-type': payload.type,
    'content-length': body.length,
    ...(encoding !== 'identity' && { 'content-encoding': encoding }),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function matchesEtag(header: string | undefined, etag: string): boolean {
  return header?.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag) ?? false;
}

function pickEncoding(header: string | string[] | undefined): Encoding {
  const accepted = String(header ?? '');
  if (/\bbr\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test(accepted)) return 'br';
  if (/\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test(accepted)) return 'gzip';
  return 'identity';
}
