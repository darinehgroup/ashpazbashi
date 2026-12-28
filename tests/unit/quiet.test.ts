import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isQuiet, localDay } from '../../core/quiet.ts';

const TEHRAN = 'Asia/Tehran';
/** A moment of 28 December 2026 in Tehran, which is 3:30 ahead of UTC. */
const at = (time: string) => Date.parse(`2026-12-28T${time}+03:30`);

function check(start: string, end: string, expected: Record<string, boolean>) {
  for (const [time, quiet] of Object.entries(expected)) {
    assert.equal(isQuiet(at(time), TEHRAN, start, end), quiet, `${time} in ${start}-${end}`);
  }
}

test('a span over midnight', () => {
  check('22:30', '07:30', {
    '22:29:59': false,
    '22:30:00': true,
    '23:59:59': true,
    '00:00:00': true,
    '07:29:59': true,
    '07:30:00': false,
    '12:00:00': false,
  });
});

test('a span inside one day', () => {
  check('13:00', '15:00', { '12:59:59': false, '13:00:00': true, '14:59:59': true, '15:00:00': false, '00:00:00': false });
  check('00:00', '07:00', { '00:00:00': true, '06:59:59': true, '07:00:00': false, '23:59:59': false });
});

test('equal ends are an empty span', () => {
  check('08:00', '08:00', { '07:59:59': false, '08:00:00': false, '20:00:00': false });
});

test('the time zone decides', () => {
  assert.equal(isQuiet(at('23:00:00'), 'UTC', '22:30', '07:30'), false);
  assert.equal(localDay(at('00:10:00'), TEHRAN), '2026-12-28');
  assert.equal(localDay(at('00:10:00'), 'UTC'), '2026-12-27');
});
