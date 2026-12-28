import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/**
 * The entry of the history that is on screen. Every entry is numbered in history.state, so that a move
 * can be taken back, and made again, without adding entries or losing any.
 */
let shown = { hash: location.hash, at: typeof history.state?.at === 'number' ? (history.state.at as number) : 0 };
history.replaceState({ at: shown.at }, '');

/** A screen that would lose something is asked before the address leads away from it. */
type Ask = (leave: () => void) => void;
let guard: Ask | null = null;
/** How far a move went that has been taken back and is still to be asked about. */
let takenBack: number | null = null;

const hashListeners = new Set<() => void>();

// popstate comes for every move: a link, the address bar, back and forward.
window.addEventListener('popstate', () => {
  const hash = location.hash;
  let at: number;
  if (typeof history.state?.at === 'number') at = history.state.at;
  else {
    // A new entry has no number yet. A link to the address on screen only replaces its entry.
    at = hash === shown.hash ? shown.at : shown.at + 1;
    history.replaceState({ at }, '');
  }

  if (guard && at !== shown.at && hash !== shown.hash) {
    takenBack = at - shown.at;
    history.go(-takenBack);
    return;
  }

  shown = { hash, at };
  for (const listener of hashListeners) listener();
  // Ask only now, back on the guarded entry: from here the same move can be made again.
  const move = takenBack;
  takenBack = null;
  if (move !== null) {
    guard?.(() => {
      guard = null;
      history.go(move);
    });
  }
});

/** While active, a link or the back button only asks; calling leave() then makes that move. */
export function useLeaveGuard(active: boolean, ask: Ask) {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!active) return;
    const mine: Ask = (leave) => latest.current(leave);
    guard = mine;
    return () => {
      if (guard === mine) guard = null;
    };
  }, [active]);
}

function subscribeHash(listener: () => void) {
  hashListeners.add(listener);
  return () => {
    hashListeners.delete(listener);
  };
}

/** The address as far as the screens are concerned: a move that is being asked about does not show. */
export function useHash(): string {
  return useSyncExternalStore(subscribeHash, () => shown.hash);
}

/** Changes the address without a new history entry; no event comes for this. */
export function replaceHash(hash: string) {
  if (location.hash === hash) return;
  history.replaceState(history.state, '', hash);
  shown = { ...shown, hash };
  for (const listener of hashListeners) listener();
}

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine);
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = matchMedia(query);
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    },
    () => matchMedia(query).matches,
  );
}

export function useTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} | سبد خانه` : 'سبد خانه';
  }, [title]);
}

/** For the heading of a new screen: focus introduces it to screen readers. */
export function useFocusOnMount<T extends HTMLElement>(wanted = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (wanted) ref.current?.focus();
  }, []);
  return ref;
}

/** True until the wait that the server asked for has passed; each new limit starts over. */
export function useWait(limit: { seconds: number } | null): boolean {
  const [done, setDone] = useState<object | null>(null);
  useEffect(() => {
    if (!limit) return;
    const timer = setTimeout(() => setDone(limit), limit.seconds * 1000);
    return () => clearTimeout(timer);
  }, [limit]);
  return limit !== null && done !== limit;
}
