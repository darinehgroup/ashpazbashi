// What is different in the app from the store: its pages come from the phone and not from the server, so it needs
// the address of the server, and signs in with a token instead of a cookie. No DOM here, so node:test can run it.

type Env = { VITE_API_URL?: string; VITE_APP_VERSION?: string };
const env: Env = (import.meta as { env?: Env }).env ?? {};

/** Where the server is; empty in a browser, where the pages come from the server itself. */
export const API_URL = env.VITE_API_URL ?? '';
/** Whether this is the app from the store. */
export const isApp = API_URL !== '';
export const VERSION = env.VITE_APP_VERSION ?? '0';

const KEY = 'sabad.token';
/** The storage of an app belongs to that app alone. */
let token: string | null = isApp ? localStorage.getItem(KEY) : null;

export const readToken = () => token;

export function keepToken(next: string | null) {
  if (!isApp) return;
  token = next;
  if (next === null) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, next);
}
