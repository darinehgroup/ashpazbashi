import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newsMessage, TEST_MESSAGE } from '../../core/pushText.ts';
import { ITEM_NAME_MAX, MEMBER_NAME_MAX } from '../../core/text.ts';

const NOTHING = { added: [], bought: [], removed: [] };

test('one line for each kind of change, and the only actor in the title', () => {
  const digest = { added: ['شیر', 'نان'], bought: ['تخم‌مرغ'], removed: ['برنج'] };
  assert.deepEqual(newsMessage({ ...digest, actorName: 'علی' }), {
    title: 'آشپزباشی · علی',
    body: 'لازم: شیر، نان\nخریده شد: تخم‌مرغ\nبرداشته شد: برنج',
    tag: 'sabad-news',
    url: '/#/shop',
  });
  assert.equal(newsMessage(digest).title, 'آشپزباشی');
  assert.equal(newsMessage({ ...NOTHING, bought: ['شیر'] }).body, 'خریده شد: شیر');
});

test('a line has five names at most and counts the rest', () => {
  const names = ['شیر', 'نان', 'پنیر', 'چای', 'قند', 'ماست', 'کره', 'برنج'];
  assert.equal(newsMessage({ ...NOTHING, added: names.slice(0, 5) }).body, 'لازم: شیر، نان، پنیر، چای، قند');
  assert.equal(newsMessage({ ...NOTHING, added: names }).body, 'لازم: شیر، نان، پنیر، چای، قند و ۳ قلم دیگر');
});

test('the test message', () => {
  assert.deepEqual([TEST_MESSAGE.title, TEST_MESSAGE.body], ['آشپزباشی', 'این یک خبر آزمایشی است']);
});

test('the longest news still fits into a push message', () => {
  // Every character in four bytes, and more items than a home will ever change at once.
  const names = Array<string>(999).fill('🥛'.repeat(ITEM_NAME_MAX));
  const message = newsMessage({ added: names, bought: names, removed: names, actorName: '🥛'.repeat(MEMBER_NAME_MAX) });
  // The services take 4096 bytes, of which the encryption needs 103.
  assert.ok(Buffer.byteLength(JSON.stringify(message)) <= 4096 - 103);
});
