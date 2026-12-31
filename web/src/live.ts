// The connection to GET /api/stream. It only tells that something changed; the state is fetched apart.
import type { Changed } from '../../core/api.ts';
import { isApp } from './native.ts';
import { openTokenStream, type Source } from './tokenStream.ts';

/** Without any data for this long, the connection is closed and opened again. */
export const SILENCE_MS = 40 * 1000;
/** After the browser has given up, such as on an error page of a proxy. */
export const REOPEN_MS = 5 * 1000;

type Listeners = {
  onChanged(rev: number): void;
  /** Connected, or connected again. */
  onOpen(): void;
  onLost(): void;
};

export function createLive(listeners: Listeners, connect: () => Source = () => (isApp ? openTokenStream('/api/stream') : new EventSource('/api/stream'))) {
  let source: Source | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
    source?.close();
    source = null;
  }

  function wait(milliseconds: number) {
    clearTimeout(timer);
    timer = setTimeout(start, milliseconds);
  }

  function start() {
    stop();
    const opened = connect();
    source = opened;
    wait(SILENCE_MS);
    opened.addEventListener('open', () => {
      wait(SILENCE_MS);
      listeners.onOpen();
    });
    opened.addEventListener('changed', (event) => {
      wait(SILENCE_MS);
      listeners.onChanged((JSON.parse((event as MessageEvent).data as string) as Changed).rev);
    });
    opened.addEventListener('error', () => {
      // 2 is CLOSED: after an answer such as 401 or 502 the browser does not try again by itself.
      if (opened.readyState === 2) wait(REOPEN_MS);
      listeners.onLost();
    });
  }

  return { start, stop };
}
