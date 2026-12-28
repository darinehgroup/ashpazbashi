import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskPhone, normalizePhone } from '../../core/phone.ts';

test('every usual form of a number becomes the same one', () => {
  for (const text of [
    '09123456789',
    '989123456789',
    '+989123456789',
    '00989123456789',
    '۰۹۱۲۳۴۵۶۷۸۹',
    '٠٩١٢٣٤٥٦٧٨٩',
    '+۹۸۹۱۲۳۴۵۶۷۸۹',
    '۰۹۱۲345٦٧٨٩',
    ' 0912 345 6789 ',
    '0912-345-6789',
    '\u202a+98 912 345 6789\u202c',
  ]) {
    assert.equal(normalizePhone(text), '09123456789', text);
  }
});

test('everything else is no mobile number', () => {
  for (const text of [
    '',
    '9123456789',
    '0912345678',
    '091234567890',
    '02112345678',
    '08123456789',
    '+9809123456789',
    '0989123456789',
    '++989123456789',
    '+979123456789',
    '0912345678a',
    'a09123456789',
    '09123456789,09121111111',
    '09123456789;',
    '0912.345.6789',
  ]) {
    assert.equal(normalizePhone(text), null, text);
  }
});

test('the log gets only the ends of a number', () => {
  assert.equal(maskPhone('09123454567'), '0912***4567');
});
