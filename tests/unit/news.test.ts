import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notifications } from '../../core/api.ts';
import {
  clockLabel,
  failedLabel,
  quietNote,
  reasonText,
  rowStatus,
  rulerPieces,
  timeChoices,
  visibleFailure,
} from '../../web/src/news.ts';
import { parseRoute } from '../../web/src/route.ts';

const settings = (changes: Partial<Notifications> = {}): Notifications => ({
  notifyPush: true,
  notifySms: false,
  quietEnabled: true,
  quietStart: '22:30',
  quietEnd: '07:30',
  pushKey: 'key',
  subscriptionCount: 1,
  smsConfigured: false,
  phone: null,
  phoneVerified: false,
  smsToday: 0,
  smsCap: 10,
  lastFailure: null,
  ...changes,
});
const FAILURE = { channel: 'push', at: 0, reason: 'unreachable' } as const;

test('the news page has its own address', () => {
  assert.deepEqual(parseRoute('#/more/notifications'), { name: 'notifications' });
});

test('the row under "more" tells where the news stands', () => {
  assert.equal(rowStatus(null, 'unknown'), null);
  assert.deepEqual(rowStatus(settings({ notifyPush: false }), 'unknown'), { text: 'خاموش', warning: false });
  assert.deepEqual(rowStatus(settings(), 'connected'), { text: 'روشن', warning: false });
  assert.deepEqual(rowStatus(settings(), 'missing'), { text: 'این دستگاه وصل نیست', warning: false });
  assert.equal(rowStatus(settings(), 'unknown'), null);
  assert.deepEqual(rowStatus(settings({ lastFailure: FAILURE }), 'connected'), {
    text: 'آخرین خبر فرستاده نشد',
    warning: true,
  });
});

test('a failure of a channel that is off is not shown', () => {
  assert.equal(visibleFailure(settings({ notifyPush: false, lastFailure: FAILURE })), null);
  assert.deepEqual(visibleFailure(settings({ lastFailure: FAILURE })), FAILURE);
  assert.deepEqual(rowStatus(settings({ notifyPush: false, lastFailure: FAILURE }), 'unknown'), {
    text: 'خاموش',
    warning: false,
  });
});

test('every reason is a plain sentence', () => {
  assert.equal(reasonText('unreachable'), 'سرویس نوتیفیکیشن جواب نداد.');
  assert.equal(reasonText('gone'), 'اتصال این دستگاه به نوتیفیکیشن قطع شده بود.');
  assert.equal(reasonText('rejected'), 'سرویس نوتیفیکیشن خبر را نپذیرفت.');
  assert.equal(reasonText('HTTP 500 from fcm'), 'دلیلش مشخص نیست.');
});

test('times are written with Persian digits, on a clock of 24 hours', () => {
  assert.equal(clockLabel('07:30'), '۷:۳۰');
  assert.equal(clockLabel('22:00'), '۲۲:۰۰');
  assert.equal(clockLabel('00:05'), '۰:۰۵');
});

test('the time of a failure: today, yesterday or the date', () => {
  const zone = 'Asia/Tehran';
  const now = Date.UTC(2026, 11, 28, 12); // 7 Dey 1405, 15:30
  assert.equal(failedLabel(Date.UTC(2026, 11, 28, 5, 40), now, zone), 'امروز ۹:۱۰');
  assert.equal(failedLabel(Date.UTC(2026, 11, 27, 15, 10), now, zone), 'دیروز ۱۸:۴۰');
  assert.equal(failedLabel(Date.UTC(2026, 11, 25, 15, 10), now, zone), '۴ دی، ۱۸:۴۰');
});

test('the lists offer every half hour, and the saved time when it is another one', () => {
  const choices = timeChoices('07:30');
  assert.equal(choices.length, 48);
  assert.deepEqual([choices[0], choices[1], choices.at(-1)], ['00:00', '00:30', '23:30']);
  const own = timeChoices('07:45');
  assert.equal(own.length, 49);
  assert.equal(own[own.indexOf('07:45') - 1], '07:30');
});

test('the ruler runs from noon to noon', () => {
  // 22:30 to 7:30 is one piece, the same as in the mock-up.
  assert.deepEqual(rulerPieces('22:30', '07:30'), [{ from: 43.75, size: 37.5 }]);
  // A span over noon is drawn in two pieces.
  assert.deepEqual(rulerPieces('09:00', '15:00'), [
    { from: 87.5, size: 12.5 },
    { from: 0, size: 12.5 },
  ]);
  assert.deepEqual(rulerPieces('12:00', '18:00'), [{ from: 0, size: 25 }]);
  assert.deepEqual(rulerPieces('08:00', '08:00'), []);
});

test('the note of the quiet hours speaks of the morning only when they end in it', () => {
  assert.match(quietNote('07:30'), /صبح همه یک‌جا/);
  assert.match(quietNote('16:00'), /بعد از آن همه یک‌جا/);
});
