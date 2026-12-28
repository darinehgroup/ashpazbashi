import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLimiter } from '../../server/limiter.ts';

test('limiter blocks after max failures until the oldest leaves the window', () => {
  let time = 0;
  const limiter = createLimiter({ max: 2, windowMs: 10_000 }, () => time);
  assert.equal(limiter.retryAfter('a'), 0);
  limiter.fail('a');
  time = 4_000;
  limiter.fail('a');
  assert.equal(limiter.retryAfter('a'), 6);
  time = 9_999;
  assert.equal(limiter.retryAfter('a'), 1);
  time = 10_000;
  assert.equal(limiter.retryAfter('a'), 0);
  limiter.fail('a');
  assert.equal(limiter.retryAfter('a'), 4);
});

test('limiter counts every address on its own', () => {
  const limiter = createLimiter({ max: 1, windowMs: 10_000 }, () => 0);
  limiter.fail('a');
  assert.equal(limiter.retryAfter('a'), 10);
  assert.equal(limiter.retryAfter('b'), 0);
});
