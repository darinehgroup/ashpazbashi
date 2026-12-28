// Whether the server can be reached: what the device says, and what the last request showed.
// No DOM needed, so node:test can run it.

/** 'device': the device has no network. 'server': it has, but no answer comes. */
export type Cut = 'device' | 'server' | null;

/** A single lost request on a weak connection must not make the bar blink. */
export const BAR_DELAY_MS = 3000;

let unreachable = false;
/** Unreachable for long enough to be said on the screen. */
let lasting = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function reset() {
  clearTimeout(timer);
  unreachable = false;
  lasting = false;
}

/** The API layer tells here whether a request got an answer. */
export function report(answered: boolean) {
  if (answered) {
    if (!unreachable) return;
    reset();
  } else {
    if (unreachable) return;
    unreachable = true;
    timer = setTimeout(() => {
      lasting = true;
      emit();
    }, BAR_DELAY_MS);
    // In the tests, the process must not wait for it.
    (timer as { unref?(): void }).unref?.();
  }
  emit();
}

// Only the parts of the browser that are used, so that this file also type-checks without the DOM.
const browser = globalThis as unknown as {
  navigator?: { onLine?: boolean };
  window?: { addEventListener(type: 'online' | 'offline', listener: () => void): void };
};

export const deviceOffline = () => browser.navigator?.onLine === false;

export const isUnreachable = () => unreachable;

/** Nothing can be expected to arrive right now. */
export const isDown = () => deviceOffline() || unreachable;

/** What the screens show and act on: the device at once, a silent server after a moment. */
export function cut(): Cut {
  if (deviceOffline()) return 'device';
  return lasting ? 'server' : null;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Back on a network: what failed without one says nothing about the server.
browser.window?.addEventListener('online', () => {
  reset();
  emit();
});
browser.window?.addEventListener('offline', emit);
