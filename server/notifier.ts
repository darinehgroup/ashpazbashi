import type { FastifyBaseLogger } from 'fastify';
import type { Channel, TestResult } from '../core/api.ts';
import { type Digest, digestOf, isEmpty } from '../core/digest.ts';
import { maskPhone } from '../core/phone.ts';
import { newsMessage, TEST_MESSAGE } from '../core/pushText.ts';
import { isQuiet, localDay } from '../core/quiet.ts';
import { newsSms, TEST_SMS } from '../core/smsText.ts';
import type { Config } from './config.ts';
import type { Db, Delivery, Message, PushDelivery, Recipient, SmsDelivery } from './db.ts';
import type { Senders, SendResult } from './senders/sender.ts';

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

const DAY = 24 * 60 * 60 * 1000;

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
        db.createDelivery({ memberId: recipient.id, ...news, events: span, capped }, now);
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
    const delay = kind === 'news' ? timing.retryDelaysMs[delivery.attempts] : undefined;
    db.deliveryFailed(id, reason, delay === undefined ? null : now + delay, now);
    return { ok: false, reason };
  }

  return {
    /** Makes the news whose time has come and sends all that is due; resolves when these attempts are over. */
    async tick(now: number): Promise<void> {
      db.tx(() => collectAll(now));
      const due = db.getDueDeliveries(now).filter(({ id, channel }) => channels.includes(channel) && !sending.has(id));
      await Promise.all(due.map((delivery) => deliver(delivery, now)));
    },
    /** Sends a test to this member at once, whatever the window and the quiet hours say. The caller checks the cap. */
    sendTest(memberId: number, channel: Channel, now: number): Promise<TestResult> {
      return deliver(db.createDelivery({ memberId, ...TEST_MESSAGES[channel] }, now), now);
    },
    countSmsToday,
    /** Resolves when nothing is being sent; a result that is not written down would be sent again. */
    async idle(): Promise<void> {
      await Promise.allSettled(sending.values());
    },
  };
}
