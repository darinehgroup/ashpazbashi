import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { type TestContext, test } from 'node:test';
import type { History, Item, ItemEvent, OpResult, State } from '../../core/api.ts';
import {
  addMember,
  DAY,
  errorOf,
  fakeClock,
  openSql,
  type OpInput,
  setupHome,
  START,
  startTestServer,
} from '../helpers/server.ts';

const MINUTE = 60 * 1000;
const ARABIC_MILK = '\u0634\u064a\u0631';

/** These tests make no events of members. */
type ItemHistory = Omit<History, 'events'> & { events: ItemEvent[] };

/** A home with the members مریم, who acts by default, and علی. */
async function startHome(t: TestContext) {
  const clock = fakeClock();
  const server = await startTestServer(t, { clock });
  const maryam = await setupHome(server);
  const sql = openSql(t, server);
  const ali = addMember(sql, 'علی');

  async function get<T>(path: string, cookie = maryam): Promise<T> {
    const response = await server.request(path, { cookie });
    assert.equal(response.status, 200);
    return (await response.json()) as T;
  }
  const state = (cookie?: string) => get<State>('/api/state', cookie);
  const send = (body: unknown, cookie = maryam) => server.post('/api/ops', body, { cookie });

  /** Sends an operation that must succeed, and checks that rev grows by exactly one. */
  async function op(input: OpInput, { cookie = maryam, opId = randomUUID() as string } = {}) {
    const { rev } = await state();
    const response = await send({ opId, ...input }, cookie);
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await state()).rev, rev + 1);
    const result = (await response.json()) as OpResult;
    return { ...result, item: result.item!, opId };
  }

  /** Sends an operation that must be refused, and checks that it leaves nothing behind. */
  async function refused(input: object, status: number, error: string, cookie = maryam) {
    const before = await state();
    const response = await send({ opId: randomUUID(), ...input }, cookie);
    const body = await errorOf(response);
    assert.deepEqual([response.status, body.error], [status, error]);
    assert.deepEqual(await state(), before);
    return body;
  }

  return {
    server,
    sql,
    clock,
    maryam,
    ali,
    state,
    send,
    op,
    refused,
    history: (query = '', cookie?: string) => get<ItemHistory>(`/api/history${query}`, cookie),
    add: (name: string, more: Partial<Extract<OpInput, { type: 'add' }>> = {}) => op({ type: 'add', name, ...more }),
    buy: (item: Item, cookie?: string) => op({ type: 'buy', itemId: item.id, wantId: item.wantId! }, { cookie }),
    count: (table: string) => sql.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n,
  };
}

test('three ways to write milk make one item with the first name', async (t) => {
  const home = await startHome(t);
  const first = await home.add(ARABIC_MILK);
  assert.equal(first.status, 'added');
  for (const name of ['شیر', '  شیر ']) {
    const again = await home.add(name);
    assert.equal(again.status, 'already_wanted');
    assert.deepEqual(again.item, first.item);
  }
  const { items } = await home.state();
  assert.deepEqual(items, [
    {
      id: first.item.id,
      name: 'شیر',
      stock: 'out',
      tracked: true,
      wanted: true,
      wantId: first.item.wantId,
      quantity: '',
      note: '',
      addedBy: 1,
      addedAt: START,
      updatedAt: START,
      buyCount: 0,
      lastBoughtAt: null,
    },
  ]);
  assert.match(first.item.wantId!, /^[0-9a-f-]{36}$/);
  assert.equal(home.count('items'), 1);
  assert.equal((await home.history()).events.length, 1);
});

test('adding again changes quantity, note and tracking of the same request', async (t) => {
  const home = await startHome(t);
  const first = await home.add('هدیه', { quantity: '۱', note: 'آبی', tracked: false });
  assert.equal(first.item.stock, 'have');
  const second = await home.add('هدیه', { quantity: ' ۲ ', note: '\u200c', tracked: false });
  assert.deepEqual([second.status, second.item.quantity, second.item.note], ['already_wanted', '۲', 'آبی']);
  assert.equal(second.item.wantId, first.item.wantId);
  assert.equal((await home.history()).events.length, 1);

  const tracked = await home.add('هدیه');
  assert.deepEqual([tracked.status, tracked.item.tracked, tracked.item.stock], ['already_wanted', true, 'out']);
  assert.equal((await home.history()).events[0]!.type, 'item_tracked');
  const still = await home.add('هدیه', { tracked: false });
  assert.equal(still.item.tracked, true);
});

test('an item gets a new wantId, adder and time each time it comes on the list', async (t) => {
  const home = await startHome(t);
  const first = await home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const removed = await home.op({ type: 'remove', itemId: first.item.id });
  assert.deepEqual([removed.status, removed.item.wanted, removed.item.wantId], ['changed', false, null]);
  assert.deepEqual([removed.item.stock, removed.item.quantity, removed.item.note], ['have', '', '']);
  assert.equal((await home.op({ type: 'remove', itemId: first.item.id })).status, 'unchanged');

  home.clock.time += MINUTE;
  const second = await home.op({ type: 'add', name: 'شیر' }, { cookie: home.ali });
  assert.equal(second.status, 'added');
  assert.notEqual(second.item.wantId, first.item.wantId);
  assert.deepEqual([second.item.addedBy, second.item.addedAt], [2, START + MINUTE]);
  assert.deepEqual([second.item.stock, second.item.quantity, second.item.note], ['have', '', '']);
});

test('have after low takes the item off the list without a purchase', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  await home.buy(item);
  const low = await home.op({ type: 'setStock', itemId: item.id, stock: 'low' }, { cookie: home.ali });
  assert.deepEqual([low.item.stock, low.item.wanted, low.item.addedBy], ['low', true, 2]);
  assert.notEqual(low.item.wantId, item.wantId);
  assert.equal((await home.op({ type: 'setStock', itemId: item.id, stock: 'low' })).status, 'unchanged');

  const have = await home.op({ type: 'setStock', itemId: item.id, stock: 'have' });
  assert.deepEqual([have.item.stock, have.item.wanted, have.item.buyCount], ['have', false, 1]);
  assert.equal(home.count('purchases'), 1);
  const { events } = await home.history('?limit=2');
  assert.deepEqual(
    events.map(({ type, detail }) => ({ type, detail })),
    [
      { wantedBefore: true, wantedAfter: false, stockBefore: 'low', stockAfter: 'have' },
      { wantedBefore: false, wantedAfter: true, stockBefore: 'have', stockAfter: 'low' },
    ].map((change) => ({ type: 'stock_changed', detail: { itemName: 'شیر', ...change } })),
  );
});

test('only a tracked item has a stock; tracking on and off keeps the rules', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('هدیه', { tracked: false });
  await home.refused({ type: 'setStock', itemId: item.id, stock: 'low' }, 400, 'not_tracked');
  await home.op({ type: 'remove', itemId: item.id });
  assert.deepEqual((await home.state()).items, []);

  const on = await home.op({ type: 'setTracked', itemId: item.id, tracked: true });
  assert.deepEqual([on.item.tracked, on.item.stock, on.item.wanted], [true, 'have', false]);
  await home.op({ type: 'setStock', itemId: item.id, stock: 'out' });
  const off = await home.op({ type: 'setTracked', itemId: item.id, tracked: false });
  assert.deepEqual([off.item.tracked, off.item.stock, off.item.wanted], [false, 'have', false]);
  assert.deepEqual((await home.state()).items, []);
});

test('buying records the purchase and leaves the item at have', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('ماست', { quantity: '۲ سطل', note: 'کم‌چرب' });
  home.clock.time += MINUTE;
  const { status, item: after, purchase, by } = await home.buy(item, home.ali);
  assert.deepEqual([status, by], ['bought', undefined]);
  assert.deepEqual([after.stock, after.wanted, after.quantity, after.note], ['have', false, '', '']);
  assert.deepEqual([after.buyCount, after.lastBoughtAt], [1, START + MINUTE]);
  const expected = { itemId: item.id, itemName: 'ماست', buyerId: 2, boughtAt: START + MINUTE, quantity: '۲ سطل' };
  assert.deepEqual(purchase, { id: 1, ...expected });
  assert.deepEqual((await home.state()).recentPurchases, [purchase]);
  assert.deepEqual({ ...home.sql.prepare('SELECT * FROM purchases').get() }, {
    id: 1,
    item_id: item.id,
    buyer_id: 2,
    bought_at: START + MINUTE,
    quantity: '۲ سطل',
    note: 'کم‌چرب',
    prev_stock: 'out',
    prev_added_by: 1,
    want_id: item.wantId,
    voided_at: null,
    voided_by: null,
  });
});

test('two members buying at the same time make one purchase', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  const body = { type: 'buy', itemId: item.id, wantId: item.wantId };
  const responses = await Promise.all(
    [home.maryam, home.ali].map((cookie) => home.send({ opId: randomUUID(), ...body }, cookie)),
  );
  const results = await Promise.all(responses.map(async (response) => (await response.json()) as OpResult));
  const winner = results.findIndex(({ status }) => status === 'bought');
  const loser = results[1 - winner]!;
  assert.equal(loser.status, 'already_bought');
  assert.equal(loser.by, ['مریم', 'علی'][winner]);
  assert.deepEqual(loser.purchase, results[winner]!.purchase);
  assert.equal(home.count('purchases'), 1);
  assert.equal((await home.history('?filter=purchases')).events.length, 1);
});

test('an old wantId never buys a newer request', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  await home.op({ type: 'remove', itemId: item.id });
  const { item: newer } = await home.add('شیر');
  const old = await home.buy(item);
  assert.deepEqual([old.status, old.purchase, old.by], ['not_wanted', undefined, undefined]);
  assert.deepEqual(old.item, newer);

  // Once the old request was bought, its wantId says by whom, also when there is a newer one.
  await home.buy(newer);
  const { item: newest } = await home.add('شیر');
  const late = await home.buy(newer, home.ali);
  assert.deepEqual([late.status, late.by, late.item.wantId], ['already_bought', 'مریم', newest.wantId]);
  assert.equal(home.count('purchases'), 1);

  // The wantId of another item is nothing to this one.
  const { item: bread } = await home.add('نان');
  assert.equal((await home.op({ type: 'buy', itemId: bread.id, wantId: newer.wantId! })).status, 'not_wanted');
});

test('the same opId acts once and gets the same answer; that of another member is refused', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  const buy = { opId: randomUUID(), type: 'buy', itemId: item.id, wantId: item.wantId };
  const first = await (await home.send(buy)).text();
  await home.add('شیر');
  const before = await home.state();
  const again = await home.send(buy);
  assert.deepEqual([again.status, await again.text()], [200, first]);

  const stolen = await home.send(buy, home.ali);
  assert.equal(stolen.status, 409);
  const body = await errorOf(stolen);
  assert.deepEqual([Object.keys(body), body.error], [['error', 'message'], 'op_id_taken']);
  assert.deepEqual(await home.state(), before);
});

test('a queue sent twice and out of order acts once for each operation', async (t) => {
  const home = await startHome(t);
  const { item: bread } = await home.add('نان');
  const before = await home.state();
  const events = (await home.history()).events.length;
  const cheese = { opId: randomUUID(), type: 'add', name: 'پنیر' };
  const butter = { opId: randomUUID(), type: 'add', name: 'کره' };
  const buy = { opId: randomUUID(), type: 'buy', itemId: bread.id, wantId: bread.wantId };

  const answers = new Map<string, string>();
  async function sendAll(queue: { opId: string }[]) {
    const responses = await Promise.all(queue.map((op) => home.send(op, home.ali)));
    for (const [index, response] of responses.entries()) {
      const text = await response.text();
      assert.equal(response.status, 200, text);
      const { opId } = queue[index]!;
      assert.equal(text, answers.get(opId) ?? text);
      answers.set(opId, text);
    }
  }
  await sendAll([cheese, butter, buy]);
  await sendAll([buy, cheese, butter]);
  await sendAll([butter, buy, cheese, buy, butter, cheese]);

  const after = await home.state();
  assert.equal(after.rev, before.rev + 3);
  assert.deepEqual(after.items.map(({ name, wanted }) => [name, wanted]).sort(), [['نان', false], ['پنیر', true], ['کره', true]].sort());
  assert.equal(after.recentPurchases.length, 1);
  assert.equal(home.count('purchases'), 1);
  assert.equal((await home.history()).events.length, events + 3);
});

test('a queued buy does not take an item off the list that has come back meanwhile', async (t) => {
  const home = await startHome(t);
  const { item: seen } = await home.add('پنیر');
  await home.op({ type: 'setStock', itemId: seen.id, stock: 'have' });
  const { item: newer } = await home.op({ type: 'setStock', itemId: seen.id, stock: 'out' });
  assert.notEqual(newer.wantId, seen.wantId);

  const late = await home.buy(seen, home.ali);
  assert.deepEqual([late.status, late.purchase, late.by], ['not_wanted', undefined, undefined]);
  assert.deepEqual((await home.state()).items, [newer]);
  assert.equal(home.count('purchases'), 0);
});

test('the state answers 304 while its rev is still the one the device has', async (t) => {
  const home = await startHome(t);
  await home.add('شیر');
  const ask = (tag?: string) =>
    home.server.request('/api/state', { cookie: home.maryam, headers: { 'if-none-match': tag } });
  const first = await ask();
  const tag = first.headers.get('etag')!;
  assert.equal(tag, `"${((await first.json()) as State).rev}"`);

  for (const same of [tag, `W/${tag}`, tag.replaceAll('"', ''), `"0", ${tag}`]) {
    const response = await ask(same);
    assert.equal(response.status, 304, same);
    assert.equal(await response.text(), '');
    assert.equal(response.headers.get('etag'), tag);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const other of ['"0"', '', '"', `${tag}0`]) assert.equal((await ask(other)).status, 200, other);

  await home.add('نان');
  const next = await ask(tag);
  assert.equal(next.status, 200);
  assert.notEqual(next.headers.get('etag'), tag);
  const anonymous = await home.server.request('/api/state', { headers: { 'if-none-match': next.headers.get('etag')! } });
  assert.equal(anonymous.status, 401);
});

test('any member can undo a purchase for 24 hours, once', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const { purchase } = await home.buy(item);
  const undoBuy = { type: 'undoBuy', purchaseId: purchase!.id } as const;

  home.clock.time += DAY;
  assert.equal((await home.state()).recentPurchases.length, 1);
  home.clock.time += 1;
  assert.equal((await home.state()).recentPurchases.length, 0);
  await home.refused(undoBuy, 409, 'too_late', home.ali);
  home.clock.time -= 1;

  const undone = await home.op(undoBuy, { cookie: home.ali });
  assert.equal(undone.status, 'undone');
  assert.deepEqual(undone.item, { ...item, updatedAt: START + DAY });
  assert.deepEqual((await home.state()).recentPurchases, []);
  await home.refused(undoBuy, 409, 'already_undone');

  // The request is open again and can be bought again.
  assert.equal((await home.buy(item)).status, 'bought');
  assert.equal(home.count('purchases'), 2);
});

test('undoing a purchase leaves an item that is on the list again as it is', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر', { quantity: '۲' });
  const { purchase } = await home.buy(item);
  const { item: newer } = await home.op({ type: 'setStock', itemId: item.id, stock: 'low' });
  const undone = await home.op({ type: 'undoBuy', purchaseId: purchase!.id });
  // What the purchase had brought home goes too.
  const { lots, ...rest } = newer!;
  assert.equal(lots!.length, 1);
  assert.deepEqual(undone.item, { ...rest, buyCount: 0, lastBoughtAt: null });
  const [event] = (await home.history()).events;
  assert.equal(event!.type, 'purchase_undone');
  assert.deepEqual(event!.detail, {
    itemName: 'شیر',
    wantedBefore: true,
    wantedAfter: true,
    stockBefore: 'low',
    stockAfter: 'low',
    quantity: '۲',
    purchaseId: purchase!.id,
  });
});

test('undoing a purchase after the tracking ended does not bring a stock back', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  const { purchase } = await home.buy(item);
  await home.op({ type: 'setTracked', itemId: item.id, tracked: false });
  const { item: after } = await home.op({ type: 'undoBuy', purchaseId: purchase!.id });
  assert.deepEqual([after.tracked, after.stock, after.wantId], [false, 'have', item.wantId]);
});

test('undo puts the item back for 60 seconds', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر', { quantity: '۲', note: 'کم‌چرب' });
  const changes: OpInput[] = [
    { type: 'setStock', itemId: item.id, stock: 'low' },
    { type: 'setStock', itemId: item.id, stock: 'have' },
    { type: 'remove', itemId: item.id },
    { type: 'setTracked', itemId: item.id, tracked: false },
    { type: 'add', name: 'شیر', quantity: '۵' },
  ];
  for (const change of changes) {
    const { opId } = await home.op(change);
    home.clock.time += MINUTE;
    const undone = await home.op({ type: 'undo', targetOpId: opId });
    assert.equal(undone.status, 'undone');
    assert.deepEqual(undone.item, { ...item, updatedAt: home.clock.time });
    await home.refused({ type: 'undo', targetOpId: opId }, 409, 'cannot_undo');
    await home.refused({ type: 'undo', targetOpId: undone.opId }, 409, 'cannot_undo');
  }
  const { opId } = await home.op({ type: 'remove', itemId: item.id });
  home.clock.time += MINUTE + 1;
  const error = await home.refused({ type: 'undo', targetOpId: opId }, 409, 'cannot_undo');
  assert.equal(error.message, 'دیگر نمی‌شود برگرداند، چون این قلم بعد از آن عوض شده است');
});

test('undo is refused after a change, to other members, and for purchases', async (t) => {
  const home = await startHome(t);
  const { item, opId } = await home.add('شیر');
  await home.refused({ type: 'undo', targetOpId: opId }, 409, 'cannot_undo', home.ali);
  await home.refused({ type: 'undo', targetOpId: randomUUID() }, 409, 'cannot_undo');
  // An operation without an effect is no change.
  await home.op({ type: 'setStock', itemId: item.id, stock: 'out' }, { cookie: home.ali });
  await home.op({ type: 'setStock', itemId: item.id, stock: 'low' }, { cookie: home.ali });
  await home.refused({ type: 'undo', targetOpId: opId }, 409, 'cannot_undo');
  const bought = await home.buy(item);
  await home.refused({ type: 'undo', targetOpId: bought.opId }, 409, 'cannot_undo');
});

test('undoing the creation of an item hides it, and it can come back', async (t) => {
  const home = await startHome(t);
  const { item, opId } = await home.add('شیر');
  const undone = await home.op({ type: 'undo', targetOpId: opId });
  assert.deepEqual([undone.item.tracked, undone.item.wanted, undone.item.stock], [false, false, 'have']);
  assert.deepEqual((await home.state()).items, []);
  assert.deepEqual(
    (await home.history()).events.map(({ type }) => type),
    ['undone', 'item_added'],
  );
  const again = await home.add('شیر');
  assert.deepEqual([again.status, again.item.id, again.item.stock], ['added', item.id, 'out']);
});

test('the history shows every purchase with name and time, and which one was undone', async (t) => {
  const home = await startHome(t);
  const purchases = [];
  for (const cookie of [home.maryam, home.ali, home.maryam]) {
    home.clock.time += MINUTE;
    const { item } = await home.add('شیر');
    purchases.push((await home.buy(item, cookie)).purchase!);
  }
  home.clock.time += MINUTE;
  await home.op({ type: 'undoBuy', purchaseId: purchases[2]!.id }, { cookie: home.ali });
  home.sql.exec(`UPDATE members SET removed_at = 1 WHERE name = 'علی'`);

  const { events, nextBefore } = await home.history('?filter=purchases');
  assert.equal(nextBefore, null);
  const open = { voided: false, voidedByName: null, voidedAt: null };
  const undone = { voided: true, voidedByName: 'علی', voidedAt: START + 4 * MINUTE };
  assert.deepEqual(
    events.map(({ id: _, detail: { wantedBefore, wantedAfter, stockBefore, stockAfter, ...detail }, ...event }) => ({
      ...event,
      detail,
    })),
    ([['مریم', 1, undone], ['علی', 2, open], ['مریم', 1, open]] as const).map(([memberName, memberId, voided], index) => ({
      type: 'item_bought',
      memberId,
      memberName,
      itemId: 1,
      itemName: 'شیر',
      at: START + (3 - index) * MINUTE,
      detail: { itemName: 'شیر', purchaseId: 3 - index, ...voided },
    })),
  );
  const all = (await home.history()).events;
  assert.deepEqual([all.length, all[0]!.type, all[0]!.memberName], [7, 'purchase_undone', 'علی']);
  const { members, items } = await home.state();
  assert.deepEqual(members, [
    { id: 1, name: 'مریم', role: 'admin', removed: false },
    { id: 2, name: 'علی', role: 'member', removed: true },
  ]);
  assert.deepEqual([items[0]!.buyCount, items[0]!.lastBoughtAt], [2, START + 2 * MINUTE]);
});

test('the history comes in pages', async (t) => {
  const home = await startHome(t);
  for (let i = 0; i < 5; i++) await home.add(`قلم ${i}`);
  const seen: string[] = [];
  let query = '?limit=2';
  for (const size of [2, 2, 1]) {
    const { events, nextBefore } = await home.history(query);
    assert.equal(events.length, size);
    seen.push(...events.map(({ itemName }) => itemName));
    assert.equal(nextBefore, size === 1 ? null : events.at(-1)!.id);
    query = `?limit=2&before=${nextBefore}`;
  }
  assert.deepEqual(seen, [4, 3, 2, 1, 0].map((i) => `قلم ${i}`));
  assert.equal((await home.history('?limit=5')).nextBefore, null);

  const wrong = ['limit=0', 'limit=101', 'limit=x', 'limit=1e1', 'before=-1', 'before=', 'filter=x', 'other=1', 'limit=1&limit=2'];
  for (const query of wrong) {
    assert.equal((await home.server.request(`/api/history?${query}`, { cookie: home.maryam })).status, 400, query);
  }
});

test('the state holds the home, the members and at most 30 recent purchases', async (t) => {
  const home = await startHome(t);
  for (let i = 0; i < 31; i++) {
    home.clock.time += 1;
    await home.buy((await home.add(`قلم ${i}`, { tracked: false })).item);
  }
  const state = await home.state(home.ali);
  assert.deepEqual(state.home, { id: 1, name: 'خانه‌ی ما', timezone: 'Asia/Tehran' });
  assert.deepEqual(state.me, { id: 2, name: 'علی', role: 'member' });
  assert.equal(state.serverTime, home.clock.time);
  assert.equal(state.rev, 63);
  assert.equal(state.items.length, 31);
  assert.equal(state.recentPurchases.length, 30);
  assert.equal(state.recentPurchases[0]!.itemName, 'قلم 30');
});

test('lengths are checked after cleaning', async (t) => {
  const home = await startHome(t);
  const longest = { name: 'ن'.repeat(60), quantity: '۱'.repeat(30), note: 'ی'.repeat(200) };
  const { item } = await home.add(`  ${longest.name} `, { quantity: ` ${longest.quantity}`, note: `${longest.note}\n` });
  assert.deepEqual([item.name, item.quantity, item.note], Object.values(longest));

  const add = { type: 'add', name: 'شیر' };
  await home.refused({ ...add, name: 'ن'.repeat(61) }, 400, 'invalid_name');
  for (const name of ['', '  ', '\u200c', '\u0640\u0621']) await home.refused({ ...add, name }, 400, 'invalid_name');
  await home.refused({ ...add, quantity: '۱'.repeat(31) }, 400, 'invalid_quantity');
  await home.refused({ ...add, note: 'ی'.repeat(201) }, 400, 'invalid_note');
  assert.equal(home.count('items'), 1);
});

test('markup and SQL in a name are stored and returned as they are', async (t) => {
  const home = await startHome(t);
  const names = ['<img src=x onerror=alert(1)>', "'); DROP TABLE items; --", '<script>alert("x")</script>'];
  for (const name of names) await home.add(name, { note: name });
  const { items } = await home.state();
  assert.deepEqual(items.map(({ name }) => name), names);
  assert.deepEqual(items.map(({ note }) => note), names);
  assert.deepEqual((await home.history()).events.map(({ itemName }) => itemName), names.toReversed());
});

test('malformed operations are refused', async (t) => {
  const home = await startHome(t);
  const { item } = await home.add('شیر');
  const itemId = item.id;
  const wrong: object[] = [
    {},
    { type: 'other', itemId },
    { opId: 'x', type: 'remove', itemId },
    { opId: undefined, type: 'remove', itemId },
    { type: 'remove', itemId: String(itemId) },
    { type: 'remove', itemId: 1.5 },
    { type: 'remove', itemId: -1 },
    { type: 'remove', itemId, stock: 'low' },
    { type: 'setStock', itemId, stock: 'gone' },
    { type: 'setTracked', itemId, tracked: 1 },
    { type: 'add', name: null },
    { type: 'add', name: 'نان', wanted: false },
    { type: 'buy', itemId, wantId: 'x' },
    { type: 'buy', itemId },
    { type: 'undoBuy', purchaseId: '1' },
    { type: 'undo', targetOpId: "' OR 1=1 --" },
  ];
  for (const body of wrong) await home.refused(body, 400, 'invalid_request');
  await home.refused({ type: 'remove', itemId: 99 }, 404, 'item_not_found');
  await home.refused({ type: 'undoBuy', purchaseId: 99 }, 404, 'purchase_not_found');
  assert.equal(home.count('operations'), 1);
});

test('nothing works without a session or from another origin', async (t) => {
  const { server, maryam, count } = await startHome(t);
  const add = { opId: randomUUID(), type: 'add', name: 'شیر' };
  for (const path of ['/api/state', '/api/history']) assert.equal((await server.request(path)).status, 401, path);
  assert.equal((await server.post('/api/ops', add)).status, 401);
  const foreign = await server.post('/api/ops', add, { cookie: maryam, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  assert.equal(count('items'), 0);
});

test('operations are forgotten after 30 days, when the home is opened and once a day', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const home = await startHome(t);
  await home.add('شیر');
  home.clock.time += 30 * DAY;
  t.mock.timers.tick(DAY);
  assert.equal(home.count('operations'), 1);
  home.clock.time += 1;
  await home.add('نان');
  t.mock.timers.tick(DAY);
  assert.equal(home.count('operations'), 1);

  await home.server.close();
  home.clock.time += 30 * DAY + 1;
  const next = await startTestServer(t, { clock: home.clock, dataDir: home.server.dataDir });
  next.homes.get(1);
  assert.equal(home.count('operations'), 0);
  assert.equal(home.count('items'), 2);
});

test('the database itself refuses an item that breaks a rule', async (t) => {
  const home = await startHome(t);
  await home.add('شیر');
  for (const change of [`wanted = 0, want_id = NULL`, `tracked = 0`, `want_id = NULL`, `stock = 'gone'`]) {
    assert.throws(() => home.sql.exec(`UPDATE items SET ${change}`), /CHECK constraint failed/, change);
  }
});
