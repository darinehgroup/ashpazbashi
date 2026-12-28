import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type DigestEvent, digestOf, isEmpty } from '../../core/digest.ts';

const MARYAM = 1;
const NAMES: Record<number, string> = { 1: 'مریم', 2: 'علی', 3: 'سارا' };
const ITEMS = ['شیر', 'نان', 'پنیر', 'ماست', 'برنج'];
const NOTHING = { added: [], bought: [], removed: [] };

/** An event that puts the item on the list (+) or takes it off (-). */
function event(memberId: number, change: '+' | '-', itemName: string, type: DigestEvent['type']): DigestEvent {
  const detail = { wantedBefore: change === '-', wantedAfter: change === '+' };
  return { memberId, memberName: NAMES[memberId]!, itemId: ITEMS.indexOf(itemName), itemName, type, detail };
}
const add = (name: string, by = 2) => event(by, '+', name, 'item_added');
const buy = (name: string, by = 2) => event(by, '-', name, 'item_bought');
const remove = (name: string, by = 2) => event(by, '-', name, 'item_removed');
const unbuy = (name: string, by = 2) => event(by, '+', name, 'purchase_undone');

test('three additions are one digest with three names', () => {
  const digest = digestOf([add('شیر'), add('نان'), add('پنیر')], MARYAM);
  assert.deepEqual(digest, { added: ['شیر', 'نان', 'پنیر'], bought: [], removed: [], actorName: 'علی' });
  assert.equal(isEmpty(digest), false);
});

test('an item that ends as it began is not news', () => {
  for (const events of [
    [],
    [add('ماست'), remove('ماست')],
    [add('ماست'), buy('ماست')],
    [buy('ماست'), unbuy('ماست')],
    [remove('ماست'), add('ماست', 3)],
  ]) {
    const digest = digestOf(events, MARYAM);
    assert.partialDeepStrictEqual(digest, NOTHING);
    assert.equal(isEmpty(digest), true);
  }
});

test('the last event that took the item off tells bought from removed', () => {
  assert.partialDeepStrictEqual(digestOf([buy('شیر'), remove('نان')], MARYAM), { bought: ['شیر'], removed: ['نان'] });
  assert.partialDeepStrictEqual(digestOf([buy('شیر'), unbuy('شیر'), remove('شیر')], MARYAM), { bought: [], removed: ['شیر'] });
  assert.partialDeepStrictEqual(digestOf([remove('شیر'), add('شیر'), buy('شیر')], MARYAM), { bought: ['شیر'], removed: [] });
  const have = event(2, '-', 'شیر', 'stock_changed');
  assert.partialDeepStrictEqual(digestOf([have], MARYAM), { bought: [], removed: ['شیر'] });
});

test('the events of the recipient do not count', () => {
  assert.deepEqual(digestOf([add('برنج', MARYAM)], MARYAM), NOTHING);
  const digest = digestOf([add('برنج', MARYAM), add('شیر'), buy('نان', MARYAM)], MARYAM);
  assert.deepEqual(digest, { ...NOTHING, added: ['شیر'], actorName: 'علی' });
});

test('actorName is there only when one other member did everything', () => {
  assert.equal(digestOf([add('شیر'), add('نان', 3)], MARYAM).actorName, undefined);
  assert.equal(digestOf([add('شیر'), add('نان', 3)], 2).actorName, 'سارا');
});
