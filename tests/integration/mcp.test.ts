import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { AccessKeys, NewAccessKey } from '../../core/api.ts';
import { startKitchen } from '../helpers/kitchen.ts';
import { DAY, errorOf } from '../helpers/server.ts';

const LEGACY = '2025-06-18';

async function startMcp(t: TestContext, options: Parameters<typeof startKitchen>[1] = {}) {
  const kitchen = await startKitchen(t, options);
  const { key, id: keyId } = await kitchen.post<NewAccessKey>('/api/me/keys', { name: 'Claude' });
  let id = 0;
  const send = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${key}` }) =>
    fetch(`${kitchen.server.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': LEGACY, ...headers },
      body: JSON.stringify(body),
    });

  /** The result of a request, which comes as JSON or as the one event of a stream. */
  async function rpc(method: string, params: object = {}): Promise<any> {
    const response = await send({ jsonrpc: '2.0', id: ++id, method, params });
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const data = response.headers.get('content-type')!.includes('event-stream') ? /^data: (.*)$/m.exec(text)![1]! : text;
    const { result, error } = JSON.parse(data);
    assert.equal(error, undefined, JSON.stringify(error));
    return result;
  }

  /** What a tool answers; throws what it refuses. */
  async function tool(name: string, args: object = {}): Promise<any> {
    const result = await rpc('tools/call', { name, arguments: args });
    const [{ text }] = result.content;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  }
  return { ...kitchen, key, keyId, send, rpc, tool };
}

test('only a key gets in, in either header, and a revoked or forgotten one does not', async (t) => {
  const mcp = await startMcp(t);
  const ping = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: mcp.key }, { cookie: mcp.maryam }]) {
    const response = await mcp.send(ping, headers as Record<string, string>);
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate')!, /^Bearer/);
    assert.equal((await errorOf(response)).error, 'unauthenticated');
  }
  assert.equal((await fetch(`${mcp.server.url}/mcp?key=${mcp.key}`)).status, 401, 'a key in the address would end up in logs');
  const inside: Record<string, string>[] = [{ 'x-api-key': mcp.key }, { authorization: `bearer ${mcp.key}` }];
  for (const headers of inside) {
    const response = await mcp.send(ping, headers);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control')!, /^no-/);
  }
  assert.equal((await mcp.send(ping, { authorization: `Bearer ${mcp.key}`, origin: 'https://evil.example' })).status, 403);
  assert.ok(!mcp.server.log().includes(mcp.key));

  mcp.clock.time += 5 * 60_000;
  await mcp.send(ping);
  assert.equal((await mcp.get<AccessKeys>('/api/me/keys')).keys[0]!.lastUsedAt, mcp.clock.time);
  mcp.clock.time += 91 * DAY;
  assert.equal((await mcp.send(ping)).status, 401);
  mcp.clock.time -= 2 * DAY;
  assert.equal((await mcp.send(ping)).status, 200);
  await mcp.call('DELETE', `/api/me/keys/${mcp.keyId}`, {});
  assert.equal((await mcp.send(ping)).status, 401);
});

test('forgotten keys do not count towards the limit, which would leave nothing to remove', async (t) => {
  const mcp = await startMcp(t);
  const make = (name: string) => mcp.post<NewAccessKey>('/api/me/keys', { name });
  for (let count = 2; count <= 10; count++) await make(`کلید ${count}`);
  await assert.rejects(make('یازدهم'), /409 too_many_keys/);

  // In two parts: the session of the browser ends when nobody opens the app for so long.
  mcp.clock.time += 60 * DAY;
  await mcp.get('/api/state');
  mcp.clock.time += 31 * DAY;
  assert.deepEqual((await mcp.get<AccessKeys>('/api/me/keys')).keys, []);
  await make('تازه');
  assert.equal((await mcp.get<AccessKeys>('/api/me/keys')).keys.length, 1);
});

test('an assistant can say hello and finds every tool with a schema', async (t) => {
  const mcp = await startMcp(t);
  const hello = await mcp.rpc('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(hello.serverInfo.name, 'sabad-khaneh');
  assert.match(hello.instructions, /get_home/);
  const { tools } = await mcp.rpc('tools/list');
  assert.deepEqual(tools.map(({ name }: { name: string }) => name).sort(), [
    'add_recipe', 'add_shopping', 'add_to_pantry', 'end_meal_plan', 'get_home', 'get_meal_plan', 'get_recipe', 'list_meal_plans', 'list_pantry',
    'list_shopping', 'mark_bought', 'plan_meal', 'preview_meal_plan', 'remove_shopping', 'search_recipes', 'set_stock', 'tick_step', 'update_pantry_lot',
  ]);
  for (const { name, description, inputSchema } of tools) {
    assert.ok(description.length > 10, name);
    assert.equal(inputSchema.type, 'object', name);
  }
  const { inputSchema } = tools.find(({ name }: { name: string }) => name === 'add_recipe');
  assert.ok(inputSchema.properties.steps.items.properties.minutes);
});

test('the shopping list and the pantry work from outside, as the member of the key', async (t) => {
  const mcp = await startMcp(t);
  assert.deepEqual(await mcp.tool('get_home'), {
    name: 'خانه‌ی ما', timezone: 'Asia/Tehran', now: '2027-01-09 10:00', weekday: 'Saturday', you_act_as: 'مریم', members: ['مریم'],
  });
  await mcp.tool('add_shopping', { items: [{ name: 'شیر', quantity: '۲ لیتر' }, { name: 'نان' }, { name: 'سس' }] });
  await mcp.tool('remove_shopping', { names: ['سس'] });
  assert.deepEqual(await mcp.tool('list_shopping'), [
    { name: 'شیر', quantity: '۲ لیتر', added_by: 'مریم', stock_at_home: 'out' },
    { name: 'نان', added_by: 'مریم', stock_at_home: 'out' },
  ]);
  await mcp.tool('mark_bought', { items: [{ name: 'شیر' }, { name: 'نان', place: 'freezer', amount: 3, unit: 'piece' }] });
  assert.deepEqual((await mcp.item('شیر'))!.lots!.map(({ amount, unit }) => [amount, unit]), [[2, 'l']]);
  assert.deepEqual((await mcp.item('نان'))!.lots!.map(({ place, amount }) => [place, amount]), [['freezer', 3]]);
  await assert.rejects(mcp.tool('mark_bought', { items: [{ name: 'شیر' }] }), /روی لیست خرید نیست/);
  await assert.rejects(mcp.tool('set_stock', { items: [{ name: 'خاویار', stock: 'out' }] }), /در خانه نیست/);

  const { counted_as_bought: bought } = await mcp.tool('add_to_pantry', { items: [{ name: 'ماست', expires_on: '2027-01-10' }] });
  assert.deepEqual(bought, []);
  const spoiling = await mcp.tool('list_pantry', { expiring_only: true });
  assert.deepEqual(spoiling.map(({ name }: { name: string }) => name), ['ماست']);
  const lotId = spoiling[0].lots[0].lot_id;
  await assert.rejects(mcp.tool('update_pantry_lot', { lot_id: lotId, amount: 2 }), /مقدار و واحد/);
  await mcp.tool('update_pantry_lot', { lot_id: lotId, amount: 500, unit: 'g' });
  const gone = await mcp.tool('update_pantry_lot', { lot_id: lotId, remove: 'used_up' });
  assert.deepEqual([gone.stock, gone.lots], ['out', []]);
});

test('one wrong thing in a list of changes leaves everything as it was', async (t) => {
  const mcp = await startMcp(t);
  await assert.rejects(mcp.tool('add_shopping', { items: [{ name: 'شیر' }, { name: '' }] }), /نام قلم/);
  assert.deepEqual(await mcp.tool('list_shopping'), []);
});

test('a meal can be found, planned, cooked and written down from outside', async (t) => {
  const mcp = await startMcp(t);
  const { found, recipes } = await mcp.tool('search_recipes', { query: 'بادمجان', cuisine: 'iranian', max_minutes: 90 });
  assert.equal(found, recipes.length);
  assert.ok(recipes.some(({ recipe_id: id }: { recipe_id: string }) => id === 'mirza-ghasemi'));
  assert.ok(recipes.every((recipe: { cuisine: string; total_minutes: number }) => recipe.cuisine === 'iranian' && recipe.total_minutes <= 90));
  assert.equal((await mcp.tool('get_recipe', { recipe_id: 'mirza-ghasemi' })).needs[0].at_home, 'buy');

  const meal = { dishes: [{ recipe_id: 'mirza-ghasemi', servings: 4 }], day: '2027-01-10', time: '20:00' };
  const preview = await mcp.tool('preview_meal_plan', meal);
  assert.deepEqual([preview.too_late, preview.serve_at], [false, '2027-01-10 20:00']);
  assert.deepEqual(await mcp.tool('list_shopping'), []);
  const plan = await mcp.tool('plan_meal', meal);
  assert.equal(plan.steps[0].starts, '2027-01-10 18:45');
  assert.ok((await mcp.tool('list_shopping')).length >= 4);
  const ticked = await mcp.tool('tick_step', { plan_id: plan.plan_id, step: plan.steps[0].step });
  assert.equal(ticked.steps[0].done, true);
  assert.equal((await mcp.tool('list_meal_plans'))[0].next_step.text, plan.steps[1].text);
  assert.equal((await mcp.tool('get_meal_plan', { plan_id: plan.plan_id })).status, 'open');
  await mcp.tool('end_meal_plan', { plan_id: plan.plan_id, status: 'cancelled' });
  assert.deepEqual(await mcp.tool('list_shopping'), []);
  await assert.rejects(mcp.tool('get_meal_plan', { plan_id: 99 }), /پیدا نشد/);

  const { recipe_id: id } = await mcp.tool('add_recipe', {
    name: 'نان و پنیر', cuisine: 'iranian', style: 'traditional', course: 'breakfast', tastes: ['mild'], protein: 'none', level: 'easy', serves: 2,
    keeps: { fridge: 0, freezer: 0 }, waits: 0, needs: [{ name: 'نان', amount: 1, unit: 'piece', optional: false }],
    steps: [{ id: 'a', kind: 'hands', minutes: 5, text: 'نان را بیاورید.', after: [], uses: ['نان'] }],
  });
  assert.equal((await mcp.tool('get_recipe', { recipe_id: id })).total_minutes, 5);
});

test('arguments of the wrong shape are refused before anything happens', async (t) => {
  const mcp = await startMcp(t);
  for (const [name, args] of [
    ['add_shopping', { items: [] }],
    ['plan_meal', { dishes: [{ recipe_id: 'omlet', servings: 2 }], day: '2027-02-30', time: '20:00' }],
    ['set_stock', { items: [{ name: 'شیر', stock: 'some' }] }],
  ] as const) {
    const response = await mcp.send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const text = await response.text();
    assert.ok(/isError":true|"error"/.test(text), `${name}: ${text}`);
  }
  assert.equal((await fetch(`${mcp.server.url}/mcp`, { headers: { authorization: `Bearer ${mcp.key}` } })).status, 405);
});
