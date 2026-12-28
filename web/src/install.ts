// Installing on the home screen. Chromium offers it with an event that comes early and only once,
// so it is kept here from the start of the page.
import { useSyncExternalStore } from 'react';

type InstallPromptEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/** 'offered': the browser can install from a button of ours. */
export type InstallState = 'none' | 'offered' | 'installing' | 'installed';

let offer: InstallPromptEvent | null = null;
let state: InstallState = 'none';
const listeners = new Set<() => void>();

function change(next: InstallState) {
  state = next;
  for (const listener of listeners) listener();
}

window.addEventListener('beforeinstallprompt', (event) => {
  // The app never asks by itself; only the guide has a button.
  event.preventDefault();
  offer = event as InstallPromptEvent;
  change('offered');
});
window.addEventListener('appinstalled', () => {
  offer = null;
  change('installed');
});

export async function install() {
  const event = offer;
  if (!event) return;
  offer = null;
  change('installing');
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    change(outcome === 'accepted' ? 'installed' : 'none');
  } catch {
    change('none');
  }
}

export function useInstall(): InstallState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
  );
}

/** Whether this page runs as the installed app; the second test is Safari's own. */
export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** An iPad says it is a Mac, but has a touch screen. */
export const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
