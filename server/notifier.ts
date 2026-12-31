import type { FastifyBaseLogger } from 'fastify';
import type { PushMessage, TestResult } from '../core/api.ts';
import { type Digest, digestOf, isEmpty } from '../core/digest.ts';
import { newsMessage, shoppingReminder, stepReminder, TEST_MESSAGE } from '../core/pushText.ts';
import { isQuiet, localDay, localTime } from '../core/quiet.ts';
import type { Db, Delivery, Recipient } from './db.ts';
import type { Senders, SendResult } from './senders/sender.ts';

const MINUTE = 60 * 1000;

export type Timing = {
  /** How long news is collected, from the first change on. */
  pushWindowMs: number;
  tickMs: number;
  /** The wait after each failed attempt; the attempt after the last wait is the final one. */
  retryDelaysMs: number[];
  /**
   * More waits after those, while the push service cannot be reached: the network of the server may be down for
   * a while.
   */
  outageDelaysMs: number[];
};

export const DEFAULT_TIMING: Timing = {
  pushWindowMs: 60_000,
  tickMs: 5_000,
  retryDelaysMs: [30_000, 120_000],
  // With the two above, about an hour.
  outageDelaysMs: [5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE],
};

const DAY = 24 * 60 * MINUTE;
/** How long before a step or the last moment to shop the reminder comes. */
const STEP_AHEAD_MS = 10 * MINUTE;
const SHOPPING_AHEAD_MS = 120 * MINUTE;
/** After that long, for example while the server was off, a reminder is no use any more. */
const TOO_LATE_MS = 60 * MINUTE;

export type Notifier = ReturnType<typeof createNotifier>;

type Options = {
  db: Db;
  senders: Senders;
  timing: Timing;
  log: FastifyBaseLogger;
};

/**
 * Turns the events of the home into news and sends it. Everything it has to remember is in the database,
 * so a restart loses nothing.
 */
export function createNotifier({ db, senders, timing, log }: Options) {
  /** The deliveries that are being sent right now, so that no other tick sends them too. */
  const sending = new Map<number, Promise<TestResult>>();

  /** Makes the news of one member when it is time. Runs inside a transaction: the news and the cursor go together. */
  function collect(recipient: Recipient, timezone: string, now: number) {
    const lastEventId = db.getLastEventId();
    if (recipient.cursor === lastEventId) return;
    const events = db.getListEvents(recipient.cursor);
    const first = events.find((event) => event.memberId !== recipient.id);
    if (first) {
      if (now - first.at < timing.pushWindowMs) return;
      if (recipient.quietEnabled && isQuiet(now, timezone, recipient.quietStart, recipient.quietEnd)) return;
      const digest = digestOf(events, recipient.id);
      if (!isEmpty(digest)) {
        const span = { from: first.id, to: events.at(-1)!.id };
        db.createDelivery({ memberId: recipient.id, kind: 'news', payload: newsMessage(digest), events: span }, now);
      }
    }
    db.setCursor(recipient.id, lastEventId);
  }

  function collectAll(now: number) {
    const home = db.getHome();
    if (!home) return;
    for (const recipient of db.getRecipients()) collect(recipient, home.timezone, now);
  }

  /** Reminds of the steps and the shopping of the plans whose time has come. Runs inside a transaction. */
  function remind(now: number) {
    const home = db.getHome();
    if (!home) return;
    const { timezone } = home;
    const recipients = db.getRecipients();
    const awake = recipients.filter((r) => !r.quietEnabled || !isQuiet(now, timezone, r.quietStart, r.quietEnd));
    const send = (memberId: number, payload: PushMessage) =>
      void db.createDelivery({ memberId, kind: 'reminder', payload }, now);

    for (const [planId, steps] of Map.groupBy(db.getDueTasks(now + STEP_AHEAD_MS), (step) => step.planId)) {
      for (const { key } of steps) db.setReminded('plan_tasks', planId, key, now);
      const due = steps.filter(({ startsAt }) => startsAt > now - TOO_LATE_MS);
      if (!due.length) continue;
      const payload = stepReminder(planId, due.map((step) => ({ ...step, time: localTime(step.startsAt, timezone) })));
      // The one who made the plan cooks; the hours of the plan are theirs, so it does not wait for the morning.
      const cook = recipients.filter(({ id }) => id === steps[0]!.madeBy);
      for (const { id } of cook.length ? cook : awake) send(id, payload);
    }

    for (const [planId, things] of Map.groupBy(db.getDueShopping(now + SHOPPING_AHEAD_MS), (thing) => thing.planId)) {
      const due = things.filter(({ buyBy }) => buyBy > now - TOO_LATE_MS);
      // Everyone may be asleep still; the next tick looks again.
      if (due.length && !awake.length) continue;
      for (const { key } of things) db.setReminded('plan_shopping', planId, key, now);
      if (!due.length) continue;
      const names = due.map(({ itemName }) => itemName);
      const payload = shoppingReminder(planId, due[0]!.title, names, localTime(due[0]!.buyBy, timezone));
      for (const { id } of awake) send(id, payload);
    }
  }

  /** News whose next attempt falls into the quiet hours waits for their end, like any other news. */
  function mustWait({ memberId, kind }: Delivery, now: number): boolean {
    const home = db.getHome();
    if (kind !== 'news' || !home) return false;
    const { quietEnabled, quietStart, quietEnd } = db.getNotificationSettings(memberId);
    return quietEnabled && isQuiet(now, home.timezone, quietStart, quietEnd);
  }

  function deliver(delivery: Delivery, now: number): Promise<TestResult> {
    const attempt = attemptDelivery(delivery, now).finally(() => sending.delete(delivery.id));
    sending.set(delivery.id, attempt);
    return attempt;
  }

  /** Sends to every device of the member. */
  function sendToAll(delivery: Delivery): Promise<SendResult[]> {
    const { id, memberId } = delivery;
    return Promise.all(
      db.getSubscriptions(memberId).map(async (target) => {
        const result = await senders.push.send(delivery, target);
        if (!result.ok) {
          log.warn({ delivery: id, error: result.error, detail: result.detail }, 'not delivered');
          if (result.gone) db.deleteSubscription(memberId, target.endpoint);
        }
        return result;
      }),
    );
  }

  /** One target that accepts is enough. */
  async function attemptDelivery(delivery: Delivery, now: number): Promise<TestResult> {
    const { id, kind } = delivery;
    const results = await sendToAll(delivery);
    if (results.some((result) => result.ok)) {
      db.deliverySent(id, now);
      return { ok: true };
    }
    // Devices that are gone do not matter while another one has a different problem.
    const problem = results.find((result) => !result.ok && !result.gone);
    const reason = problem && !problem.ok ? problem.error : 'gone';
    // The member is waiting for the result of a test, so it gets only one attempt.
    const delays = reason === 'unreachable' ? [...timing.retryDelaysMs, ...timing.outageDelaysMs] : timing.retryDelaysMs;
    const delay = kind !== 'test' ? delays[delivery.attempts] : undefined;
    db.deliveryFailed(id, reason, delay === undefined ? null : now + delay, now);
    return { ok: false, reason };
  }

  return {
    /** Makes the news and the reminders whose time has come and sends all that is due; resolves when these attempts are over. */
    async tick(now: number): Promise<void> {
      db.tx(() => {
        collectAll(now);
        remind(now);
      });
      const due = db.getDueDeliveries(now).filter(({ id }) => !sending.has(id));
      const ready = due.filter((delivery) => !mustWait(delivery, now));
      await Promise.all(ready.map((delivery) => deliver(delivery, now)));
    },
    /** Sends a test to this member at once, whatever the window and the quiet hours say. */
    sendTest(memberId: number, now: number): Promise<TestResult> {
      return deliver(db.createDelivery({ memberId, kind: 'test', payload: TEST_MESSAGE }, now), now);
    },
    /** Whether nothing is being sent right now. */
    isIdle: () => sending.size === 0,
    /** When to look at this home again if nothing happens meanwhile; 0 for soon and null for never. */
    getNextWork: () => db.getNextWork(STEP_AHEAD_MS, SHOPPING_AHEAD_MS),
    /** Resolves when nothing is being sent; a result that is not written down would be sent again. */
    async idle(): Promise<void> {
      await Promise.allSettled(sending.values());
    },
  };
}
