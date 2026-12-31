import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cookbook } from '../../core/cookbook/index.ts';
import { readBackup, writeBackup } from '../../web/src/kitchen/backup.ts';
import type { Tables } from '../../web/src/kitchen/db.ts';
import { START, startKitchen } from '../helpers/kitchen.ts';

/** A kitchen where everything has happened once. */
async function lived() {
  const kitchen = startKitchen();
  kitchen.store({ name: 'برنج', amount: 5, unit: 'kg' }, { name: 'تخم‌مرغ', amount: 4, unit: 'piece' });
  const { purchase } = kitchen.buy(kitchen.add('شیر', { quantity: '۲ لیتر', note: 'کم‌چرب' }).item);
  kitchen.perform({ type: 'undoBuy', purchaseId: purchase!.id });
  const { id: _, with: __, ...own } = cookbook[0]!;
  await kitchen.addRecipe({ ...own, name: 'غذای خودمان' });
  for (const [recipeId, day] of [['omlet', '2027-01-10'], ['ghormeh-sabzi', '2027-01-11'], ['adasi', '2027-01-12']] as const) {
    kitchen.savePlan({ dishes: [{ recipeId, servings: 4 }], day, time: '13:00' });
  }
  const [first, second] = kitchen.getPlans();
  kitchen.tickTask(first!.id, kitchen.findPlan(first!.id)!.tasks[0]!.key, true);
  kitchen.endPlan(first!.id, 'cooked');
  kitchen.endPlan(second!.id, 'cancelled');
  kitchen.setSettings({ reminders: false, night: { from: '22:00', to: '06:30' } });
  return kitchen;
}

test('a backup brings everything back, in another kitchen too', async () => {
  const kitchen = await lived();
  const text = writeBackup(kitchen.getTables(), START);
  const { savedAt, tables } = readBackup(text);
  assert.equal(savedAt, START);
  assert.deepEqual(tables, kitchen.getTables());
  const other = startKitchen();
  other.add('نان');
  other.restore(tables);
  assert.deepEqual(other.getState(), kitchen.getState());
  assert.deepEqual(other.getPlans(), kitchen.getPlans());
  // And life goes on.
  assert.equal(other.add('پنیر').status, 'added');
});

test('every recipe of the program fits into a backup', () => {
  const kitchen = startKitchen();
  for (const { id } of cookbook.slice(0, 40)) kitchen.savePlan({ dishes: [{ recipeId: id, servings: 4 }], day: '2027-01-20', time: '13:00' });
  assert.equal(readBackup(writeBackup(kitchen.getTables(), START)).tables.plans.length, 40);
});

test('anything else is refused, and says why', async () => {
  const kitchen = await lived();
  const good = JSON.parse(writeBackup(kitchen.getTables(), START)) as { tables: Tables };
  const refused = (data: unknown, code: string) =>
    assert.throws(() => readBackup(typeof data === 'string' ? data : JSON.stringify(data)), { code });
  for (const other of ['', 'x', '[]', 'null', '{"app":"other"}']) refused(other, 'not_a_backup');
  refused({ ...good, version: 2 }, 'newer_backup');
  const [item, ...items] = good.tables.items;
  const wrong: Partial<Record<keyof Tables, unknown>>[] = [
    { items: undefined },
    { items },
    { lastId: 3 },
    { items: [{ ...item, state: { ...item!.state, wanted: true, wantId: null } }, ...items] },
    { items: [{ ...item, state: { ...item!.state, stock: 'low' } }, ...items] },
    { lots: good.tables.lots.map((lot) => ({ ...lot, place: 'garage' })) },
    { settings: { reminders: true, night: { from: '25:00', to: '07:00' } } },
  ];
  for (const part of wrong) refused({ ...good, tables: { ...good.tables, ...part } }, 'broken_backup');
});
