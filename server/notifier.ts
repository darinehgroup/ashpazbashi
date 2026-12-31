import type { FastifyBaseLogger } from 'fastify';
import type { Channel, PushMessage, TestResult } from '../core/api.ts';
import { type Digest, digestOf, isEmpty } from '../core/digest.ts';
import { maskPhone } from '../core/phone.ts';
import { newsMessage, shoppingReminder, stepReminder, TEST_MESSAGE } from '../core/pushText.ts';
import { isQuiet, localDay, localTime } from '../core/quiet.ts';
import { newsSms, TEST_SMS } from '../core/smsText.ts';
import type { Config } from './config.ts';
import type { Db, Delivery, Message, PushDelivery, Recipient, SmsDelivery } from './db.ts';
import type { Senders, SendResult } from './senders/sender.ts';

const MINUTE = 60 * 1000;

export type Timing = {
  /** How long news is collected, from the first change on. */
  pushWindowMs: number;
  smsWindowMs: number;
  tickMs: number;
  /** The wait after each failed attempt; the attempt after the last wait is the final one. */
  retryDelaysMs: number[];
  /**
   * More waits after those, while the push service cannot be reached: the network of the server may be down for
   * a while. Not for SMS: one that was sent but not confirmed would come, and cost, again and again.
   */
  outageDelaysMs: number[];
};

export const DEFAULT_TIMING: Timing = {
  pushWindowMs: 60_000,
  smsWindowMs: 300_000,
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

const TEST_MESSAGES: Record<Channel, Message> = {
  push: { channel: 'push', payload: TEST_MESSAGE },
  sms: { channel: 'sms', payload: TEST_SMS },
};

export type Notifier = ReturnType<typeof createNotifier>;

type Options = {
  db: Db;
  senders: Senders;
  sms: Pick<Config['sms'], 'paramMax' | 'dailyCap'>;
  timing: Timing;
  log: FastifyBaseLogger;
};

/**
 * Turns the events of the home into news and sends it. Everything it has to remember is in the database,
 * so a restart loses nothing.
 */
export function createNotifier({ db, senders, sms, timing, log }: Options) {
  const windowMs: Record<Channel, number> = { push: timing.pushWindowMs, sms: timing.smsWindowMs };
  const channels: Channel[] = senders.sms ? ['push', 'sms'] : ['push'];
  /** The deliveries that are being sent right now, so that no other tick sends them too. */
  const sending = new Map<number, Promise<TestResult>>();

  /** What the channel says about the digest; null when that is nothing. */
  function newsFor(channel: Channel, digest: Digest): Message | null {
    if (channel === 'push') return isEmpty(digest) ? null : { channel, payload: newsMessage(digest) };
    const payload = newsSms(digest, sms.paramMax);
    return payload && { channel, payload };
  }

  /** How many SMS of the member count for the cap on this local day of the home. */
  function countSmsToday(memberId: number, now: number): number {
    const { timezone } = db.getHome()!;
    const today = localDay(now, timezone);
    return db.getSmsTimes(memberId, now - 2 * DAY).filter((at) => localDay(at, timezone) === today).length;
  }

  /** Makes the news of one member when it is time. Runs inside a transaction: the news and the cursor go together. */
  function collect(channel: Channel, recipient: Recipient, timezone: string, now: number) {
    const lastEventId = db.getLastEventId();
    if (recipient.cursor === lastEventId) return;
    const events = db.getListEvents(recipient.cursor);
    const first = events.find((event) => event.memberId !== recipient.id);
    if (first) {
      if (now - first.at < windowMs[channel]) return;
      if (recipient.quietEnabled && isQuiet(now, timezone, recipient.quietStart, recipient.quietEnd)) return;
      const news = newsFor(channel, digestOf(events, recipient.id));
      if (news) {
        const span = { from: first.id, to: events.at(-1)!.id };
        const capped = channel === 'sms' && countSmsToday(recipient.id, now) >= sms.dailyCap;
        db.createDelivery({ memberId: recipient.id, kind: 'news', ...news, events: span, capped }, now);
      }
    }
    db.setCursor(recipient.id, channel, lastEventId);
  }

  function collectAll(now: number) {
    const home = db.getHome();
    if (!home) return;
    for (const channel of channels) {
      for (const recipient of db.getRecipients(channel)) collect(channel, recipient, home.timezone, now);
    }
  }

  /**
   * Reminds of the steps and the shopping of the plans whose time has come. Only on the phone: an SMS costs
   * money, and its template has no room for this. Runs inside a transaction.
   */
  function remind(now: number) {
    const home = db.getHome();
    if (!home) return;
    const { timezone } = home;
    const recipients = db.getRecipients('push');
    const awake = recipients.filter((r) => !r.quietEnabled || !isQuiet(now, timezone, r.quietStart, r.quietEnd));
    const send = (memberId: number, payload: PushMessage) =>
      void db.createDelivery({ memberId, kind: 'reminder', channel: 'push', payload }, now);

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
  function sendPush(delivery: PushDelivery): Promise<SendResult[]> {
    const { id, memberId, channel } = delivery;
    return Promise.all(
      db.getSubscriptions(memberId).map(async (target) => {
        const result = await senders.push.send(delivery, target);
        if (!result.ok) {
          log.warn({ delivery: id, channel, error: result.error, detail: result.detail }, 'not delivered');
          if (result.gone) db.deleteSubscription(memberId, target.endpoint);
        }
        return result;
      }),
    );
  }

  /** Sends to the number of the member, if there is one now and it is verified. */
  async function sendSms(delivery: SmsDelivery): Promise<SendResult[]> {
    const { id, memberId, channel } = delivery;
    const { phone, phoneVerified } = db.getPhone(memberId);
    if (!senders.sms || !phone || !phoneVerified) return [];
    const result = await senders.sms.send(delivery, phone);
    if (!result.ok) {
      const { error, detail } = result;
      log.warn({ delivery: id, channel, phone: maskPhone(phone), error, detail }, 'not delivered');
    }
    return [result];
  }

  /** One target that accepts is enough. */
  async function attemptDelivery(delivery: Delivery, now: number): Promise<TestResult> {
    const { id, kind } = delivery;
    const results = await (delivery.channel === 'push' ? sendPush(delivery) : sendSms(delivery));
    if (results.some((result) => result.ok)) {
      db.deliverySent(id, now);
      return { ok: true };
    }
    // Devices that are gone do not matter while another one has a different problem.
    const problem = results.find((result) => !result.ok && !result.gone);
    const reason = problem && !problem.ok ? problem.error : 'gone';
    // The member is waiting for the result of a test, so it gets only one attempt.
    const isOutage = delivery.channel === 'push' && reason === 'unreachable';
    const delays = isOutage ? [...timing.retryDelaysMs, ...timing.outageDelaysMs] : timing.retryDelaysMs;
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
      const due = db.getDueDeliveries(now).filter(({ id, channel }) => channels.includes(channel) && !sending.has(id));
      const ready = due.filter((delivery) => !mustWait(delivery, now));
      await Promise.all(ready.map((delivery) => deliver(delivery, now)));
    },
    /** Sends a test to this member at once, whatever the window and the quiet hours say. The caller checks the cap. */
    sendTest(memberId: number, channel: Channel, now: number): Promise<TestResult> {
      return deliver(db.createDelivery({ memberId, kind: 'test', ...TEST_MESSAGES[channel] }, now), now);
    },
    countSmsToday,
    /** Resolves when nothing is being sent; a result that is not written down would be sent again. */
    async idle(): Promise<void> {
      await Promise.allSettled(sending.values());
    },
  };
}
