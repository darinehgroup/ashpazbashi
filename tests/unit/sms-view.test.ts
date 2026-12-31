import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notifications } from '../../core/api.ts';
import { CODE_KEY, createLocal } from '../../web/src/local.ts';
import { rowStatus, visibleFailure } from '../../web/src/news.ts';
import {
  checkNumber,
  codeProblem,
  countdown,
  digitsOnly,
  pastedCode,
  persianDigits,
  secondsLeft,
  shortPhone,
  smsFailureText,
  spokenPhone,
} from '../../web/src/sms.ts';

test('digits are shown in Persian, whatever they were typed with', () => {
  assert.equal(persianDigits('0912 ٣٤٥-۶789'), '۰۹۱۲ ۳۴۵-۶۷۸۹');
  assert.equal(persianDigits('+98 (912)'), '+۹۸ (۹۱۲)');
  assert.equal(digitsOnly('کد: ۰4٢ 8'), '۰۴۲۸');
});

test('a number is checked before it is sent, and nothing is cut from it', () => {
  for (const text of ['09123456789', '۰۹۱۲ ۳۴۵ ۶۷۸۹', '+۹۸۹۱۲۳۴۵۶۷۸۹', '0098-912-345-6789']) {
    assert.deepEqual(checkNumber(text), { phone: '09123456789' }, text);
  }
  assert.deepEqual(checkNumber('  '), { error: 'شماره‌ی همراه را بنویسید.' });
  const wrong = { error: 'شماره‌ی همراه را درست وارد کنید. مثلاً ۰۹۱۲۱۲۳۴۵۶۷' };
  for (const text of ['0912345678', '091234567890', '09123456789 09123456780', 'علی 09123456789']) {
    assert.deepEqual(checkNumber(text), wrong, text);
  }
});

test('a code keeps its leading zero and is found in a pasted message', () => {
  assert.equal(pastedCode('04281'), '۰۴۲۸۱');
  assert.equal(pastedCode('آشپزباشی\nکد تأیید: ۰۴۲۸۱'), '۰۴۲۸۱');
  assert.equal(pastedCode('0 4 2 8 1'), '۰۴۲۸۱');
  // Nothing is guessed: the field then takes the text as it comes.
  assert.equal(pastedCode('1234'), null);
  assert.equal(pastedCode('12345 یا 54321'), null);
  assert.equal(pastedCode('123456'), null);
});

test('a code that is not whole is not sent, so it costs no attempt', () => {
  assert.equal(codeProblem(''), 'کد تأیید را بنویسید.');
  assert.equal(codeProblem('۱۲۳۴'), 'کد باید ۵ رقم باشد.');
  assert.equal(codeProblem('۱۲۳۴۵'), null);
});

test('the number is short while its code is awaited, also when spoken', () => {
  assert.equal(shortPhone('09123454567'), '۰۹۱۲…۴۵۶۷');
  assert.equal(
    spokenPhone('09123454567'),
    'شماره‌ای که با صفر، نه، یک، دو شروع می‌شود و به چهار، پنج، شش، هفت ختم می‌شود',
  );
});

test('the countdown rounds up and reads as minutes and seconds', () => {
  assert.equal(countdown(secondsLeft(120_000, 0)), '۰۲:۰۰');
  assert.equal(countdown(secondsLeft(120_000, 36_000)), '۰۱:۲۴');
  assert.equal(countdown(secondsLeft(120_000, 119_999)), '۰۰:۰۱');
  assert.equal(countdown(secondsLeft(120_000, 125_000)), '۰۰:۰۰');
});

test('a failed SMS is told with the reason the server knows', () => {
  assert.equal(smsFailureText('unreachable'), 'آخرین پیامک شما فرستاده نشد (سرویس پیامک پاسخ نداد).');
  assert.equal(smsFailureText('rejected'), 'آخرین پیامک شما فرستاده نشد (سرویس پیامک آن را نپذیرفت).');
  assert.equal(smsFailureText('something new'), 'آخرین پیامک شما فرستاده نشد (دلیل ارسال نشدن مشخص نیست).');
});

const settings = (changes: Partial<Notifications> = {}): Notifications => ({
  notifyPush: false,
  notifySms: true,
  quietEnabled: true,
  quietStart: '22:30',
  quietEnd: '07:30',
  pushKey: 'key',
  subscriptionCount: 0,
  smsConfigured: true,
  phone: '09123456789',
  phoneVerified: true,
  smsToday: 0,
  smsCap: 10,
  lastFailure: null,
  ...changes,
});
const failure = { channel: 'sms', at: 0, reason: 'unreachable' } as const;

test('the row under "more" knows about SMS', () => {
  assert.deepEqual(rowStatus(settings(), 'unknown'), { text: 'فقط پیامک', warning: false });
  assert.deepEqual(rowStatus(settings({ notifySms: false }), 'unknown'), { text: 'خاموش', warning: false });
  assert.deepEqual(rowStatus(settings({ lastFailure: failure }), 'unknown'), {
    text: 'آخرین پیامک فرستاده نشد',
    warning: true,
  });
});

test('a failed SMS is not told of while SMS is off or not set up', () => {
  assert.deepEqual(visibleFailure(settings({ lastFailure: failure })), failure);
  assert.equal(visibleFailure(settings({ lastFailure: failure, notifySms: false })), null);
  assert.equal(visibleFailure(settings({ lastFailure: failure, smsConfigured: false })), null);
});

test('leaving the account forgets the times of a code', () => {
  const entries = new Map([[CODE_KEY, '{"expiresAt":1,"resendAt":1}']]);
  const local = createLocal(() => ({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  }));
  local.clear();
  assert.equal(entries.has(CODE_KEY), false);
});
