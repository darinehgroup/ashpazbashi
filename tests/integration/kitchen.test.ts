import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { AccessKeys, Item, NewAccessKey, Plan, PlanPreview, Plans, RecipeInput, RecipePage, Recipes } from '../../core/api.ts';
import { localTime } from '../../core/quiet.ts';
import { cookbook } from '../../server/cookbook/index.ts';
import { at, startKitchen, TEHRAN } from '../helpers/kitchen.ts';
import { startTestServer, WITHOUT_KITCHEN, openSql, setupHome } from '../helpers/server.ts';

// ---------- The pantry ----------

test('what is put away has the usual place and date of its kind, and asking twice stores it once', async (t) => {
  const kitchen = await startKitchen(t);
  const body = { requestId: randomUUID(), entries: [{ name: 'شیر', amount: 2, unit: 'l' }, { name: 'اسکاچ' }, { name: 'پنیر', expiresOn: '2027-02-01', place: 'freezer' }] };
  await kitchen.post('/api/pantry', body);
  await kitchen.post('/api/pantry', body);
  const milk = await kitchen.item('شیر');
  assert.deepEqual([milk!.tracked, milk!.stock, milk!.wanted], [true, 'have', false]);
  assert.deepEqual(milk!.lots, [{ id: 1, place: 'fridge', amount: 2, unit: 'l', expiresOn: '2027-01-14', guessed: true }]);
  assert.deepEqual((await kitchen.item('اسکاچ'))!.lots, [{ id: 2, place: 'cabinet', amount: null, unit: null, expiresOn: null, guessed: false }]);
  assert.deepEqual((await kitchen.item('پنیر'))!.lots, [{ id: 3, place: 'freezer', amount: null, unit: null, expiresOn: '2027-02-01', guessed: false }]);
});

test('putting away what is on the list buys it, and undoing the purchase empties the shelf again', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.op({ type: 'add', name: 'برنج', quantity: '۵ کیلو' });
  const { bought, items } = await kitchen.putAway({ name: 'برنج', amount: 10, unit: 'kg' });
  assert.deepEqual(bought, ['برنج']);
  assert.deepEqual([items[0]!.wanted, items[0]!.stock, items[0]!.lots!.length], [false, 'have', 1]);
  const { purchase_id: purchaseId } = kitchen.sql.prepare(`SELECT id AS purchase_id FROM purchases`).get() as { purchase_id: number };
  const undone = await kitchen.op({ type: 'undoBuy', purchaseId });
  assert.deepEqual([undone.item!.wanted, undone.item!.stock, undone.item!.lots], [true, 'out', undefined]);
});

test('a purchase from the list goes to the pantry with the quantity that was asked for', async (t) => {
  const kitchen = await startKitchen(t);
  for (const [name, quantity, lot] of [
    ['مرغ', '۱٫۵ کیلو', { place: 'fridge', amount: 1.5, unit: 'kg', expiresOn: '2027-01-11', guessed: true }],
    ['ماست', 'یکی', { place: 'fridge', amount: null, unit: null, expiresOn: '2027-01-19', guessed: true }],
  ] as const) {
    const { item } = await kitchen.op({ type: 'add', name, quantity });
    const { item: after } = await kitchen.op({ type: 'buy', itemId: item!.id, wantId: item!.wantId! });
    const { id: _, ...stored } = after!.lots![0]!;
    assert.deepEqual(stored, lot);
  }
  // Nothing to say about these.
  const { item: sponge } = await kitchen.op({ type: 'add', name: 'اسکاچ' });
  assert.equal((await kitchen.op({ type: 'buy', itemId: sponge!.id, wantId: sponge!.wantId! })).item!.lots, undefined);
  const { item: once } = await kitchen.op({ type: 'add', name: 'پیتزا', quantity: '۲ عدد', tracked: false });
  assert.equal((await kitchen.op({ type: 'buy', itemId: once!.id, wantId: once!.wantId! })).item!.lots, undefined);
});

test('"out" empties the shelf, and undoing it fills it again', async (t) => {
  const kitchen = await startKitchen(t);
  const { items } = await kitchen.putAway({ name: 'شیر' }, { name: 'شیر', place: 'freezer' });
  const opId = randomUUID();
  const out = await kitchen.post<{ item: Item }>('/api/ops', { opId, type: 'setStock', itemId: items[0]!.id, stock: 'out' });
  assert.deepEqual([out.item.lots, out.item.wanted], [undefined, true]);
  const back = await kitchen.op({ type: 'undo', targetOpId: opId });
  assert.deepEqual([back.item!.lots!.length, back.item!.wanted], [2, false]);
});

test('a lot can be moved, corrected and used up', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.putAway({ name: 'گوشت', amount: 1, unit: 'kg' }, { name: 'گوشت', amount: 500, unit: 'g', expiresOn: '2027-01-12' });
  const lots = async () => (await kitchen.item('گوشت'))!.lots?.map(({ id: _, ...lot }) => lot);
  // A guess belongs to the place, a printed date does not.
  await kitchen.call('PATCH', '/api/lots/1', { place: 'freezer' });
  await kitchen.call('PATCH', '/api/lots/2', { place: 'freezer', amount: 400, unit: 'g' });
  assert.deepEqual(await lots(), [
    { place: 'freezer', amount: 1, unit: 'kg', expiresOn: '2027-07-08', guessed: true },
    { place: 'freezer', amount: 400, unit: 'g', expiresOn: '2027-01-12', guessed: false },
  ]);
  await assert.rejects(kitchen.call('PATCH', '/api/lots/1', { amount: 3 }), /400 invalid_request/);
  await assert.rejects(kitchen.call('PATCH', '/api/lots/1', { expiresOn: '2027-02-30' }), /400/);

  await kitchen.call('DELETE', '/api/lots/1', { finished: true });
  assert.equal((await kitchen.item('گوشت'))!.stock, 'have');
  const last = await kitchen.call<Item>('DELETE', '/api/lots/2', { finished: true });
  assert.deepEqual([last.stock, last.wanted, last.lots], ['out', true, undefined]);
  await assert.rejects(kitchen.call('DELETE', '/api/lots/2', { finished: true }), /404 lot_not_found/);

  // Taking back a mistake says nothing about the stock.
  const { items } = await kitchen.putAway({ name: 'شیر' });
  const milk = await kitchen.call<Item>('DELETE', `/api/lots/${items[0]!.lots![0]!.id}`, { finished: false });
  assert.deepEqual([milk.stock, milk.wanted, milk.lots], ['have', false, undefined]);
});

test('the pantry refuses what makes no sense, and then stores nothing of it', async (t) => {
  const kitchen = await startKitchen(t);
  for (const entry of [{ name: 'شیر', amount: 1 }, { name: 'شیر', amount: -1, unit: 'l' }, { name: 'شیر', place: 'garage' }, { name: ' ' }]) {
    await assert.rejects(kitchen.putAway({ name: 'نان' }, entry as never), /400/, JSON.stringify(entry));
  }
  assert.equal(await kitchen.item('نان'), undefined);
  await kitchen.putAway(...Array.from({ length: 12 }, () => ({ name: 'نان' })));
  await assert.rejects(kitchen.putAway({ name: 'نان' }), /409 too_many_lots/);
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

test('the recipe bank tells how long a dish takes, what it misses and what it saves', async (t) => {
  const kitchen = await startKitchen(t);
  const { recipes } = await kitchen.get<Recipes>('/api/recipes');
  assert.equal(recipes.length, cookbook.length);
  const before = recipes.find(({ id }) => id === 'omlet')!;
  assert.deepEqual([before.totalMinutes, before.handsMinutes, before.missing, before.rescues, before.own], [20, 10, 3, [], false]);
  await kitchen.putAway({ name: 'تخم مرغ', amount: 10, unit: 'piece' }, { name: 'گوجه', amount: 1, unit: 'kg', expiresOn: '2027-01-10' }, { name: 'نان سنگک', amount: 2, unit: 'piece' });
  const after = (await kitchen.get<Recipes>('/api/recipes')).recipes.find(({ id }) => id === 'omlet')!;
  assert.deepEqual([after.missing, after.rescues], [0, ['گوجه', 'نان سنگک']]);
  const page = await kitchen.get<RecipePage>('/api/recipes/omlet');
  assert.deepEqual(page.stock.map(({ status }) => status), ['have', 'have', 'check', 'check', 'check', 'have']);
  await assert.rejects(kitchen.get('/api/recipes/nothing'), /404 recipe_not_found/);
});

test('the home can write its own recipes, which are checked like the others', async (t) => {
  const kitchen = await startKitchen(t);
  const { id } = await kitchen.post<{ id: string }>('/api/recipes', OWN);
  assert.equal(id, 'home-1');
  const page = await kitchen.get<RecipePage>('/api/recipes/home-1');
  // Only the needs count as used, in the spelling of the list.
  assert.deepEqual(page.recipe.steps[0]!.uses, ['تخم‌مرغ']);
  assert.deepEqual([page.own, page.recipe.steps[0]!.oven, page.recipe.with], [true, false, []]);
  await assert.rejects(kitchen.post('/api/recipes', OWN), /409 name_taken/);
  const circle = [{ ...OWN.steps[0]!, after: ['b'] }, { ...OWN.steps[0]!, id: 'b', after: ['fry'] }];
  for (const wrong of [{ steps: circle }, { steps: [] }, { needs: [] }, { serves: 0 }, { cuisine: 'x' }, { extra: 1 }]) {
    await assert.rejects(kitchen.post('/api/recipes', { ...OWN, name: 'دیگر', ...wrong }), /400/, JSON.stringify(wrong));
  }
  await kitchen.call('DELETE', '/api/recipes/home-1', {});
  await assert.rejects(kitchen.call('DELETE', '/api/recipes/home-1', {}), /404/);
  await assert.rejects(kitchen.call('DELETE', '/api/recipes/omlet', {}), /404/);
});

// ---------- Meals ----------

const LUNCH = { dishes: [{ recipeId: 'ghormeh-sabzi', servings: 6 }, { recipeId: 'chelo', servings: 6 }], day: '2027-01-10', time: '13:00' };

test('a plan puts what is missing on the list, once, and says when to start what', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.putAway({ name: 'برنج', amount: 5, unit: 'kg' }, { name: 'گوشت', amount: 1, unit: 'kg', place: 'freezer' }, { name: 'سبزی قورمه', amount: 500, unit: 'g' });
  const preview = await kitchen.post<PlanPreview>('/api/plans/preview', LUNCH);
  assert.equal(await kitchen.item('پیاز'), undefined, 'a preview changes nothing');
  const status = (name: string) => preview.needs.find((need) => need.name === name)!;
  assert.deepEqual([status('برنج').status, status('گوشت خورشتی').status], ['have', 'have']);
  assert.deepEqual([status('سبزی قورمه').reason, status('سبزی قورمه').missing], ['short', { amount: 400, unit: 'g' }]);
  assert.deepEqual([status('نمک').status, status('زعفران').reason], ['check', 'optional']);
  assert.equal(preview.late, false);
  assert.deepEqual(preview.tasks.map(({ startsAt }) => startsAt), preview.tasks.map(({ startsAt }) => startsAt).sort((a, b) => a - b));
  // The quiet hours of the member are their night: 22:30 to 7:30.
  for (const { kind, startsAt } of preview.tasks) {
    if (kind === 'rest' || kind === 'thaw') continue;
    const time = localTime(startsAt, TEHRAN);
    assert.ok(time >= '07:30' && time < '22:30', time);
  }

  const requestId = randomUUID();
  const plan = await kitchen.post<Plan>('/api/plans', { ...LUNCH, requestId });
  assert.equal((await kitchen.post<Plan>('/api/plans', { ...LUNCH, requestId })).id, plan.id);
  assert.equal(plan.title, 'قورمه‌سبزی، چلوی زعفرانی');
  const herbs = await kitchen.item('سبزی قورمه');
  assert.deepEqual([herbs!.wanted, herbs!.quantity, herbs!.note], [true, '۴۰۰ گرم', 'برای قورمه‌سبزی؛ تا یکشنبه ۲۰ دی ساعت ۱۰:۰۵']);
  assert.equal((await kitchen.item('پیاز'))!.quantity, '۳ عدد');
  assert.equal((await kitchen.item('نمک')), undefined, 'what most kitchens have is only a question');
  assert.deepEqual(plan.tasks, preview.tasks.map((task) => ({ ...task, doneAt: null, doneBy: null })));
  assert.equal(plan.toBuy, plan.needs.filter(({ added }) => added).length);
});

test('buying what is missing completes the plan, and cooking takes it out of the pantry', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.putAway({ name: 'برنج', amount: 2, unit: 'kg' }, { name: 'تخم‌مرغ', amount: 4, unit: 'piece' });
  const plan = await kitchen.plan({ dishes: [{ recipeId: 'omlet', servings: 2 }], day: '2027-01-10', time: '09:00' });
  assert.deepEqual(plan.needs.filter(({ added }) => added).map(({ name }) => name), ['گوجه‌فرنگی', 'نان']);
  for (const name of ['گوجه‌فرنگی', 'نان']) {
    const { id, wantId } = (await kitchen.item(name))!;
    await kitchen.op({ type: 'buy', itemId: id, wantId: wantId! });
  }
  const ready = await kitchen.get<Plan>(`/api/plans/${plan.id}`);
  assert.deepEqual([ready.toBuy, ready.buyBy], [0, null]);

  const [task] = ready.tasks;
  const ticked = await kitchen.post<Plan>(`/api/plans/${plan.id}/tasks`, { key: task!.key, done: true });
  assert.deepEqual([ticked.tasks[0]!.doneAt, ticked.tasks[0]!.doneBy], [kitchen.clock.time, 1]);
  assert.equal(ticked.next!.text, ready.tasks[1]!.text);
  await assert.rejects(kitchen.post(`/api/plans/${plan.id}/tasks`, { key: 'x', done: true }), /404/);

  const over = await kitchen.post<Plan>(`/api/plans/${plan.id}/end`, { status: 'cooked' });
  assert.deepEqual([over.status, over.next], ['cooked', null]);
  // The eggs belong to the home and are gone, so they are wanted. The tomatoes came only for this.
  assert.deepEqual([(await kitchen.item('تخم‌مرغ'))!.stock, (await kitchen.item('تخم‌مرغ'))!.wanted], ['out', true]);
  assert.deepEqual([(await kitchen.item('گوجه‌فرنگی'))!.tracked, (await kitchen.item('گوجه‌فرنگی'))!.wanted], [false, false]);
  assert.equal((await kitchen.item('برنج'))!.lots![0]!.amount, 2);
  await assert.rejects(kitchen.post(`/api/plans/${plan.id}/tasks`, { key: task!.key, done: true }), /409 plan_is_over/);
});

test('cancelling takes only what this plan wanted off the list', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.op({ type: 'add', name: 'پیاز', quantity: '۲ کیلو' });
  await kitchen.op({ type: 'add', name: 'نان' });
  const eggs = { recipeId: 'omlet', servings: 2 };
  const first = await kitchen.plan({ dishes: [eggs, { recipeId: 'adasi', servings: 4 }], day: '2027-01-10', time: '09:00' });
  assert.equal((await kitchen.item('پیاز'))!.quantity, '۲٫۱۵ کیلو', 'what is there is for something else');
  assert.equal((await kitchen.item('نان'))!.quantity, '۱ عدد');
  const second = await kitchen.plan({ dishes: [eggs], day: '2027-01-11', time: '09:00' });
  assert.equal((await kitchen.item('تخم‌مرغ'))!.quantity, '۸ عدد');
  await kitchen.post(`/api/plans/${second.id}/end`, { status: 'cancelled' });
  assert.equal((await kitchen.item('تخم‌مرغ'))!.quantity, '۴ عدد');
  await kitchen.post(`/api/plans/${first.id}/end`, { status: 'cancelled' });
  assert.deepEqual([(await kitchen.item('پیاز'))!.quantity, (await kitchen.item('نان'))!.quantity], ['۲ کیلو', '']);
  assert.equal(await kitchen.item('تخم‌مرغ'), undefined, 'it was never part of the home');
  const { plans } = await kitchen.get<Plans>('/api/plans');
  assert.deepEqual(plans.map(({ status }) => status), ['cancelled', 'cancelled']);
});

test('a plan that others need too stays on the list, and a new version takes the place of the old one', async (t) => {
  const kitchen = await startKitchen(t);
  const dishes = [{ recipeId: 'salad-shirazi', servings: 4 }];
  const first = await kitchen.plan({ dishes, day: '2027-01-10', time: '13:00' });
  const second = await kitchen.plan({ dishes, day: '2027-01-10', time: '20:00' });
  await kitchen.post(`/api/plans/${first.id}/end`, { status: 'cancelled' });
  assert.deepEqual([(await kitchen.item('خیار'))!.wanted, (await kitchen.item('خیار'))!.quantity], [true, '۴ عدد']);
  const third = await kitchen.plan({ dishes: [{ recipeId: 'mast-o-khiar', servings: 8 }], day: '2027-01-10', time: '20:00', replaces: second.id });
  assert.deepEqual([(await kitchen.item('خیار'))!.quantity, (await kitchen.item('ماست'))!.quantity], ['۶ عدد', '۱ کیلو']);
  assert.equal(await kitchen.item('گوجه‌فرنگی'), undefined);
  assert.equal((await kitchen.get<Plan>(`/api/plans/${second.id}`)).status, 'cancelled');
  await assert.rejects(kitchen.plan({ dishes, day: '2027-01-11', time: '20:00', replaces: second.id }), /409 plan_is_over/);
  assert.ok(third.id > second.id);
});

test('the member chooses what goes on the list, and gets told when the time is too short', async (t) => {
  const kitchen = await startKitchen(t);
  const input = { dishes: [{ recipeId: 'abgoosht', servings: 4 }], day: '2027-01-09', time: '13:00' };
  const preview = await kitchen.post<PlanPreview>('/api/plans/preview', input);
  assert.equal(preview.late, true);
  assert.ok(preview.soonest! > at(9, '22:00'));
  const onion = preview.needs.find(({ name }) => name === 'پیاز')!;
  const plan = await kitchen.plan({ ...input, day: '2027-01-11', title: ' ناهار ', buy: [onion.key, 'nothing'] });
  assert.equal(plan.title, 'ناهار');
  assert.deepEqual(plan.needs.filter(({ added }) => added).map(({ name }) => name), ['پیاز']);
  await assert.rejects(kitchen.plan({ ...input, time: '09:00' }), /400 in_the_past/);
  await assert.rejects(kitchen.plan({ ...input, day: '2027-06-01' }), /400 too_far/);
  await assert.rejects(kitchen.plan({ ...input, dishes: [{ recipeId: 'x', servings: 1 }] }), /404 recipe_not_found/);
});

test('a recipe can be deleted while a plan still cooks it', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.post('/api/recipes', OWN);
  const plan = await kitchen.plan({ dishes: [{ recipeId: 'home-1', servings: 2 }], day: '2027-01-10', time: '09:00' });
  await kitchen.call('DELETE', '/api/recipes/home-1', {});
  const after = await kitchen.get<Plan>(`/api/plans/${plan.id}`);
  assert.deepEqual([after.dishes[0]!.name, after.needs.length], ['نیمروی خانه', 2]);
});

// ---------- Reminders ----------

test('the cook is reminded of each start, and everyone who is awake of the shopping', async (t) => {
  const kitchen = await startKitchen(t);
  const ali = kitchen.addMember('علی');
  await kitchen.subscribe();
  await kitchen.subscribe(ali);
  const plan = await kitchen.plan({ dishes: [{ recipeId: 'kotlet', servings: 4 }], day: '2027-01-10', time: '20:00' });
  await kitchen.server.tick(kitchen.clock.time + 61_000);
  const { attempts: sent } = kitchen.server.push;
  // The news of the list for the other member.
  assert.equal(sent.length, 1);

  // The first step is at 18:50, so everything has to be at home by 18:20.
  await kitchen.server.tick(at(10, '16:19'));
  assert.equal(sent.length, 1);
  await kitchen.server.tick(at(10, '16:20'));
  await kitchen.server.tick(at(10, '16:21'));
  assert.equal(sent.length, 3);
  assert.deepEqual(new Set(sent.slice(1).map(({ delivery }) => delivery.memberId)), new Set([1, 2]));
  assert.equal(sent[1]!.delivery.payload.title, 'خرید تا ساعت ۱۸:۲۰');
  assert.match(sent[1]!.delivery.payload.body, /^لازم: .*\nبرای کتلت$/);

  await kitchen.server.tick(at(10, '18:40'));
  assert.equal(sent.length, 4, 'only the cook, once');
  const { memberId, payload } = sent[3]!.delivery;
  assert.deepEqual([memberId, payload.title, payload.url], [1, 'وقت آشپزی · کتلت', `/#/cook/plan/${plan.id}`]);
  assert.match(payload.body, /^۱۸:۵۰ · /);
});

test('nobody is reminded of what is done, bought, over or long past', async (t) => {
  const kitchen = await startKitchen(t);
  await kitchen.subscribe();
  const dishes = [{ recipeId: 'salad-shirazi', servings: 4 }];
  const [ticked, over, late] = [
    await kitchen.plan({ dishes, day: '2027-01-10', time: '13:00', buy: [] }),
    await kitchen.plan({ dishes, day: '2027-01-10', time: '13:00' }),
    await kitchen.plan({ dishes, day: '2027-01-10', time: '10:00', buy: [] }),
  ];
  await kitchen.post(`/api/plans/${ticked!.id}/tasks`, { key: ticked!.tasks[0]!.key, done: true });
  await kitchen.post(`/api/plans/${over!.id}/end`, { status: 'cancelled' });
  await kitchen.server.tick(at(10, '12:50'));
  assert.ok(late);
  assert.deepEqual(kitchen.server.push.attempts, []);
});

// ---------- Keys ----------

test('a member makes keys, sees only their own, and signing out everywhere ends them', async (t) => {
  const kitchen = await startKitchen(t);
  const ali = kitchen.addMember('علی');
  const made = await kitchen.post<NewAccessKey>('/api/me/keys', { name: 'Claude' });
  assert.match(made.key, /^sabad_1\.[\w-]{43}$/);
  const list = await kitchen.get<AccessKeys>('/api/me/keys');
  assert.match(list.url, /\/mcp$/);
  assert.deepEqual(list.keys, [{ id: made.id, name: 'Claude', createdAt: kitchen.clock.time, lastUsedAt: null }]);
  assert.deepEqual((await kitchen.get<AccessKeys>('/api/me/keys', ali)).keys, []);
  await assert.rejects(kitchen.call('DELETE', `/api/me/keys/${made.id}`, {}, ali), /404/);
  await assert.rejects(kitchen.post('/api/me/keys', { name: ' ' }), /400/);
  for (let count = 1; count < 10; count++) await kitchen.post('/api/me/keys', { name: `کلید ${count}` });
  await assert.rejects(kitchen.post('/api/me/keys', { name: 'یکی دیگر' }), /409 too_many_keys/);
  await kitchen.post('/api/logout-all');
  assert.equal(kitchen.sql.prepare('SELECT count(*) AS n FROM access_keys').get()!.n, 0);
});

test('a database of the version before gets the pantry and keeps everything', async (t) => {
  const first = await startTestServer(t);
  const cookie = await setupHome(first);
  await first.post('/api/ops', { opId: randomUUID(), type: 'add', name: 'شیر' }, { cookie });
  await first.close();
  const sql = openSql(t, first);
  sql.exec(`${WITHOUT_KITCHEN} PRAGMA user_version = 4`);
  sql.exec(`INSERT INTO deliveries (member_id, channel, kind, payload, status, created_at) VALUES (1, 'push', 'test', '{}', 'sent', 1)`);
  const second = await startTestServer(t, { dataDir: first.dataDir });
  assert.equal((await second.request('/api/recipes', { cookie })).status, 200);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM items').get()!.n, 1);
  assert.deepEqual({ ...sql.prepare('SELECT id, kind, status FROM deliveries').get() }, { id: 1, kind: 'test', status: 'sent' });
});
