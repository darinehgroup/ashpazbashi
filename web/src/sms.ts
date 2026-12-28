// What the SMS section says about numbers, codes and time. No DOM here, so node:test can run it.
import type { FailureReason } from '../../core/api.ts';
import { normalizePhone } from '../../core/phone.ts';
import { latinDigits } from '../../core/text.ts';

export const CODE_LENGTH = 5;

/** The times of the server (server/routes/phone.ts), for when its answer did not arrive. */
export const CODE_MS = 2 * 60 * 1000;
export const RESEND_MS = 60 * 1000;

const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';

/** With Persian digits in place of the Latin and Arabic ones; the length stays the same. */
export const persianDigits = (text: string) => latinDigits(text).replace(/\d/g, (digit) => PERSIAN[Number(digit)]!);

/** Only the digits of a text, as Persian ones. */
export const digitsOnly = (text: string) => persianDigits(latinDigits(text).replace(/\D/g, ''));

/** The code inside a pasted text such as "کد تأیید: 04281", or null when there is not exactly one. */
export function pastedCode(text: string): string | null {
  const runs = latinDigits(text).match(/\d+/g) ?? [];
  const whole = runs.filter((run) => run.length === CODE_LENGTH);
  if (whole.length === 1) return persianDigits(whole[0]!);
  // Written apart, like "0 4 2 8 1".
  const joined = digitsOnly(text);
  return runs.every((run) => run.length === 1) && joined.length === CODE_LENGTH ? joined : null;
}

export type CheckedNumber = { phone: string } | { error: string };

export function checkNumber(text: string): CheckedNumber {
  if (!text.trim()) return { error: 'شماره‌ی همراه را بنویسید.' };
  const phone = normalizePhone(text);
  return phone ? { phone } : { error: 'شماره‌ی همراه را درست وارد کنید. مثلاً ۰۹۱۲۱۲۳۴۵۶۷' };
}

export function codeProblem(code: string): string | null {
  if (!code) return 'کد تأیید را بنویسید.';
  return code.length < CODE_LENGTH ? 'کد باید ۵ رقم باشد.' : null;
}

/** "۰۹۱۲…۴۵۶۷" */
export const shortPhone = (phone: string) => persianDigits(`${phone.slice(0, 4)}…${phone.slice(-4)}`);

const NAMES = ['صفر', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const spoken = (digits: string) => [...digits].map((digit) => NAMES[Number(digit)]).join('، ');

/** What a screen reader says in place of shortPhone(). */
export const spokenPhone = (phone: string) =>
  `شماره‌ای که با ${spoken(phone.slice(0, 4))} شروع می‌شود و به ${spoken(phone.slice(-4))} ختم می‌شود`;

/** Whole seconds, rounded up, so that "0" shows only when the time is over. */
export const secondsLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000));

const two = (number: number) => number.toLocaleString('fa-IR', { minimumIntegerDigits: 2 });

/** "۰۱:۲۴" */
export const countdown = (seconds: number) => `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;

const REASONS: Record<FailureReason, string> = {
  unreachable: 'سرویس پیامک پاسخ نداد',
  gone: 'شماره‌ی همراه حذف شده بود',
  rejected: 'سرویس پیامک آن را نپذیرفت',
};

export const smsFailureText = (reason: string) =>
  `آخرین پیامک شما فرستاده نشد (${REASONS[reason as FailureReason] ?? 'دلیل ارسال نشدن مشخص نیست'}).`;
