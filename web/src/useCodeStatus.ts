import { useEffect, useState } from 'react';
import type { CodeCheck, CodeStatus } from '../../core/api.ts';
import { send } from './api.ts';

const EVERY_MS = 3000;

/**
 * Asks now and then about a code that is on the screen, so it hears of its use on another device.
 * Stops at the first answer other than valid. Asking consumes nothing.
 */
export function useCodeStatus(kind: 'invite' | 'device', code: string) {
  const [status, setStatus] = useState<CodeStatus>('valid');
  const [unreachable, setUnreachable] = useState(false);
  // A new number asks again at once.
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (status !== 'valid') return;
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    let asking = false;

    async function ask() {
      clearTimeout(timer);
      if (asking || over) return;
      asking = true;
      let wait = EVERY_MS;
      if (document.visibilityState === 'visible') {
        const result = await send<CodeCheck>('/api/codes/check', { kind, code });
        if (over) return;
        if (result.ok) {
          setUnreachable(false);
          setStatus(result.data.status);
          if (result.data.status !== 'valid') return;
        } else if (result.failure.status === 429) wait = (result.failure.retryAfter ?? 60) * 1000;
        else setUnreachable(true);
      }
      asking = false;
      timer = setTimeout(ask, wait);
    }

    const offline = () => setUnreachable(true);
    timer = setTimeout(ask, asked ? 0 : EVERY_MS);
    document.addEventListener('visibilitychange', ask);
    window.addEventListener('online', ask);
    window.addEventListener('offline', offline);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', ask);
      window.removeEventListener('online', ask);
      window.removeEventListener('offline', offline);
    };
  }, [status, asked]);

  return { status, unreachable, askNow: () => setAsked((times) => times + 1) };
}
