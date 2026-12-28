// What the "news" page and its row say and draw. No DOM here, so node:test can run it.
import type { FailureReason, Notifications } from '../../core/api.ts';
import { dayLabel } from './format.ts';

/** Whether this device gets the news. 'unknown' until that has been looked at, and while news is off. */
export type Device = 'unknown' | 'connected' | 'missing';

export const REASONS: Record<FailureReason, string> = {
  unreachable: 'سرویس نوتیفیکیشن جواب نداد.',
  gone: 'اتصال این دستگاه به نوتیفیکیشن قطع شده بود.',
  rejected: 'سرویس نوتیفیکیشن خبر را نپذیرفت.',
};

/** The server may one day know more reasons than this page does. */
export const reasonText = (reason: string) => REASONS[reason as FailureReason] ?? 'دلیلش مشخص نیست.';

/** Whether this member gets SMS. */
export const smsOn = ({ smsConfigured, notifySms, phoneVerified }: Notifications) =>
  smsConfigured && notifySms && phoneVerified;

/** The failure to tell about: a channel that is off has none. */
export function visibleFailure(settings: Notifications): Notifications['lastFailure'] {
  const failure = settings.lastFailure;
  if (!failure) return null;
  const on = failure.channel === 'push' ? settings.notifyPush : smsOn(settings);
  return on ? failure : null;
}

export type RowStatus = { text: string; warning: boolean };

/** The second line of the row under "more"; null while it is not known. */
export function rowStatus(settings: Notifications | null, device: Device): RowStatus | null {
  if (!settings) return null;
  const failure = visibleFailure(settings);
  if (failure) {
    return { text: failure.channel === 'sms' ? 'آخرین پیامک فرستاده نشد' : 'آخرین خبر فرستاده نشد', warning: true };
  }
  if (!settings.notifyPush) return { text: smsOn(settings) ? 'فقط پیامک' : 'خاموش', warning: false };
  if (device === 'unknown') return null;
  return { text: device === 'connected' ? 'روشن' : 'این دستگاه وصل نیست', warning: false };
}

const fa = (number: number, digits = 1) => number.toLocaleString('fa-IR', { minimumIntegerDigits: digits });

/** "۷:۳۰" for '07:30'. */
export function clockLabel(time: string): string {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return `${fa(hour)}:${fa(minute, 2)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "امروز ۹:۱۰", "دیروز ۱۸:۴۰" or "۴ دی، ۱۸:۴۰": when something was not delivered. */
export function failedLabel(at: number, now: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const time = clockLabel(parts.format(at));
  const day = dayLabel(at, timeZone);
  if (day === dayLabel(now, timeZone)) return `امروز ${time}`;
  if (day === dayLabel(now - DAY_MS, timeZone)) return `دیروز ${time}`;
  const [, number, month] = day.split(' ');
  return `${number} ${month}، ${time}`;
}

/** The choices of the two lists, and the saved time when it is not one of them. */
export function timeChoices(current: string): string[] {
  const halves = Array.from({ length: 48 }, (_, index) => {
    const hour = String(Math.floor(index / 2)).padStart(2, '0');
    return `${hour}:${index % 2 ? '30' : '00'}`;
  });
  return halves.includes(current) ? halves : [...halves, current].sort();
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const WHOLE = 24 * 60;
const NOON = 12 * 60;

/** The quiet span on a ruler from noon to noon, in percent; in two pieces when it passes noon. */
export function rulerPieces(start: string, end: string): { from: number; size: number }[] {
  const from = (minutes(start) - NOON + WHOLE) % WHOLE;
  const length = (minutes(end) - minutes(start) + WHOLE) % WHOLE;
  if (length === 0) return [];
  const pieces =
    from + length <= WHOLE
      ? [{ from, size: length }]
      : [
          { from, size: WHOLE - from },
          { from: 0, size: from + length - WHOLE },
        ];
  const percent = (value: number) => (value / WHOLE) * 100;
  return pieces.map((piece) => ({ from: percent(piece.from), size: percent(piece.size) }));
}

export const quietNote = (end: string) =>
  `در این ساعت‌ها خبری نمی‌آید و ${end >= '04:00' && end < '12:00' ? 'صبح' : 'بعد از آن'} همه یک‌جا می‌رسد.`;
