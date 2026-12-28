// The side of the browser of the notifications: what this device can do, and its subscription.
// Nothing here asks for the permission; only a tap on the page does.
import { call } from './api.ts';
import { isApple, isInstalled } from './install.ts';

/**
 * 'install': an iPhone gives notifications only to the installed app. 'insecure': a page over plain
 * http has no service worker, whatever the browser can do.
 */
export type Support = 'yes' | 'install' | 'old-iphone' | 'insecure' | 'no';

const capable = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function pushSupport(): Support {
  if (isApple() && !isInstalled()) return 'install';
  if (capable()) return 'yes';
  if (!window.isSecureContext) return 'insecure';
  return isApple() ? 'old-iphone' : 'no';
}

export const pushPermission = (): NotificationPermission =>
  'Notification' in window ? Notification.permission : 'default';

/** A push service that cannot be reached may never answer. */
const SUBSCRIBE_MS = 20_000;
const SHORT_MS = 5_000;

function within<T>(milliseconds: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), milliseconds);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** One change of the subscription at a time: a silent one must not undo what a tap has just done. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = last.then(work);
  last = result.catch(() => {});
  return result;
}

async function current(): Promise<PushSubscription | null> {
  if (!capable()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function bytes(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** Whether the subscription was made for the key that the server has now. */
function madeFor(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options?.applicationServerKey;
  if (!used) return true;
  const old = new Uint8Array(used);
  return old.length === key.length && old.every((byte, index) => byte === key[index]);
}

async function subscribe(pushKey: string, fresh: boolean): Promise<PushSubscription> {
  // main.tsx registers at the load of the page; a tap can come before that.
  if (!(await navigator.serviceWorker.getRegistration())) await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytes(pushKey);
  let subscription = await pushManager.getSubscription();
  if (subscription && (fresh || !madeFor(subscription, key))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  return subscription ?? pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** 'browser': no subscription that the server takes can be had here. 'server': it could not be told. */
export type Connected = 'connected' | 'browser' | 'server' | 'cancelled';

type Options = {
  /** The server has no device of this member any more, so what the browser still holds is dead. */
  fresh?: boolean;
  /** Asked before each thing that would be done; false once the member has changed their mind. */
  wanted?: () => boolean;
};

/** Subscribes this device and tells the server; to do it again is harmless. */
export function connect(pushKey: string, { fresh = false, wanted = () => true }: Options = {}): Promise<Connected> {
  return inTurn(async () => {
    if (!wanted()) return 'cancelled';
    let subscription: PushSubscription;
    try {
      subscription = await within(SUBSCRIBE_MS, subscribe(pushKey, fresh));
    } catch {
      return 'browser';
    }
    if (!wanted()) return 'cancelled';
    // toJSON() has one field more than the server takes.
    const { endpoint, keys } = subscription.toJSON();
    const result = await call('/api/push/subscriptions', { endpoint, keys });
    if (result.ok) return 'connected';
    // Such as the address of a push service that the server does not know.
    return result.failure.status === 400 ? 'browser' : 'server';
  });
}

/** What can go wrong here must not stop the sign-out or the switch that asked for it. */
function quietly(work: (subscription: PushSubscription) => Promise<unknown>): Promise<void> {
  return inTurn(async () => {
    try {
      const subscription = await within(SHORT_MS, current());
      if (subscription) await work(subscription);
    } catch {
      // A subscription that is left over is forgotten when the push service says it is gone.
    }
  });
}

const forget = ({ endpoint }: PushSubscription) => call('/api/push/subscriptions', { endpoint }, 'DELETE');

/**
 * Takes this device off the server, while still signed in. The sign-out does not wait long for it, also
 * when a subscription that is being made has not come back.
 */
export const forgetDevice = () => within(SHORT_MS, quietly(forget)).catch(() => {});

/** Ends the subscription of the browser: after a sign-out, the news of the home must not arrive here. */
export const dropSubscription = () => quietly((subscription) => within(SHORT_MS, subscription.unsubscribe()));

/** Both: this device no longer gets the news. */
export const disconnect = () =>
  quietly(async (subscription) => {
    await within(SHORT_MS, subscription.unsubscribe());
    await forget(subscription);
  });
