import { useEffect, useRef, useSyncExternalStore } from 'react';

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
