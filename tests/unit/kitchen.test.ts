import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecipeInput } from '../../core/shapes.ts';
import { cookbook } from '../../core/cookbook/index.ts';
import { localTime } from '../../core/quiet.ts';
import { at, startKitchen, TEHRAN } from '../helpers/kitchen.ts';

const withoutIds = <T extends { id: number }>(lots: readonly T[]) => lots.map(({ id: _, ...lot }) => lot);

// ---------- The pantry ----------

test('what is put away has the usual place and date of its kind', () => {
  const kitchen = startKitchen();
  kitchen.store({ name: 'شیر', amount: 2, unit: 'l' }, { name: 'اسکاچ' }, { name: 'پنیر', expiresOn: '2027-02-01', place: 'freezer' });
  const milk = kitchen.item('شیر')!;
  assert.deepEqual([milk.tracked, milk.stock, milk.wanted], [true, 'have', false]);
  assert.deepEqual(withoutIds(milk.lots), [{ place: 'fridge', amount: 2, unit: 'l', expiresOn: '2027-01-14', guessed: true }]);
  assert.deepEqual(withoutIds(kitchen.item('اسکاچ')!.lots), [{ place: 'cabinet', amount: null, unit: null, expiresOn: null, guessed: false }]);
  assert.deepEqual(withoutIds(kitchen.item('پنیر')!.lots), [{ place: 'freezer', amount: null, unit: null, expiresOn: '2027-02-01', guessed: false }]);
});

test('putting away what is on the list buys it, and undoing the purchase empties the shelf again', () => {
  const kitchen = startKitchen();
  kitchen.add('برنج', { quantity: '۵ کیلو' });
  const { bought, items } = kitchen.store({ name: 'برنج', amount: 10, unit: 'kg' });
  assert.deepEqual(bought, ['برنج']);
  assert.deepEqual([items[0]!.wanted, items[0]!.stock, items[0]!.lots.length], [false, 'have', 1]);
  const undone = kitchen.perform({ type: 'undoBuy', purchaseId: kitchen.getState().recentPurchases[0]!.id });
  assert.deepEqual([undone.item.wanted, undone.item.stock, undone.item.lots], [true, 'out', []]);
});

test('a purchase from the list goes to the pantry with the quantity that was asked for', () => {
  const kitchen = startKitchen();
  for (const [name, quantity, lot] of [
    ['مرغ', '۱٫۵ کیلو', { place: 'fridge', amount: 1.5, unit: 'kg', expiresOn: '2027-01-11', guessed: true }],
    ['ماست', 'یکی', { place: 'fridge', amount: null, unit: null, expiresOn: '2027-01-19', guessed: true }],
  ] as const) {
    assert.deepEqual(withoutIds(kitchen.buy(kitchen.add(name, { quantity }).item).item.lots), [lot]);
  }
  // Nothing to say about these.
  assert.deepEqual(kitchen.buy(kitchen.add('اسکاچ').item).item.lots, []);
  assert.deepEqual(kitchen.buy(kitchen.add('پیتزا', { quantity: '۲ عدد', tracked: false }).item).item.lots, []);
});

test('"out" empties the shelf, and undoing it fills it again', () => {
  const kitchen = startKitchen();
  const { items } = kitchen.store({ name: 'شیر' }, { name: 'شیر', place: 'freezer' });
  const out = kitchen.perform({ type: 'setStock', itemId: items[0]!.id, stock: 'out' });
  assert.deepEqual([out.item.lots, out.item.wanted], [[], true]);
  const back = kitchen.perform({ type: 'undo', opId: out.opId });
  assert.deepEqual([back.item.lots.length, back.item.wanted], [2, false]);
});

test('a lot can be moved, corrected and used up', () => {
  const kitchen = startKitchen();
  kitchen.store({ name: 'گوشت', amount: 1, unit: 'kg' }, { name: 'گوشت', amount: 500, unit: 'g', expiresOn: '2027-01-12' });
  const meat = () => kitchen.item('گوشت')!;
  const [first, second] = meat().lots.map(({ id }) => id) as [number, number];
  // A guess belongs to the place, a printed date does not.
  kitchen.changeLot(first, { place: 'freezer' });
  kitchen.changeLot(second, { place: 'freezer', amount: 400, unit: 'g' });
  assert.deepEqual(withoutIds(meat().lots), [
    { place: 'freezer', amount: 1, unit: 'kg', expiresOn: '2027-07-08', guessed: true },
    { place: 'freezer', amount: 400, unit: 'g', expiresOn: '2027-01-12', guessed: false },
  ]);
  assert.throws(() => kitchen.changeLot(first, { amount: 3 }), { code: 'invalid_amount' });
  assert.throws(() => kitchen.changeLot(first, { expiresOn: '2027-02-30' }), { code: 'invalid_day' });

  kitchen.endLot(first, true);
  assert.equal(meat().stock, 'have');
  kitchen.endLot(second, true);
  assert.deepEqual([meat().stock, meat().wanted, meat().lots], ['out', true, []]);
  assert.throws(() => kitchen.endLot(second, true), { code: 'lot_not_found' });

  // Taking back a mistake says nothing about the stock.
  const { items } = kitchen.store({ name: 'شیر' });
  kitchen.endLot(items[0]!.lots[0]!.id, false);
  const milk = kitchen.item('شیر')!;
  assert.deepEqual([milk.stock, milk.wanted, milk.lots], ['have', false, []]);
});

test('the pantry refuses what makes no sense, and then stores nothing of it', () => {
  const kitchen = startKitchen();
  for (const entry of [{ name: 'شیر', amount: 1 }, { name: 'شیر', amount: -1, unit: 'l' as const }, { name: ' ' }]) {
    assert.throws(() => kitchen.store({ name: 'نان' }, entry), { name: 'Error' }, JSON.stringify(entry));
  }
  assert.deepEqual([kitchen.item('نان'), kitchen.changes()], [undefined, 0]);
  kitchen.store(...Array.from({ length: 12 }, () => ({ name: 'نان' })));
  assert.throws(() => kitchen.store({ name: 'نان' }), { code: 'too_many_lots' });
});

// ---------- Recipes ----------

const OWN: RecipeInput = {
  name: 'نیمروی خانه',
  about: 'سریع',
  cuisine: 'iranian',
  style: 'modern',
  course: 'breakfast',
  tastes: ['mild'],
  protein: 'none',
  level: 'easy',
  serves: 2,
  keeps: { fridge: 0, freezer: 0 },
  waits: 0,
  needs: [
    { name: 'تخم‌مرغ', amount: 4, unit: 'piece', optional: false },
    { name: 'نمک', amount: null, unit: null, optional: false },
  ],
  steps: [{ id: 'fry', kind: 'hands', minutes: 10, text: 'سرخ کنید.', after: [], uses: ['تخم مرغ', 'چیز دیگر'] }],
};

test('the recipe bank tells how long a dish takes, what it misses and what it saves', () => {
  const kitchen = startKitchen();
  const omelette = () => kitchen.getRecipes().find(({ id }) => id === 'omlet')!;
  assert.equal(kitchen.getRecipes().length, cookbook.length);
  const before = omelette();
  assert.deepEqual([before.totalMinutes, before.handsMinutes, before.missing, before.rescues, before.own], [20, 10, 3, [], false]);
  kitchen.store({ name: 'تخم مرغ', amount: 10, unit: 'piece' }, { name: 'گوجه', amount: 1, unit: 'kg', expiresOn: '2027-01-10' }, { name: 'نان سنگک', amount: 2, unit: 'piece' });
  assert.deepEqual([omelette().missing, omelette().rescues], [0, ['گوجه', 'نان سنگک']]);
  assert.deepEqual(kitchen.findRecipe('omlet')!.stock.map(({ status }) => status), ['have', 'have', 'check', 'check', 'check', 'have']);
  assert.equal(kitchen.findRecipe('nothing'), undefined);
});

test('the home can write its own recipes, which are checked like the others', async () => {
  const kitchen = startKitchen();
  const id = await kitchen.addRecipe(OWN);
  const page = kitchen.findRecipe(id)!;
  // Only the needs count as used, in the spelling of the list.
  assert.deepEqual(page.recipe.steps[0]!.uses, ['تخم‌مرغ']);
  assert.deepEqual([page.own, page.recipe.steps[0]!.oven, page.recipe.with], [true, false, []]);
  await assert.rejects(kitchen.addRecipe(OWN), { code: 'name_taken' });
  const circle = [{ ...OWN.steps[0]!, after: ['b'] }, { ...OWN.steps[0]!, id: 'b', after: ['fry'] }];
  for (const wrong of [{ steps: circle }, { steps: [] }, { needs: [] }, { serves: 0 }, { cuisine: 'x' as 'iranian' }]) {
    await assert.rejects(kitchen.addRecipe({ ...OWN, name: 'دیگر', ...wrong }), { code: 'invalid_recipe' }, JSON.stringify(wrong));
  }
  assert.equal(kitchen.deleteRecipe(id), true);
  assert.equal(kitchen.deleteRecipe(id), false);
  assert.equal(kitchen.deleteRecipe('omlet'), false);
  // An old link must not lead to another dish.
  assert.notEqual(await kitchen.addRecipe(OWN), id);
});

// ---------- Meals ----------

const LUNCH = { dishes: [{ recipeId: 'ghormeh-sabzi', servings: 6 }, { recipeId: 'chelo', servings: 6 }], day: '2027-01-10', time: '13:00' };

test('a plan puts what is missing on the list, and says when to start what', () => {
  const kitchen = startKitchen();
  kitchen.setSettings({ night: { from: '22:30', to: '07:30' } });
  kitchen.store({ name: 'برنج', amount: 5, unit: 'kg' }, { name: 'گوشت', amount: 1, unit: 'kg', place: 'freezer' }, { name: 'سبزی قورمه', amount: 500, unit: 'g' });
  const preview = kitchen.previewPlan(LUNCH);
  assert.equal(kitchen.item('پیاز'), undefined, 'a preview changes nothing');
  const status = (name: string) => preview.needs.find((need) => need.name === name)!;
  assert.deepEqual([status('برنج').status, status('گوشت خورشتی').status], ['have', 'have']);
  assert.deepEqual([status('سبزی قورمه').reason, status('سبزی قورمه').missing], ['short', { amount: 400, unit: 'g' }]);
  assert.deepEqual([status('نمک').status, status('زعفران').reason], ['check', 'optional']);
  assert.equal(preview.late, false);
  assert.deepEqual(preview.tasks.map(({ startsAt }) => startsAt), preview.tasks.map(({ startsAt }) => startsAt).sort((a, b) => a - b));
  for (const { kind, startsAt } of preview.tasks) {
    if (kind === 'rest' || kind === 'thaw') continue;
    const time = localTime(startsAt, TEHRAN);
    assert.ok(time >= '07:30' && time < '22:30', time);
  }

  const plan = kitchen.savePlan(LUNCH);
  assert.equal(plan.title, 'قورمه‌سبزی، چلوی زعفرانی');
  const herbs = kitchen.item('سبزی قورمه')!;
  assert.deepEqual([herbs.wanted, herbs.quantity, herbs.note], [true, '۴۰۰ گرم', 'برای قورمه‌سبزی؛ تا یکشنبه ۲۰ دی ساعت ۱۰:۰۵']);
  assert.equal(kitchen.item('پیاز')!.quantity, '۳ عدد');
  assert.equal(kitchen.item('نمک'), undefined, 'what most kitchens have is only a question');
  assert.deepEqual(plan.tasks, preview.tasks.map((task) => ({ ...task, doneAt: null })));
  assert.equal(plan.toBuy, plan.needs.filter(({ added }) => added).length);
});

test('buying what is missing completes the plan, and cooking takes it out of the pantry', () => {
  const kitchen = startKitchen();
  kitchen.store({ name: 'برنج', amount: 2, unit: 'kg' }, { name: 'تخم‌مرغ', amount: 4, unit: 'piece' });
  const { id, needs } = kitchen.savePlan({ dishes: [{ recipeId: 'omlet', servings: 2 }], day: '2027-01-10', time: '09:00' });
  assert.deepEqual(needs.filter(({ added }) => added).map(({ name }) => name), ['گوجه‌فرنگی', 'نان']);
  for (const name of ['گوجه‌فرنگی', 'نان']) kitchen.buy(kitchen.item(name)!);
  const ready = kitchen.findPlan(id)!;
  assert.deepEqual([ready.toBuy, ready.buyBy], [0, null]);

  const [task] = ready.tasks;
  kitchen.tickTask(id, task!.key, true);
  const ticked = kitchen.findPlan(id)!;
  assert.equal(ticked.tasks[0]!.doneAt, kitchen.clock.time);
  assert.equal(ticked.next!.text, ready.tasks[1]!.text);
  kitchen.tickTask(id, task!.key, false);
  assert.equal(kitchen.findPlan(id)!.tasks[0]!.doneAt, null);

  kitchen.endPlan(id, 'cooked');
  const over = kitchen.findPlan(id)!;
  assert.deepEqual([over.status, over.next], ['cooked', null]);
  // The eggs belong to the home and are gone, so they are wanted. The tomatoes came only for this.
  assert.deepEqual([kitchen.item('تخم‌مرغ')!.stock, kitchen.item('تخم‌مرغ')!.wanted], ['out', true]);
  assert.deepEqual([kitchen.item('گوجه‌فرنگی')!.tracked, kitchen.item('گوجه‌فرنگی')!.wanted], [false, false]);
  assert.equal(kitchen.item('برنج')!.lots[0]!.amount, 2);
  assert.throws(() => kitchen.tickTask(id, task!.key, true), { code: 'plan_is_over' });
  assert.equal(kitchen.findPlan(999), undefined);
});

test('cancelling takes only what this plan wanted off the list', () => {
  const kitchen = startKitchen();
  kitchen.add('پیاز', { quantity: '۲ کیلو' });
  kitchen.add('نان');
  const eggs = { recipeId: 'omlet', servings: 2 };
  const first = kitchen.savePlan({ dishes: [eggs, { recipeId: 'adasi', servings: 4 }], day: '2027-01-10', time: '09:00' });
  assert.equal(kitchen.item('پیاز')!.quantity, '۲٫۱۵ کیلو', 'what is there is for something else');
  assert.equal(kitchen.item('نان')!.quantity, '۱ عدد');
  const second = kitchen.savePlan({ dishes: [eggs], day: '2027-01-11', time: '09:00' });
  assert.equal(kitchen.item('تخم‌مرغ')!.quantity, '۸ عدد');
  kitchen.endPlan(second.id, 'cancelled');
  assert.equal(kitchen.item('تخم‌مرغ')!.quantity, '۴ عدد');
  kitchen.endPlan(first.id, 'cancelled');
  assert.deepEqual([kitchen.item('پیاز')!.quantity, kitchen.item('نان')!.quantity], ['۲ کیلو', '']);
  assert.equal(kitchen.item('تخم‌مرغ'), undefined, 'it was never part of the home');
  assert.deepEqual(kitchen.getPlans().map(({ status }) => status), ['cancelled', 'cancelled']);
});

test('what other plans need too stays on the list, and a new version takes the place of the old one', () => {
  const kitchen = startKitchen();
  const dishes = [{ recipeId: 'salad-shirazi', servings: 4 }];
  const first = kitchen.savePlan({ dishes, day: '2027-01-10', time: '13:00' });
  const second = kitchen.savePlan({ dishes, day: '2027-01-10', time: '20:00' });
  kitchen.endPlan(first.id, 'cancelled');
  assert.deepEqual([kitchen.item('خیار')!.wanted, kitchen.item('خیار')!.quantity], [true, '۴ عدد']);
  const third = kitchen.savePlan({ dishes: [{ recipeId: 'mast-o-khiar', servings: 8 }], day: '2027-01-10', time: '20:00', replaces: second.id });
  assert.deepEqual([kitchen.item('خیار')!.quantity, kitchen.item('ماست')!.quantity], ['۶ عدد', '۱ کیلو']);
  assert.equal(kitchen.item('گوجه‌فرنگی'), undefined);
  assert.equal(kitchen.findPlan(second.id)!.status, 'cancelled');
  assert.throws(() => kitchen.savePlan({ dishes, day: '2027-01-11', time: '20:00', replaces: second.id }), { code: 'plan_is_over' });
  // Refused halfway, the old one stays.
  assert.throws(() => kitchen.savePlan({ dishes, day: '2027-06-11', time: '20:00', replaces: third.id }), { code: 'too_far' });
  assert.equal(kitchen.findPlan(third.id)!.status, 'open');
});

test('the cook chooses what goes on the list, and gets told when the time is too short', () => {
  const kitchen = startKitchen();
  const input = { dishes: [{ recipeId: 'abgoosht', servings: 4 }], day: '2027-01-09', time: '13:00' };
  const preview = kitchen.previewPlan(input);
  assert.equal(preview.late, true);
  assert.ok(preview.soonest! > at(9, '22:00'));
  const onion = preview.needs.find(({ name }) => name === 'پیاز')!;
  const plan = kitchen.savePlan({ ...input, day: '2027-01-11', buy: [onion.key, 'nothing'] });
  assert.deepEqual(plan.needs.filter(({ added }) => added).map(({ name }) => name), ['پیاز']);
  assert.throws(() => kitchen.previewPlan({ ...input, time: '09:00' }), { code: 'in_the_past' });
  assert.throws(() => kitchen.previewPlan({ ...input, dishes: [{ recipeId: 'x', servings: 1 }] }), { code: 'recipe_not_found' });
});

test('a recipe can be deleted while a plan still cooks it', async () => {
  const kitchen = startKitchen();
  const recipeId = await kitchen.addRecipe(OWN);
  const { id } = kitchen.savePlan({ dishes: [{ recipeId, servings: 2 }], day: '2027-01-10', time: '09:00' });
  kitchen.deleteRecipe(recipeId);
  const after = kitchen.findPlan(id)!;
  assert.deepEqual([after.dishes[0]!.name, after.needs.length], ['نیمروی خانه', 2]);
});
