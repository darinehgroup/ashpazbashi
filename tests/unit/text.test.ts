import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText, isValidText } from '../../core/text.ts';

test('cleanText trims and joins repeated whitespace', () => {
  assert.equal(cleanText('  خانه \t\n  ما  '), 'خانه ما');
});

test('cleanText removes control characters and bidi controls', () => {
  assert.equal(cleanText('a\u0000b\u001bc\u007fd\u0085e'), 'abcde');
  assert.equal(cleanText('\u202aa\u202bb\u202cc\u202dd\u202ee\u2066f\u2067g\u2068h\u2069'), 'abcdefgh');
  assert.equal(cleanText('a \u202e b'), 'a b');
});

test('cleanText keeps the zero-width non-joiner and markup as they are', () => {
  assert.equal(cleanText('خانه‌ی ما'), 'خانه‌ی ما');
  assert.equal(cleanText('<b>x</b>'), '<b>x</b>');
});

test('isValidText counts characters, not UTF-16 units', () => {
  assert.equal(isValidText('', 5), false);
  assert.equal(isValidText('ab', 2), true);
  assert.equal(isValidText('abc', 2), false);
  assert.equal(isValidText('🏠🏠', 2), true);
});

test('isValidText refuses a text with nothing visible', () => {
  assert.equal(isValidText('\u200c\u200b', 5), false);
});
