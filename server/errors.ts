import type { ErrorCode } from '../shared/api.ts';

export const HTTP_STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  not_found: 404,
  rate_limited: 429,
  upstream: 502,
  timeout: 504,
};

/** A failure the browser can act on. Anything else that is thrown is a bug and becomes a 500. */
export class ApiError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ApiError';
    this.code = code;
  }
}
