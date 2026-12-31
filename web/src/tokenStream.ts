// The live stream in the app: an EventSource cannot send the token, so this reads the stream with fetch. It does
// only what live.ts needs, and does not connect again by itself: live.ts does that when it is closed.
import { API_URL, readToken } from './native.ts';

type Listener = (event: { data?: string }) => void;

/** What live.ts uses of an EventSource. */
export type Source = {
  readonly readyState: number;
  addEventListener(name: 'open' | 'changed' | 'error', listener: (event: any) => void): void;
  close(): void;
};

export function openTokenStream(path: string): Source {
  const listeners = new Map<string, Listener[]>();
  const abort = new AbortController();
  let state = 0;
  const tell = (name: string, data?: string) => {
    for (const listener of listeners.get(name) ?? []) listener(data === undefined ? {} : { data });
  };

  async function read() {
    const response = await fetch(API_URL + path, { headers: { authorization: `Bearer ${readToken()}` }, signal: abort.signal });
    if (!response.ok || !response.body) throw new Error(String(response.status));
    state = 1;
    tell('open');
    let rest = '';
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const events = (rest + value).split('\n\n');
      rest = events.pop()!;
      for (const event of events) {
        const name = /^event: (.*)$/m.exec(event)?.[1];
        const data = /^data: (.*)$/m.exec(event)?.[1];
        if (name && data !== undefined) tell(name, data);
      }
    }
  }

  void read()
    .catch(() => {})
    .then(() => {
      state = 2;
      if (!abort.signal.aborted) tell('error');
    });

  return {
    get readyState() {
      return state;
    },
    addEventListener: (name, listener) => void listeners.set(name, [...(listeners.get(name) ?? []), listener]),
    close: () => abort.abort(),
  };
}
