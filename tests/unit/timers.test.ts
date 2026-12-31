// The kitchen timers, without a page: nothing is drawn, and nothing sounds.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

const kept = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  },
});
const { dropTimer, dropTimers, leftOf, pauseTimer, startTimer } = await import('../../web/src/timers.ts');
type Timer = Parameters<typeof leftOf>[0];

const stored = (): Timer[] => JSON.parse(kept.get('sabad.timers') ?? '[]');
const MINUTE = 60_000;

afterEach(() => {
  dropTimers();
  mock.timers.reset();
});

test('a timer counts down, waits while it is paused, and rings at its end', () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  startTimer('plan/3 0:rice', 'چلو، مرحله‌ی ۲', 10 * MINUTE);
  mock.timers.tick(4 * MINUTE);
  assert.equal(leftOf(stored()[0]!), 6 * MINUTE);

  pauseTimer('plan/3 0:rice');
  mock.timers.tick(60 * MINUTE);
  assert.deepEqual([leftOf(stored()[0]!), stored()[0]!.rung], [6 * MINUTE, false]);

  startTimer('plan/3 0:rice', 'چلو، مرحله‌ی ۲', 10 * MINUTE);
  mock.timers.tick(6 * MINUTE - 1);
  assert.equal(stored()[0]!.rung, false);
  mock.timers.tick(1);
  assert.deepEqual([leftOf(stored()[0]!), stored()[0]!.rung], [0, true]);

  dropTimer('plan/3 0:rice');
  assert.equal(kept.has('sabad.timers'), false);
});

test('several go on side by side, and those of a plan end with it', () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  startTimer('plan/3 0:a', 'الف', 5 * MINUTE);
  startTimer('plan/3 1:b', 'ب', 2 * MINUTE);
  startTimer('plan/31 0:c', 'پ', 9 * MINUTE);
  mock.timers.tick(2 * MINUTE);
  assert.deepEqual(stored().map(({ rung }) => rung), [false, true, false]);
  dropTimers('plan/3 ');
  assert.deepEqual(stored().map(({ id }) => id), ['plan/31 0:c']);
});
