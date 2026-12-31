import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Notifications, NotificationSettings, SubscriptionRequest, TestResult } from '../../core/api.ts';
import type { AppContext } from '../homes.ts';
import { homeOf } from '../auth.ts';
import { emptyBody, HttpError, parseBody } from '../errors.ts';
import { isPushEndpoint } from '../senders/webpush.ts';

const MAX_SUBSCRIPTIONS = 5;
const MAX_TESTS = 3;
const TESTS_MS = 10 * 60 * 1000;
const FAILURE_MS = 7 * 24 * 60 * 60 * 1000;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsBody = z.strictObject({
  notifyPush: z.boolean().optional(),
  quietEnabled: z.boolean().optional(),
  quietStart: time.optional(),
  quietEnd: time.optional(),
});

const endpoint = z.string().max(1000);
const subscriptionBody = z.strictObject({
  endpoint: endpoint.refine(isPushEndpoint),
  // base64url: a point on the P-256 curve in 65 bytes, of which the first is 4; and 16 bytes.
  keys: z.strictObject({ p256dh: z.string().regex(/^B[\w-]{86}$/), auth: z.string().regex(/^[\w-]{22}$/) }),
  held: z.boolean().optional(),
}) satisfies z.ZodType<SubscriptionRequest>;
const unsubscribeBody = z.strictObject({ endpoint });

function describeNotifications({ db, clock, pushKey }: AppContext, memberId: number): Notifications {
  const now = clock.now();
  return {
    ...db.getNotificationSettings(memberId),
    pushKey,
    subscriptionCount: db.getSubscriptions(memberId).length,
    lastFailure: db.getLastFailure(memberId, now - FAILURE_MS),
  };
}

/** The news settings and the devices of the member who asks; nobody can see or change those of another. */
export function notificationRoutes(api: FastifyInstance) {
  api.get('/me/notifications', (request): Notifications => describeNotifications(homeOf(request), request.session!.member.id));

  api.patch('/me/notifications', (request): Notifications => {
    const changes = parseBody(settingsBody, request.body);
    const home = homeOf(request);
    const { db } = home;
    const { id } = request.session!.member;
    db.tx(() => {
      const before = db.getNotificationSettings(id);
      const after: NotificationSettings = { ...before, ...changes };
      db.setNotificationSettings(id, after);
      // News starts now; what happened while it was off is old.
      if (after.notifyPush && !before.notifyPush) db.setCursor(id, db.getLastEventId());
      if (!after.notifyPush) db.deletePendingNews(id);
    });
    return describeNotifications(home, id);
  });

  api.post('/push/subscriptions', (request) => {
    const { endpoint, keys, held } = parseBody(subscriptionBody, request.body);
    const { db, clock } = homeOf(request);
    const { id } = request.session!.member;
    db.tx(() => {
      if (held && !db.hasSubscription(endpoint)) {
        throw new HttpError(410, 'subscription_dropped', 'اشتراک این دستگاه دیگر کار نمی‌کند.');
      }
      db.saveSubscription(id, { endpoint, ...keys }, clock.now());
      const others = db.getSubscriptions(id).filter((other) => other.endpoint !== endpoint);
      for (const old of others.slice(MAX_SUBSCRIPTIONS - 1)) db.deleteSubscription(id, old.endpoint);
    });
    return { ok: true };
  });

  api.delete('/push/subscriptions', (request) => {
    const { endpoint } = parseBody(unsubscribeBody, request.body);
    // The same answer when there is no such subscription, or it belongs to another member.
    homeOf(request).db.deleteSubscription(request.session!.member.id, endpoint);
    return { ok: true };
  });

  // Not async: the check and the new row must not be parted by another request.
  api.post('/notify/test', (request): Promise<TestResult> => {
    parseBody(emptyBody, request.body);
    const { db, clock, notifier } = homeOf(request);
    const { id } = request.session!.member;
    const now = clock.now();
    if (db.countTests(id, now - TESTS_MS) >= MAX_TESTS) {
      throw new HttpError(429, 'too_many_tests', 'سه خبر آزمایشی فرستاده‌اید؛ چند دقیقه‌ی دیگر دوباره امتحان کنید.');
    }
    return notifier.sendTest(id, now);
  });
}
