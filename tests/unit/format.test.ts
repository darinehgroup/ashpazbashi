import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clockLabel, countdownLabel, timeChoices } from '../../web/src/format.ts';

test('minutes and seconds', () => {
  assert.equal(countdownLabel(600), '۱۰:۰۰');
  assert.equal(countdownLabel(582), '۰۹:۴۲');
  assert.equal(countdownLabel(59), '۰۰:۵۹');
});

test('the times to choose from are the half hours, and the one that is set', () => {
  assert.deepEqual([clockLabel('07:30'), clockLabel('23:00')], ['۷:۳۰', '۲۳:۰۰']);
  assert.equal(timeChoices('07:30').length, 48);
  const choices = timeChoices('07:40');
  assert.equal(choices.length, 49);
  assert.equal(choices[choices.indexOf('07:30') + 1], '07:40');
});
