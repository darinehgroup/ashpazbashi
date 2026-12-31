// The only place that talks to the server. No DOM here, so node:test can run it.
import type { ApiError } from '../../core/api.ts';
import { report } from './net.ts';
import { API_URL, keepToken, readToken } from './native.ts';

export type Failure = ApiError & {
  /** 0 when no answer arrived. */
  status: number;
  /** Seconds to wait, from the Retry-After header of a 429. */
  retryAfter?: number;
};

export type Result<T> = { ok: true; data: T } | { ok: false; failure: Failure };

export const TIMEOUT_MS = 8000;
/** For a request that asks Cafe Bazaar: the server itself waits up to 10 seconds for it. */
export const STORE_TIMEOUT_MS = 15_000;

// A proxy in front of a server that is down answers with these.
const NO_SERVER = new Set([502, 503, 504]);

const NETWORK: Failure = { status: 0, error: 'network', message: 'اتصال برقرار نشد' };
const BROKEN = { error: 'server_error', message: 'خطایی در سرور رخ داد؛ دوباره امتحان کنید.' };

let unauthorized: () => void = () => {};

/** The app registers here what every 401 does. */
export function onUnauthorized(listener: () => void) {
  unauthorized = listener;
}

/** A body makes it a POST; 'PATCH' and 'DELETE' take a body too, because the server asks for one. */
export async function call<T>(
  path: string,
  body?: unknown,
  method?: 'PATCH' | 'DELETE',
  etag?: string,
  timeoutMs?: number,
): Promise<Result<T>> {
  const result = await send<T>(path, body, method, etag, timeoutMs);
  if (!result.ok && result.failure.status === 401) unauthorized();
  return result;
}

/**
 * GET /api/session, or any call whose caller handles the 401 itself:
 * here a 401 is the normal answer of a device that is not signed in.
 */
export async function send<T>(
  path: string,
  body?: unknown,
  method?: 'PATCH' | 'DELETE',
  etag?: string,
  timeoutMs = TIMEOUT_MS,
): Promise<Result<T>> {
  let response: Response;
  let text: string;
  try {
    const token = readToken();
    response = await fetch(API_URL + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(etag === undefined ? {} : { 'if-none-match': etag }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await response.text();
  } catch {
    report(false);
    return { ok: false, failure: NETWORK };
  }

  // Only a request with an etag can be told "nothing changed"; its data is then null.
  if (response.status === 304 && etag !== undefined) {
    report(true);
    return { ok: true, data: null as T };
  }

  const json = parseObject(text);
  const { error, message } = (json ?? {}) as Partial<ApiError>;
  const ours = typeof error === 'string' && typeof message === 'string';
  // Our own server answers 502 when the AI or Bazaar did not answer; that says nothing against the connection.
  // A page that is not ours, such as the sign-in page of a public network, is no answer either.
  report(ours || (!NO_SERVER.has(response.status) && !(response.ok && !json)));
  if (response.ok && json) {
    // Every way in gives the app a new token; a browser has a cookie instead.
    if ('token' in json && typeof json.token === 'string') keepToken(json.token);
    return { ok: true, data: json as T };
  }

  const failure: Failure = { status: response.status, ...(ours ? { error, message } : BROKEN) };
  if (response.status === 429) failure.retryAfter = Number(response.headers.get('retry-after')) || 60;
  return { ok: false, failure };
}

function parseObject(text: string): object | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value : null;
  } catch {
    return null;
  }
}
