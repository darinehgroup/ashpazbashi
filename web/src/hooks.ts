import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** A screen that would lose something is asked before the address leads away from it. */
let guard: { hash: string; ask(target: string): void } | null = null;

// Registered when the module loads, so it runs before the listeners below: they then see the old address again.
window.addEventListener('hashchange', () => {
  if (!guard || location.hash === guard.hash) return;
  const target = location.hash || '#/';
  history.pushState(null, '', guard.hash);
  guard.ask(target);
});

/** While active, a link or the back button only asks; leaveTo() then goes where it wanted to. */
export function useLeaveGuard(active: boolean, ask: (target: string) => void) {
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!active) return;
    const mine = { hash: location.hash, ask: (target: string) => latest.current(target) };
    guard = mine;
    return () => {
      if (guard === mine) guard = null;
    };
  }, [active]);
}

export function leaveTo(hash: string) {
  guard = null;
  replaceHash(hash);
}

const hashListeners = new Set<() => void>();

function subscribeHash(listener: () => void) {
  hashListeners.add(listener);
  window.addEventListener('hashchange', listener);
  return () => {
    hashListeners.delete(listener);
    window.removeEventListener('hashchange', listener);
  };
}

export function useHash(): string {
  return useSyncExternalStore(subscribeHash, () => location.hash);
}

/** Changes the address without a new history entry; hashchange does not fire for this. */
export function replaceHash(hash: string) {
  if (location.hash === hash) return;
  history.replaceState(null, '', hash);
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
