// Tells the server that this device is in use. The id is made up here and says nothing about the device or its owner.
import { send } from './api.ts';
import { isInstalled } from './install.ts';
import { isApp, VERSION } from './native.ts';
import { uuid } from './store.ts';

const KEY = 'sabad.device';
const AGAIN_MS = 6 * 60 * 60 * 1000;

function ownId(): string {
  try {
    const known = localStorage.getItem(KEY);
    if (known) return known;
    const made = uuid();
    localStorage.setItem(KEY, made);
    return made;
  } catch {
    return '';
  }
}

/** Now, and now and then while the app stays open. Nothing depends on it, so a failure is not told. */
export function reportDevice(): () => void {
  const report = () => {
    const id = document.visibilityState === 'visible' ? ownId() : '';
    if (id) void send('/api/device', { id, kind: isApp ? 'android' : isInstalled() ? 'pwa' : 'web', version: VERSION });
  };
  report();
  const timer = setInterval(report, AGAIN_MS);
  return () => clearInterval(timer);
}
