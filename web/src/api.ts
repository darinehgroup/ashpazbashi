// The only place that talks to the server. No DOM here, so node:test can run it.
import type { ApiError } from '../../core/api.ts';

export type Failure = ApiError & {
  /** 0 when no answer arrived. */
  status: number;
  /** Seconds to wait, from the Retry-After header of a 429. */
  retryAfter?: number;
};

export type Result<T> = { ok: true; data: T } | { ok: false; failure: Failure };

export const TIMEOUT_MS = 8000;

const NETWORK: Failure = { status: 0, error: 'network', message: 'اتصال برقرار نشد' };
const BROKEN = { error: 'server_error', message: 'خطایی در سرور رخ داد؛ دوباره امتحان کنید.' };

let unauthorized: () => void = () => {};

/** The app registers here what every 401 does. */
export function onUnauthorized(listener: () => void) {
  unauthorized = listener;
}

/** A body makes it a POST; 'DELETE' takes a body too, because the server asks for one. */
export async function call<T>(path: string, body?: unknown, method?: 'DELETE'): Promise<Result<T>> {
  const result = await send<T>(path, body, method);
  if (!result.ok && result.failure.status === 401) unauthorized();
  return result;
}

/**
 * GET /api/session, or any call whose caller handles the 401 itself:
 * here a 401 is the normal answer of a device that is not signed in.
 */
export async function send<T>(path: string, body?: unknown, method?: 'DELETE'): Promise<Result<T>> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await response.text();
  } catch {
    return { ok: false, failure: NETWORK };
  }

  const json = parseObject(text);
  if (response.ok && json) return { ok: true, data: json as T };

  const { error, message, setupNeeded } = (json ?? {}) as Partial<ApiError>;
  const failure: Failure = {
    status: response.status,
    ...(typeof error === 'string' && typeof message === 'string' ? { error, message } : BROKEN),
  };
  if (typeof setupNeeded === 'boolean') failure.setupNeeded = setupNeeded;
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
