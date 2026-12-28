import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newsSms, shorten, TEST_SMS } from '../../core/smsText.ts';

test('names that fit are all there', () => {
  assert.equal(shorten(['شیر'], 25), 'شیر');
  assert.equal(shorten(['شیر', 'نان', 'پنیر'], 25), 'شیر، نان، پنیر');
  // Exactly the limit, and one less.
  assert.equal(shorten(['شیر', 'نان', 'پنیر'], 14), 'شیر، نان، پنیر');
  assert.equal(shorten(['شیر', 'نان', 'پنیر'], 13), '۳ قلم');
});

test('of more names, as many are there as fit with the rest counted', () => {
  assert.equal(shorten(['شیر', 'نان', 'پنیر', 'کره', 'ماست'], 24), 'شیر، نان و ۳ قلم دیگر');
  assert.equal(shorten(['شیر', 'نان', 'پنیر', 'کره', 'ماست'], 20), 'شیر و ۴ قلم دیگر');
  assert.equal(shorten(['شیر', 'نان', 'پنیر', 'کره', 'ماست', 'برنج', 'چای'], 30), 'شیر، نان، پنیر و ۴ قلم دیگر');
  assert.equal(shorten(Array(13).fill('شیر'), 25), 'شیر، شیر و ۱۱ قلم دیگر');
});

test('when not even the first name fits, only the number is left', () => {
  const long = 'مایع ظرف‌شویی با عطر لیموی تازه';
  assert.equal(shorten([long, 'نان', 'شیر', 'چای'], 25), '۴ قلم');
  assert.equal(shorten([long], 25), '۱ قلم');
});

test('no names are a dash', () => {
  assert.equal(shorten([], 25), '-');
});

test('the result is never longer than the limit', () => {
  const names = ['شیر', 'نان سنگک', '🍎🍎🍎', 'مایع ظرف‌شویی با عطر لیموی تازه', 'x', 'پنیر', ...Array(12).fill('چای')];
  for (let max = 0; max <= 60; max++) {
    for (let start = 0; start < 6; start++) {
      for (let count = 0; count <= names.length - start; count++) {
        const text = shorten(names.slice(start, start + count), max);
        assert.ok(text.length <= max, `${max}: ${text}`);
      }
    }
  }
});

test('the news has what was added and bought, on one line and without control characters', () => {
  const nothing = { added: [], bought: [], removed: [] };
  assert.deepEqual(newsSms({ ...nothing, added: ['شیر', 'نان'], removed: ['چای'] }, 25), { ADDED: 'شیر، نان', BOUGHT: '-' });
  assert.deepEqual(newsSms({ ...nothing, bought: ['شیر\n\u0007تازه'] }, 25), { ADDED: '-', BOUGHT: 'شیر تازه' });
  assert.equal(newsSms({ ...nothing, removed: ['چای'] }, 25), null);
  assert.deepEqual(TEST_SMS, { ADDED: 'خبر آزمایشی', BOUGHT: '-' });
});
