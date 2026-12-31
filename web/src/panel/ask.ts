// The requests of the panel. It has a session of its own, so it does not share the client of the app.
import type { ApiError } from '../../../core/api.ts';

export type Answer<T> = { ok: true; data: T } | { ok: false; status: number; message: string };

let signedOut = () => {};
/** The panel registers here what every 401 does. */
export const onSignedOut = (listener: () => void) => void (signedOut = listener);

export async function ask<T>(path: string, body?: unknown, method?: 'PATCH'): Promise<Answer<T>> {
  try {
    const response = await fetch(`/api/panel${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(method || body === undefined ? 20_000 : 200_000),
    });
    const data = (await response.json()) as T | ApiError;
    if (response.ok) return { ok: true, data: data as T };
    if (response.status === 401) signedOut();
    return { ok: false, status: response.status, message: (data as ApiError).message };
  } catch {
    return { ok: false, status: 0, message: 'سرور جواب نداد.' };
  }
}
