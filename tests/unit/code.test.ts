import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeChars, codeError, editCode, formatCode } from '../../web/src/code.ts';

test('a code is read with any spacing, case and digits', () => {
  for (const typed of ['abcd-efgh-2345', ' ABCD EFGH 2345 ', 'abcdefgh۲۳۴۵', 'ABCD–EFGH—٢٣٤٥', '\u2066ABCD-EFGH-2345\u2069']) {
    assert.equal(formatCode(codeChars(typed)), 'ABCD-EFGH-2345', typed);
  }
});

test('the dashes appear as the groups fill, and the cursor stays at its place', () => {
  assert.deepEqual(editCode('', 'a', 1), { value: 'A', caret: 1 });
  assert.deepEqual(editCode('ABC', 'ABCd', 4), { value: 'ABCD', caret: 4 });
  assert.deepEqual(editCode('ABCD', 'ABCDe', 5), { value: 'ABCD-E', caret: 6 });
  // Typed in the middle: AB|CD-EF gets an X.
  assert.deepEqual(editCode('ABCD-EF', 'ABXCD-EF', 3), { value: 'ABXC-DEF', caret: 3 });
  // Pasted whole.
  assert.deepEqual(editCode('', 'abcd efgh 2345', 14), { value: 'ABCD-EFGH-2345', caret: 14 });
});

test('deleting a dash deletes the character beside it', () => {
  assert.deepEqual(editCode('ABCD-EFGH', 'ABCDEFGH', 4, 'backward'), { value: 'ABCE-FGH', caret: 3 });
  assert.deepEqual(editCode('ABCD-EFGH', 'ABCDEFGH', 4, 'forward'), { value: 'ABCD-FGH', caret: 4 });
  assert.deepEqual(editCode('ABCD-E', 'ABCD-', 5, 'backward'), { value: 'ABCD', caret: 4 });
});

test('what is wrong with a code is said before it is sent', () => {
  assert.equal(codeError(''), 'کد ورود را بنویسید.');
  assert.equal(codeError('  - '), 'کد ورود را بنویسید.');
  for (const short of ['ABCD', 'ABCD-EFGH-234', 'ABCD-EFGH-23456', 'ABCD-EFGH-234؟']) {
    assert.equal(codeError(short), 'کد ورود باید ۱۲ نویسه باشد.', short);
  }
  assert.equal(codeError('ABCD-EFGH-2345'), '');
  // Nothing of a code that is too long is silently dropped.
  assert.equal(formatCode('ABCDEFGH23456'), 'ABCD-EFGH-23456');
});
