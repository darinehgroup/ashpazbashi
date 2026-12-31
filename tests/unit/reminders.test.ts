import assert from 'node:assert/strict';
import { test } from 'node:test';
import { remindersOf } from '../../web/src/reminders.ts';
import { at, startKitchen, TEHRAN } from '../helpers/kitchen.ts';

const due = (kitchen: ReturnType<typeof startKitchen>) =>
  remindersOf({ plans: kitchen.getOpenPlans(), items: kitchen.getTables().items, settings: kitchen.getSettings(), now: kitchen.clock.time, timezone: TEHRAN });

test('the cook is reminded of the shopping and of each start', () => {
  const kitchen = startKitchen();
  const plan = kitchen.savePlan({ dishes: [{ recipeId: 'kotlet', servings: 4 }], day: '2027-01-10', time: '20:00' });
  const [shopping, start, frying, ...rest] = due(kitchen);
  assert.equal(rest.length, 0);
  // The first step is at 18:50, so everything has to be at home by 18:20.
  assert.deepEqual([shopping!.at, shopping!.title, shopping!.hash], [at(10, '16:20'), 'خرید تا ساعت ۱۸:۲۰', '#/shop']);
  assert.match(shopping!.body, /^لازم: .*سیب‌زمینی.*\nبرای کتلت$/);
  assert.deepEqual([start!.at, start!.title, start!.hash], [at(10, '18:40'), 'وقت آشپزی · کتلت', `#/cook/plan/${plan.id}`]);
  assert.match(start!.body, /^۱۸:۵۰ · /);
  assert.equal(frying!.at, at(10, '19:20'));

  // What is bought, done, past or over is no news; and nothing is when they are turned off.
  for (const item of kitchen.getState().items) kitchen.buy(item);
  assert.deepEqual(due(kitchen), [start, frying]);
  kitchen.setSettings({ reminders: false });
  assert.deepEqual(due(kitchen), []);
  kitchen.setSettings({ reminders: true });
  kitchen.clock.time = at(10, '18:40');
  assert.deepEqual(due(kitchen), [frying]);
  const last = plan.tasks.at(-1)!.key;
  kitchen.tickTask(plan.id, last, true);
  assert.deepEqual(due(kitchen), []);
  kitchen.tickTask(plan.id, last, false);
  assert.equal(due(kitchen).length, 1);
  kitchen.endPlan(plan.id, 'cancelled');
  assert.deepEqual(due(kitchen), []);
});

test('nobody is sent to the shop in the night, unless the morning is too late', () => {
  const kitchen = startKitchen();
  kitchen.setSettings({ night: { from: '22:00', to: '08:00' } });
  kitchen.savePlan({ dishes: [{ recipeId: 'salad-shirazi', servings: 4 }], day: '2027-01-10', time: '10:30' });
  const [shopping] = due(kitchen);
  assert.match(shopping!.title, /^خرید تا ساعت ۹:|^خرید تا ساعت ۰۹:/);
  assert.equal(shopping!.at, at(10, '08:00'));
  kitchen.setSettings({ night: { from: '22:00', to: '12:00' } });
  assert.ok(due(kitchen)[0]!.at < at(10, '08:00'));
});
