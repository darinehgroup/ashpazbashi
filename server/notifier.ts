import type { FastifyBaseLogger } from 'fastify';
import type { Channel, TestResult } from '../core/api.ts';
import { digestOf, isEmpty } from '../core/digest.ts';
import { newsMessage, TEST_MESSAGE } from '../core/pushText.ts';
import { isQuiet } from '../core/quiet.ts';
import type { Db, Delivery, Recipient } from './db.ts';
import type { Senders } from './senders/sender.ts';

export type Timing = {
  /** How long news is collected, from the first change on. */
  pushWindowMs: number;
  smsWindowMs: number;
  tickMs: number;
  /** The wait after each failed attempt; the attempt after the last wait is the final one. */
  retryDelaysMs: number[];
};

export const DEFAULT_TIMING: Timing = {
  pushWindowMs: 60_000,
  smsWindowMs: 300_000,
  tickMs: 5_000,
  retryDelaysMs: [30_000, 120_000],
};

export type Notifier = ReturnType<typeof createNotifier>;

type Options = { db: Db; senders: Senders; timing: Timing; log: FastifyBaseLogger };

/**
 * Turns the events of the home into news and sends it. Everything it has to remember is in the database,
 * so a restart loses nothing.
 */
export function createNotifier({ db, senders, timing, log }: Options) {
  const windowMs: Record<Channel, number> = { push: timing.pushWindowMs, sms: timing.smsWindowMs };
  const channels = Object.keys(senders) as (keyof Senders)[];
  /** The deliveries that are being sent right now, so that no other tick sends them too. */
  const sending = new Map<number, Promise<TestResult>>();

  /** Makes the news of one member when it is time. Runs inside a transaction: the news and the cursor go together. */
  function collect(channel: Channel, recipient: Recipient, timezone: string, now: number) {
    const lastEventId = db.getLastEventId();
    if (recipient.cursor === lastEventId) return;
    const events = db.getListEvents(recipient.cursor);
    const first = events.find((event) => event.memberId !== recipient.id);
    if (first) {
      if (now - first.at < windowMs[channel]) return;
      if (recipient.quietEnabled && isQuiet(now, timezone, recipient.quietStart, recipient.quietEnd)) return;
      const digest = digestOf(events, recipient.id);
      if (!isEmpty(digest)) {
        const span = { from: first.id, to: events.at(-1)!.id };
        db.createDelivery({ memberId: recipient.id, channel, payload: newsMessage(digest), events: span }, now);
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

  function deliver(delivery: Delivery, now: number): Promise<TestResult> {
    const attempt = attemptDelivery(delivery, now).finally(() => sending.delete(delivery.id));
    sending.set(delivery.id, attempt);
    return attempt;
  }

  /** Sends to every device of the member; one that accepts is enough. */
  async function attemptDelivery(delivery: Delivery, now: number): Promise<TestResult> {
    const { id, memberId, channel, kind } = delivery;
    const results = await Promise.all(
      db.getSubscriptions(memberId).map(async (target) => {
        const result = await senders.push.send(delivery, target);
        if (!result.ok) {
          log.warn({ delivery: id, channel, error: result.error, detail: result.detail }, 'not delivered');
          if (result.gone) db.deleteSubscription(memberId, target.endpoint);
        }
        return result;
      }),
    );
    if (results.some((result) => result.ok)) {
      db.deliverySent(id, now);
      return { ok: true };
    }
    // Devices that are gone do not matter while another one has a different problem.
    const problem = results.find((result) => !result.ok && !result.gone);
    const reason = problem && !problem.ok ? problem.error : 'gone';
    // The member is waiting for the result of a test, so it gets only one attempt.
    const delay = kind === 'news' ? timing.retryDelaysMs[delivery.attempts] : undefined;
    db.deliveryFailed(id, reason, delay === undefined ? null : now + delay, now);
    return { ok: false, reason };
  }

  return {
    /** Makes the news whose time has come and sends all that is due; resolves when these attempts are over. */
    async tick(now: number): Promise<void> {
      db.tx(() => collectAll(now));
      const due = db.getDueDeliveries(now).filter(({ id }) => !sending.has(id));
      await Promise.all(due.map((delivery) => deliver(delivery, now)));
    },
    /** Sends a test to the devices of this member at once, whatever the window and the quiet hours say. */
    sendTest(memberId: number, now: number): Promise<TestResult> {
      return deliver(db.createDelivery({ memberId, channel: 'push', payload: TEST_MESSAGE }, now), now);
    },
    /** Resolves when nothing is being sent; a result that is not written down would be sent again. */
    async idle(): Promise<void> {
      await Promise.allSettled(sending.values());
    },
  };
}
