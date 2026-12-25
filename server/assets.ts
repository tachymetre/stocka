import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { OutgoingHttpHeaders } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { Payload } from './payload.ts';

export interface Asset {
  readonly payload: Payload;
  readonly headers: OutgoingHttpHeaders;
}

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/**
 * With this in the first line, Chrome compiles the whole script while it downloads, instead
 * of each function when it is first called. For other browsers it is only a comment.
 */
const COMPILE_HINT = Buffer.from('//# allFunctionsCalledOnLoad\n');

/**
 * Reads the built site into memory.
 *
 * It is a handful of small files, and answering from a map means that no request
 * ever touches the disk or can name a path outside the build.
 */
export function loadAssets(directory: string): Map<string, Asset> {
  const assets = new Map<string, Asset>();
  let files: string[];
  try {
    files = readdirSync(directory, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    // Not built yet: during development `ng serve` delivers the site instead.
    return assets;
  }

  for (const file of files) {
    const extension = extname(file);
    const type = TYPES[extension];
    if (!type) continue;
    const content = readFileSync(file);
    const body = extension === '.js' ? Buffer.concat([COMPILE_HINT, content]) : content;
    const payload = new Payload(body, type, 11);
    const path = `/${relative(directory, file).split(sep).join('/')}`;
    if (path === '/index.html') {
      assets.set('/', { payload, headers: pageHeaders(body.toString()) });
    } else {
      // The build puts a content hash in these names, so they can never change.
      const immutable = /-[A-Z0-9]{8}\.\w+$/.test(path);
      const cacheControl = immutable ? 'public, max-age=31536000, immutable' : 'no-cache';
      assets.set(path, { payload, headers: { 'cache-control': cacheControl } });
    }
    // Start compressing now so that the first visitor does not wait for it.
    if (payload.compressible) void payload.encoded('br');
  }
  return assets;
}

function pageHeaders(html: string): OutgoingHttpHeaders {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
  );
  const policy = [
    "default-src 'none'",
    ["script-src 'self'", ...hashes].join(' '),
    // Angular adds component styles as <style> elements.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return {
    // Always revalidated, which costs a 304. Everything it links to is immutable.
    'cache-control': 'no-cache',
    'content-security-policy': policy.join('; '),
    'referrer-policy': 'strict-origin-when-cross-origin',
  };
}
