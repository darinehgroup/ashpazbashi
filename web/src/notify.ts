// The reminders that the phone shows by itself, also while the app is closed. Only in the app: a page in a browser
// cannot be woken without a server.
import type { LocalNotificationsPlugin } from '@capacitor/local-notifications';
import type { Kitchen } from './kitchen/kitchen.ts';
import { isApp } from './native.ts';
import { remindersOf } from './reminders.ts';
import { cookPlanPath, recipePath } from './route.ts';
import { getTimers, subscribeTimers, type Timer } from './timers.ts';

type Wanted = { id: number; at: number; title: string; body: string; hash: string; channelId: 'plans' | 'timers' };

/** The app rings by itself at the end of a timer; the phone only steps in when the app has not. */
const RING_FIRST_MS = 1500;
/** Several changes in a row, such as ticking off a list, are taken together. */
const SETTLE_MS = 400;

let loaded: Promise<{ plugin: LocalNotificationsPlugin }> | undefined;
// Wrapped: the plugin itself looks like a promise to whatever awaits it.
const load = () => (loaded ??= import('@capacitor/local-notifications').then(({ LocalNotifications: plugin }) => ({ plugin })));

/** A number that stays the same for a place, as the phone wants it. */
function idOf(place: string): number {
  let hash = 0;
  for (const character of place) hash = (Math.imul(hash, 31) + character.codePointAt(0)!) | 0;
  return hash >>> 1;
}

/** Where a timer leads: back to the plan or the recipe whose step it is. */
export function placeOfTimer(id: string): string {
  const [, kind, name] = /^(plan|recipe)\/(\S+) /.exec(id) ?? [];
  return kind === 'plan' ? cookPlanPath(Number(name)) : `${recipePath(name ?? '')}/start`;
}

function ofTimer({ id, label, endsAt, rung }: Timer): Wanted[] {
  // What has just rung in the background may not have been heard.
  if (endsAt === null || (rung && document.visibilityState === 'visible')) return [];
  return [
    {
      id: idOf(`timer ${id}`),
      at: endsAt + RING_FIRST_MS,
      title: 'تایمر تمام شد',
      body: label,
      hash: placeOfTimer(id),
      channelId: 'timers',
    },
  ];
}

function wantedOf(kitchen: Kitchen): Wanted[] {
  const now = kitchen.now();
  const { items, plans, settings } = kitchen.getTables();
  const reminders = remindersOf({ plans, items, settings, now, timezone: kitchen.timezone() });
  return [
    ...getTimers().flatMap(ofTimer),
    ...reminders.map(({ place, ...reminder }) => ({ ...reminder, id: idOf(place), channelId: 'plans' as const })),
  ].filter(({ at }) => at > now);
}

/** Makes what the phone has in store the same as what is to come. */
async function arrange(kitchen: Kitchen) {
  const { plugin } = await load();
  if ((await plugin.checkPermissions()).display !== 'granted') return;
  const wanted = new Map(wantedOf(kitchen).map((each) => [each.id, { ...each, mark: JSON.stringify(each) }]));
  const { notifications: pending } = await plugin.getPending();
  const old = pending.filter(({ id, extra }) => wanted.get(id)?.mark !== extra?.mark);
  if (old.length) await plugin.cancel({ notifications: old.map(({ id }) => ({ id })) });
  const kept = new Set(pending.filter((each) => !old.includes(each)).map(({ id }) => id));
  const fresh = [...wanted.values()].filter(({ id }) => !kept.has(id));
  if (!fresh.length) return;
  await plugin.schedule({
    notifications: fresh.map(({ id, at, title, body, hash, channelId, mark }) => ({
      id,
      title,
      body,
      largeBody: body,
      channelId,
      schedule: { at: new Date(at), allowWhileIdle: true },
      extra: { hash, mark },
    })),
  });
}

/** Set by startReminders; without it, as in a browser, there is nothing to arrange. */
let arrangeSoon = () => {};

export function startReminders(kitchen: Kitchen) {
  if (!isApp) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // One after the other: two at once would not see what the other has stored.
  let last = Promise.resolve();
  arrangeSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (last = last.then(() => arrange(kitchen)).catch(console.error)), SETTLE_MS);
  };
  kitchen.subscribe(arrangeSoon);
  subscribeTimers(arrangeSoon);
  document.addEventListener('visibilitychange', arrangeSoon);
  void load().then(async ({ plugin }) => {
    await plugin.addListener('localNotificationActionPerformed', ({ notification }) => {
      const hash: unknown = notification.extra?.hash;
      if (typeof hash === 'string' && hash.startsWith('#/')) location.hash = hash;
    });
    await plugin.createChannel({ id: 'timers', name: 'تایمرها', importance: 5, vibration: true });
    await plugin.createChannel({ id: 'plans', name: 'یادآوری برنامه‌ی پخت', importance: 4, vibration: true });
    arrangeSoon();
  });
}

/** Asks for the permission once there is something to remind of. Tells whether the phone will show it. */
export async function allowReminders(): Promise<boolean> {
  if (!isApp) return false;
  const { plugin } = await load();
  const { display } = await plugin.checkPermissions();
  const answer = display === 'granted' || display === 'denied' ? display : (await plugin.requestPermissions()).display;
  if (answer !== 'granted') return false;
  arrangeSoon();
  return true;
}

export async function canRemind(): Promise<boolean> {
  if (!isApp) return false;
  const { plugin } = await load();
  return (await plugin.checkPermissions()).display === 'granted';
}
