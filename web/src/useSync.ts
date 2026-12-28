// Keeps the store of a signed-in device up to date: the stream, coming back to the app, coming back
// to a network, and the queue that waits to be sent.
import { useEffect } from 'react';
import { QUEUE_KEY } from './local.ts';
import { createLive } from './live.ts';
import { deviceOffline, isUnreachable, subscribe } from './net.ts';
import type { Store } from './store.ts';

const QUEUE_MS = 20 * 1000;
/** While the server does not answer: the first try soon, so that one lost request is soon forgotten. */
const PROBE_MS = [1000, 5000];
/** The click of a finger that was just lifted must still meet the rows it aimed at. */
const LIFTED_MS = 150;
/** Nobody rests a finger longer than this on a list they want to see change. */
const HELD_MS = 10 * 1000;

export function useSync(store: Store) {
  useEffect(() => {
    const visible = () => document.visibilityState === 'visible';
    const live = createLive({
      onChanged(rev) {
        const known = store.getSnapshot().state?.rev;
        if (known === undefined || rev > known) void store.load();
      },
      onOpen: () => void store.load(),
      // Why it was lost shows in the answer: no network, a server that is down, or no access any more.
      onLost: () => void store.load(),
    });

    function catchUp() {
      store.flush();
      void store.load();
    }

    function visibility() {
      if (!visible()) return live.stop();
      live.start();
      catchUp();
    }

    function online() {
      if (visible()) live.start();
      catchUp();
    }

    function storage(event: StorageEvent) {
      if (event.key === QUEUE_KEY) store.sync();
    }

    let probe: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let wasUnreachable = isUnreachable();
    function ask() {
      clearTimeout(probe);
      if (!isUnreachable()) return;
      probe = setTimeout(() => {
        if (visible() && !deviceOffline()) void store.load();
        ask();
      }, PROBE_MS[Math.min(tries++, PROBE_MS.length - 1)]);
    }
    const unsubscribe = subscribe(() => {
      if (deviceOffline() || isUnreachable()) store.lost();
      const unreachable = isUnreachable();
      if (unreachable === wasUnreachable) return;
      wasUnreachable = unreachable;
      tries = 0;
      ask();
      if (unreachable || deviceOffline()) return;
      store.reconnected();
      void store.load();
    });

    // While a finger or a mouse button is down, no row moves under it.
    let lift: ReturnType<typeof setTimeout> | undefined;
    function down() {
      clearTimeout(lift);
      store.touch(true);
      // An element that leaves the page under the finger takes its "touchend" with it.
      lift = setTimeout(() => store.touch(false), HELD_MS);
    }
    function up(event: Event) {
      // Desktop Safari has no TouchEvent to test against.
      if ('touches' in event && (event as TouchEvent).touches.length > 0) return;
      clearTimeout(lift);
      lift = setTimeout(() => store.touch(false), LIFTED_MS);
    }
    const mouseDown = (event: PointerEvent) => event.pointerType === 'mouse' && down();
    const mouseUp = (event: PointerEvent) => event.pointerType === 'mouse' && up(event);
    const passive = { passive: true, capture: true };

    const timer = setInterval(() => {
      if (store.getSnapshot().queued > 0 && visible()) store.flush();
    }, QUEUE_MS);

    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', online);
    window.addEventListener('offline', live.stop);
    window.addEventListener('storage', storage);
    document.addEventListener('touchstart', down, passive);
    document.addEventListener('touchend', up, passive);
    document.addEventListener('touchcancel', up, passive);
    document.addEventListener('pointerdown', mouseDown, passive);
    window.addEventListener('pointerup', mouseUp, passive);
    window.addEventListener('blur', up);

    // At the start of the app.
    if (visible()) live.start();
    catchUp();
    ask();

    return () => {
      live.stop();
      unsubscribe();
      clearInterval(timer);
      clearTimeout(probe);
      clearTimeout(lift);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', live.stop);
      window.removeEventListener('storage', storage);
      document.removeEventListener('touchstart', down, passive);
      document.removeEventListener('touchend', up, passive);
      document.removeEventListener('touchcancel', up, passive);
      document.removeEventListener('pointerdown', mouseDown, passive);
      window.removeEventListener('pointerup', mouseUp, passive);
      window.removeEventListener('blur', up);
    };
  }, [store]);
}
