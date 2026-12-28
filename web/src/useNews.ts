// The news settings of the member who is signed in, and whether this device gets the news. One per
// signed-in device, so that the row under "more" and the page see the same.
import { useEffect, useRef, useState } from 'react';
import type { Notifications, NotificationSettings } from '../../core/api.ts';
import { call, type Failure, type Result } from './api.ts';
import type { Device } from './news.ts';
import { connect, disconnect, pushPermission, pushSupport } from './push.ts';

export type TurnOn = 'on' | 'denied' | 'dismissed' | 'browser' | 'server';

const PATH = '/api/me/notifications';

export function useNews() {
  const [settings, setSettings] = useState<Notifications | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [device, setDevice] = useState<Device>('unknown');
  const [permission, setPermission] = useState(pushPermission);
  /** Grows with every change of the member's own, so that an older answer cannot undo it. */
  const version = useRef(0);
  const reads = useRef(0);
  /** While a switch is moving or the session is ending, nothing is looked up or connected. */
  const busy = useRef(0);
  const leaving = useRef(false);
  const patches = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * A change of the member's own that is answered with the settings. One after the other: the answer of
   * each is the state after all before it.
   */
  function change(request: () => Promise<Result<Notifications>>): Promise<Result<Notifications>> {
    const result = patches.current.then(request);
    patches.current = result;
    return result.then((answer) => {
      version.current += 1;
      if (answer.ok) setSettings(answer.data);
      return answer;
    });
  }

  const patch = (changes: Partial<NotificationSettings>) => change(() => call<Notifications>(PATH, changes, 'PATCH'));

  /** Only the settings, such as how many SMS went out today; null when they could not be read. */
  async function reread(): Promise<Notifications | null> {
    if (busy.current || leaving.current) return null;
    const asked = version.current;
    const result = await call<Notifications>(PATH);
    if (!result.ok || asked !== version.current || leaving.current) return null;
    setFailure(null);
    setSettings(result.data);
    return result.data;
  }

  /** Reads the settings, and connects this device without a word when it should be and can be. */
  async function refresh() {
    setPermission(pushPermission());
    if (busy.current || leaving.current) return;
    const read = ++reads.current;
    const asked = version.current;
    const stale = () => read !== reads.current || asked !== version.current || leaving.current;

    setFailure(null);
    let result = await call<Notifications>(PATH);
    if (stale()) return;
    if (!result.ok) return setFailure(result.failure);
    setSettings(result.data);
    const { notifyPush, pushKey } = result.data;
    if (!notifyPush) return setDevice('unknown');
    if (pushSupport() !== 'yes' || pushPermission() !== 'granted') return setDevice('missing');

    const connected = await connect(pushKey, () => !stale());
    if (stale() || connected === 'cancelled') return;
    // A lost request says nothing against a device that was connected.
    setDevice((old) => (connected === 'connected' ? 'connected' : connected === 'server' && old === 'connected' ? old : 'missing'));
    if (connected !== 'connected') return;
    result = await call<Notifications>(PATH);
    if (!stale() && result.ok) setSettings(result.data);
  }

  async function switching<T>(work: () => Promise<T>): Promise<T> {
    busy.current += 1;
    version.current += 1;
    try {
      return await work();
    } finally {
      busy.current -= 1;
    }
  }

  /** answer: of Notification.requestPermission(), which only the tap itself may call. */
  const turnOn = (answer: Promise<NotificationPermission>, pushKey: string): Promise<TurnOn> =>
    switching(async () => {
      const given = await answer.catch(() => 'default' as const);
      setPermission(given);
      if (given !== 'granted') return given === 'denied' ? 'denied' : 'dismissed';
      const connected = await connect(pushKey);
      if (connected !== 'connected') return connected === 'browser' ? 'browser' : 'server';
      const result = await patch({ notifyPush: true });
      if (!result.ok) return 'server';
      setDevice('connected');
      return 'on';
    });

  const turnOff = () =>
    switching(async () => {
      const result = await patch({ notifyPush: false });
      if (!result.ok) return result;
      setDevice('unknown');
      // The news has stopped with the answer above; the rest need not be waited for.
      const asked = version.current;
      void disconnect().then(async () => {
        const after = await call<Notifications>(PATH);
        if (after.ok && asked === version.current) setSettings(after.data);
      });
      return result;
    });

  /** Takes a turning off back. The permission is still there, so nothing is asked. */
  async function restore(): Promise<boolean> {
    const result = await switching(() => patch({ notifyPush: true }));
    if (result.ok) await refresh();
    return result.ok;
  }

  /** After a test has found the device gone. */
  async function reconnect() {
    if (!settings || pushPermission() !== 'granted') return;
    const connected = await connect(settings.pushKey);
    setDevice(connected === 'connected' ? 'connected' : 'missing');
  }

  function setLeaving(on: boolean) {
    leaving.current = on;
    // A sign-out that failed: the device was already taken off.
    if (!on) void refresh();
  }

  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    // At the start, and on every return: the permission or the subscription may have changed meanwhile.
    const again = () => document.visibilityState === 'visible' && void latest.current();
    void latest.current();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('online', again);
    };
  }, []);

  return {
    settings,
    failure,
    device,
    permission,
    refresh,
    turnOn,
    turnOff,
    restore,
    reconnect,
    setLeaving,
    reread,
    change,
    /** For the quiet hours and the SMS switch. */
    save: patch,
  };
}

export type News = ReturnType<typeof useNews>;
