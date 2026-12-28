import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HistoryEvent } from '../../core/api.ts';
import { countdownLabel, createdLabel, leftLabel } from '../../web/src/format.ts';
import { sentence } from '../../web/src/sentences.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

test('the time an invite still has', () => {
  assert.equal(leftLabel(48 * HOUR - 1000), '۴۸ ساعت دیگر');
  assert.equal(leftLabel(47 * HOUR + 20 * MINUTE), '۴۷ ساعت و ۲۰ دقیقه دیگر');
  assert.equal(leftLabel(35 * MINUTE), '۳۵ دقیقه دیگر');
  assert.equal(leftLabel(59_000), 'کمتر از یک دقیقه دیگر');
  assert.equal(leftLabel(0), '');
});

test('when an invite was made', () => {
  const zone = 'Asia/Tehran';
  const now = Date.UTC(2026, 11, 28, 11, 40);
  assert.equal(createdLabel(now - 40 * MINUTE, now, zone), 'امروز، ساعت ۱۴:۳۰');
  assert.equal(createdLabel(now - 24 * HOUR, now, zone), 'یکشنبه ۶ دی، ساعت ۱۵:۱۰');
});

test('the countdown of a code', () => {
  assert.equal(countdownLabel(600), '۱۰:۰۰');
  assert.equal(countdownLabel(582), '۰۹:۴۲');
  assert.equal(countdownLabel(59), '۰۰:۵۹');
});

test('the history tells who joined and who was removed', () => {
  const base = { id: 1, memberId: 1, memberName: 'مریم', at: 0 };
  const read = (event: HistoryEvent) => sentence(event).map((part) => part.text).join('');
  assert.equal(read({ ...base, memberName: 'علی', type: 'member_joined', detail: {} }), 'علی به خانه پیوست.');
  assert.equal(
    read({ ...base, type: 'member_removed', detail: { removedId: 2, removedName: 'علی' } }),
    'مریم، علی را از خانه حذف کرد.',
  );
});
