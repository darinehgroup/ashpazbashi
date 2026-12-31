import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeStatus, hashCode, hashToken, newCode, newToken } from '../../server/auth.ts';

test('newCode has 12 characters of the alphabet in three groups', () => {
  const codes = Array.from({ length: 500 }, newCode);
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
  assert.equal(new Set(codes).size, codes.length);
  // Every character of the alphabet is reachable.
  assert.equal(new Set(codes.join('').replaceAll('-', '')).size, 32);
});

test('hashCode ignores dashes, spaces and case', () => {
  const hash = hashCode('device', 'ABCD-EFGH-JK23');
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashCode('device', 'ABCDEFGHJK23'), hash);
  assert.equal(hashCode('device', ' abcd efgh-jk23 '), hash);
});

test('hashCode depends on the code and its kind', () => {
  assert.notEqual(hashCode('device', 'ABCD-EFGH-JK23'), hashCode('device', 'ABCD-EFGH-JK24'));
  assert.notEqual(hashCode('device', 'ABCD-EFGH-JK23'), hashCode('invite', 'ABCD-EFGH-JK23'));
});

test('newToken is 32 random bytes in base64url', () => {
  const token = newToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(token, 'base64url').length, 32);
  assert.notEqual(newToken(), token);
  assert.match(hashToken(token), /^[0-9a-f]{64}$/);
});

test('codeStatus names the state of a code', () => {
  const row = { id: 1, member_id: null, created_by: null, expires_at: null, consumed_at: null, revoked_at: null };
  assert.equal(codeStatus(undefined, 100), 'invalid');
  assert.equal(codeStatus(row, 100), 'valid');
  assert.equal(codeStatus({ ...row, expires_at: 101 }, 100), 'valid');
  assert.equal(codeStatus({ ...row, expires_at: 100 }, 100), 'expired');
  assert.equal(codeStatus({ ...row, revoked_at: 50 }, 100), 'revoked');
  assert.equal(codeStatus({ ...row, consumed_at: 50, expires_at: 60 }, 100), 'used');
});
