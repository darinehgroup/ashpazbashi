import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayName, isValidItemName, isValidMemberName, nameKey } from '../../core/normalize.ts';

test('displayName cleans the text and uses the Persian yeh and kaf', () => {
  assert.equal(displayName('  \u0634\u064a\u0631 \t \u0643\u0645\u200c\u0686\u0631\u0628 '), 'شیر کم\u200cچرب');
  assert.equal(displayName('\u0645\u0648\u0633\u0649'), 'موسی');
  assert.equal(displayName('\u202eآب ۲'), 'آب ۲');
  assert.equal(displayName('<b>Milk</b>'), '<b>Milk</b>');
});

const keys: [description: string, input: string, key: string][] = [
  ['plain', 'شیر', 'شیر'],
  ['Arabic yeh', '\u0634\u064a\u0631', 'شیر'],
  ['alef maksura', '\u0634\u0649\u0631', 'شیر'],
  ['Arabic kaf', '\u0643\u0631\u0647', 'کره'],
  ['spaces around', '  شیر ', 'شیر'],
  ['a space inside', 'تخم مرغ', 'تخممرغ'],
  ['several kinds of space', 'تخم \t\u00a0\u2003مرغ', 'تخممرغ'],
  ['zero-width non-joiner', 'تخم\u200cمرغ', 'تخممرغ'],
  ['other characters without a width', '\ufeffش\u200bی\u200d\u2060ر\u200e\u200f\u00ad\u061c\ufe0f\u3164', 'شیر'],
  ['bidi controls', '\u202bشیر\u202c', 'شیر'],
  ['kashida', 'شـــیر', 'شیر'],
  ['diacritics', 'ش\u0650یر\u064b\u0651\u0652\u065f\u0670', 'شیر'],
  ['alef with madda', 'آب', 'اب'],
  ['alef with hamza above, below and wasla', '\u0623\u0625\u0671', 'ااا'],
  ['decomposed alef with madda', '\u0627\u0653ب', 'اب'],
  ['teh marbuta', 'دایر\u0629', 'دایره'],
  ['waw with hamza', 'م\u0624من', 'مومن'],
  ['yeh with hamza', 'چا\u0626ی', 'چایی'],
  ['lone hamza', 'املا\u0621', 'املا'],
  ['Persian digits', 'شیر ۰۱۲۳۴۵۶۷۸۹', 'شیر0123456789'],
  ['Arabic digits', '٠١٢٣٤٥٦٧٨٩', '0123456789'],
  ['Latin letters', 'Coca-Cola ZERO', 'coca-colazero'],
  ['empty', '', ''],
  ['nothing visible', ' \u200c\u200b\t', ''],
  ['only signs that do not count', '\u0621\u0640\u064e', ''],
];

for (const [description, input, key] of keys) {
  test(`nameKey: ${description}`, () => assert.equal(nameKey(input), key));
}

test('different names have different keys', () => {
  const names = ['شیر', 'سیر', 'پنیر', 'شیر ۲', 'شیر ۳', 'شیره'];
  assert.equal(new Set(names.map(nameKey)).size, names.length);
});

test('isValidItemName allows 1 to 60 characters and needs a key', () => {
  assert.equal(isValidItemName('ش'.repeat(60)), true);
  assert.equal(isValidItemName('ش'.repeat(61)), false);
  for (const name of ['', '\u200c', '\u0621', '\u0640\u0640', '\u3164']) assert.equal(isValidItemName(name), false);
});

test('isValidMemberName allows 1 to 30 characters and needs a key', () => {
  assert.equal(isValidMemberName('ش'.repeat(30)), true);
  assert.equal(isValidMemberName('ش'.repeat(31)), false);
  for (const name of ['', '\u200c', '\u0621', '\u0640', '\u064e']) assert.equal(isValidMemberName(name), false);
});
