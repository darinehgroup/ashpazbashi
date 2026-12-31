// The queue of "add" and "buy", and how a fresh state of the server is taken over.
import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { Item, OpResult, State } from '../../core/api.ts';
import { NEW_ITEM } from '../../core/stock.ts';
import { createLocal, memoryLocal, QUEUE_KEY, QUEUE_MAX, STATE_KEY } from '../../web/src/local.ts';
import { createStore, LATE_MS, type QueueEvent } from '../../web/src/store.ts';

const WANT = '11111111-1111-4111-8111-111111111111';

const item = (id: number, name: string, more: Partial<Item> = {}): Item => ({
  ...NEW_ITEM,
  id,
  name,
  tracked: true,
  wanted: true,
  stock: 'out',
  wantId: WANT,
  addedBy: 1,
  addedAt: id,
  updatedAt: 1,
  buyCount: 0,
  lastBoughtAt: null,
  ...more,
});
const milk = item(1, 'شیر');

const state = (items: Item[] = [], rev = 1): State => ({
  rev,
  serverTime: 1000,
  home: { id: 1, name: 'خانه', timezone: 'Asia/Tehran' },
  me: { id: 1, name: 'مریم', role: 'admin' },
  members: [],
  items,
  recentPurchases: [],
});

type Body = { opId: string; type: string; [key: string]: unknown };

/** A server that can be unplugged. While it is up it answers every operation with what `answers` says. */
function fakeServer(t: TestContext, initial: State) {
  const server = {
    up: true,
    state: initial,
    ops: [] as Body[],
    /** The If-None-Match of each GET /api/state. */
    asked: [] as (string | undefined)[],
    answers: (body: Body): Response | Promise<Response> =>
      Response.json({ status: body.type === 'buy' ? 'bought' : 'added' }),
  };
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (!server.up) throw new TypeError('offline');
    if (path === '/api/state') {
      const tag = (init.headers as Record<string, string>)['if-none-match'];
      server.asked.push(tag);
      if (tag === `"${server.state.rev}"`) return new Response(null, { status: 304 });
      return Response.json(server.state);
    }
    const body = JSON.parse(init.body as string) as Body;
    server.ops.push(body);
    return server.answers(body);
  });
  return server;
}

/** Lets everything that is already on its way happen. */
const ticks = async () => {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
};

const add = (name: string) => ({ type: 'add', name, quantity: '', note: '', tracked: true }) as const;

/** A store that has loaded and then lost its server. */
async function unplugged(t: TestContext, items: Item[] = [milk], local = memoryLocal()) {
  const server = fakeServer(t, state(items));
  const store = createStore(() => 1000, () => true, { local });
  await store.load();
  const events: QueueEvent[] = [];
  store.onQueue((event) => events.push(event));
  server.up = false;
  return { server, store, local, events };
}

test('without a server, adds and buys wait on the device, marked, in the order of the taps', async (t) => {
  const { server, store, local } = await unplugged(t);
  store.send(add('پنیر'));
  store.send({ type: 'buy', item: milk });
  store.send(add('کره'));
  await ticks();

  const shown = store.getSnapshot();
  assert.equal(shown.queued, 3);
  assert.deepEqual([...shown.waiting.items], ['پنیر', 'کره']);
  assert.deepEqual([...shown.waiting.blocked], ['پنیر', 'کره'], 'a new item cannot be bought before it is sent');
  assert.equal(shown.waiting.purchases.size, 1);
  assert.equal(shown.state!.items.find((other) => other.id === 1)!.wanted, false);
  assert.deepEqual(local.readOutbox().queue.map((queued) => queued.type), ['add', 'buy', 'add']);
  assert.equal(server.ops.length, 0);

  server.up = true;
  store.flush();
  await ticks();
  assert.deepEqual(server.ops.map((body) => [body.type, body.name ?? body.itemId]), [['add', 'پنیر'], ['buy', 1], ['add', 'کره']]);
  assert.equal(store.getSnapshot().queued, 0);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('a lost answer is sent again with the same opId, also after the app was closed', async (t) => {
  const server = fakeServer(t, state([milk]));
  const local = memoryLocal();
  const first = createStore(() => 1000, () => true, { local });
  await first.load();
  server.answers = () => {
    throw new TypeError('the connection went before the answer');
  };
  const sent = first.send({ type: 'buy', item: milk });
  await ticks();
  assert.equal(server.ops.length, 1);

  // A new start of the app: the saved list and the queue are there at once, before any answer.
  server.up = false;
  const second = createStore(() => 2000, () => true, { local });
  assert.equal(second.getSnapshot().queued, 1);
  assert.equal(second.getSnapshot().savedAt, 1000);
  assert.equal(second.getSnapshot().state!.recentPurchases.length, 1);

  server.up = true;
  server.answers = () => Response.json({ status: 'bought' });
  second.flush();
  await ticks();
  assert.deepEqual(server.ops[1], server.ops[0]);
  assert.equal(server.ops[1]!.opId, sent.opId);
  assert.equal(second.getSnapshot().queued, 0);
});

test('429, a server error and a lost connection keep the queue, and stop it there', async (t) => {
  for (const status of [429, 500, 502]) {
    const { server, store } = await unplugged(t);
    server.up = true;
    server.answers = () => Response.json({ error: 'x', message: 'x' }, { status });
    store.send(add('پنیر'));
    store.send(add('کره'));
    await ticks();
    store.flush();
    await ticks();
    assert.equal(store.getSnapshot().queued, 2, `${status}`);
    assert.deepEqual(new Set(server.ops.map((body) => body.name)), new Set(['پنیر']), `${status}: the second waits`);
    assert.deepEqual(store.getSnapshot().rejected, []);
    server.answers = () => Response.json({ status: 'added' });
    store.flush();
    await ticks();
    assert.equal(store.getSnapshot().queued, 0);
  }
});

test('what the server refuses for good leaves the queue and is kept as a message until it is closed', async (t) => {
  const { server, store, local, events } = await unplugged(t);
  store.send({ type: 'buy', item: milk });
  store.send(add('کره'));
  await ticks();
  server.up = true;
  server.answers = (body) =>
    body.type === 'buy'
      ? Response.json({ error: 'item_not_found', message: 'x' }, { status: 404 })
      : Response.json({ status: 'added' });
  store.flush();
  await ticks();

  assert.equal(store.getSnapshot().queued, 0);
  assert.deepEqual(store.getSnapshot().rejected.map(({ type, name, error }) => [type, name, error]), [
    ['buy', 'شیر', 'item_not_found'],
  ]);
  assert.equal(events.filter((event) => event.kind === 'rejected').length, 1);
  assert.equal(store.getSnapshot().state!.items.find((other) => other.id === 1)!.wanted, true, 'back on the list');
  assert.equal(createStore(() => 1, () => true, { local }).getSnapshot().rejected.length, 1);

  store.dismissRejected();
  assert.deepEqual(store.getSnapshot().rejected, []);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('a 401 throws the whole queue away', async (t) => {
  const { server, store, local } = await unplugged(t);
  store.send(add('پنیر'));
  store.send(add('کره'));
  await ticks();
  server.up = true;
  server.answers = () => Response.json({ error: 'unauthenticated', message: 'x' }, { status: 401 });
  store.flush();
  await ticks();
  assert.equal(server.ops.length, 1);
  assert.equal(store.getSnapshot().queued, 0);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('a buy that waited does not take the newer request of the same item off the list', async (t) => {
  const { server, store, events } = await unplugged(t);
  store.send({ type: 'buy', item: milk });
  await ticks();

  // Meanwhile another member bought it and asked for it again.
  const again = { ...milk, wantId: '22222222-2222-4222-8222-222222222222' };
  server.up = true;
  server.state = state([again], 5);
  await store.load();
  assert.equal(store.getSnapshot().state!.items[0]!.wanted, true);

  server.answers = () => Response.json({ status: 'not_wanted', item: again } satisfies OpResult);
  store.flush();
  await ticks();
  assert.equal(server.ops[0]!.wantId, WANT);
  const done = events.find((event) => event.kind === 'done');
  assert.equal(done?.result.status, 'not_wanted');
});

test('a buy behind the add it builds on gets the item and request of the server, also after a restart', async (t) => {
  const { server, store, local } = await unplugged(t, []);
  store.send(add('پنیر'));
  const temporary = store.getSnapshot().state!.items[0]!;
  store.send({ type: 'buy', item: temporary });
  await ticks();

  const real = item(7, 'پنیر', { wantId: '33333333-3333-4333-8333-333333333333' });
  server.up = true;
  server.answers = (body) => {
    if (body.type === 'add') return Response.json({ status: 'added', item: real });
    throw new TypeError('lost between the two');
  };
  store.flush();
  await ticks();
  const [kept] = local.readOutbox().queue;
  assert.ok(kept?.type === 'buy' && kept.itemId === 7 && kept.wantId === real.wantId && !kept.invented);

  server.answers = () => Response.json({ status: 'bought' });
  createStore(() => 1000, () => true, { local }).flush();
  await ticks();
  assert.equal(server.ops.at(-1)!.itemId, 7);
  assert.equal(server.ops.at(-1)!.wantId, real.wantId);
});

test('the queue takes 100 actions and says when it is full', async (t) => {
  const { store } = await unplugged(t, []);
  for (let i = 0; i < QUEUE_MAX; i++) {
    assert.equal(store.queueFull(), false);
    store.send(add(`قلم ${i}`));
  }
  assert.equal(store.queueFull(), true);
});

test('another tab of the same browser shares the queue', async (t) => {
  const { server, store, local } = await unplugged(t);
  const other = createStore(() => 1000, () => true, { local });
  store.send(add('پنیر'));
  other.send(add('کره'));
  await ticks();
  assert.equal(local.readOutbox().queue.length, 2, 'neither overwrites the other');

  server.up = true;
  store.flush();
  await ticks();
  assert.deepEqual(server.ops.map((body) => body.name), ['پنیر', 'کره']);
  other.sync();
  assert.equal(other.getSnapshot().queued, 0);
});

test('after signing out nothing is saved or sent any more', async (t) => {
  const local = memoryLocal();
  const server = fakeServer(t, state([milk]));
  let signedIn = true;
  const store = createStore(() => 1000, () => signedIn, { local });
  await store.load();
  server.up = false;
  store.send(add('پنیر'));
  await ticks();
  signedIn = false;
  local.clear();
  server.up = true;
  store.flush();
  await store.load();
  await ticks();
  assert.equal(server.ops.length, 0);
  assert.equal(local.readState(), null);
  assert.deepEqual(local.readOutbox().queue, []);
});

test('requests for the state become one, and an unchanged home answers 304', async (t) => {
  const server = fakeServer(t, state([milk], 4));
  const store = createStore(() => 1000);
  await Promise.all([store.load(), store.load(), store.load()]);
  // The first, and one more for what may have changed while it was under way.
  assert.deepEqual(server.asked, [undefined, '"4"']);
  const before = store.getSnapshot();
  await store.load();
  assert.equal(store.getSnapshot().loads, before.loads + 1);
  assert.equal(store.getSnapshot().state!.items.length, 1);
  assert.equal(store.getSnapshot().loadError, null);
});

test('changes of others are marked, and a row they bought stays for two seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bread = item(2, 'نان');
  const server = fakeServer(t, state([milk, bread]));
  const store = createStore(() => 1000);
  await store.load();
  assert.equal(store.getSnapshot().remote.seq, 0, 'the first load is not news');

  const purchase = { id: 9, itemId: 1, itemName: 'شیر', buyerId: 2, boughtAt: 900, quantity: '' };
  server.state = {
    ...state([{ ...milk, wanted: false, wantId: null, stock: 'have' }, { ...bread, stock: 'low' }, item(3, 'ماست')], 2),
    recentPurchases: [purchase],
  };
  await store.load();
  let shown = store.getSnapshot();
  assert.deepEqual(shown.remote.changes.map((change) => [change.kind, change.key]), [
    ['bought', 'شیر'],
    ['changed', 'نان'],
    ['added', 'ماست'],
  ]);
  assert.deepEqual(shown.leaving.map((gone) => gone.item.name), ['شیر']);
  assert.deepEqual([...shown.marked], ['purchase:9', 'نان', 'ماست']);

  t.mock.timers.tick(1500);
  assert.equal(store.getSnapshot().marked.size, 0);
  t.mock.timers.tick(500);
  shown = store.getSnapshot();
  assert.deepEqual(shown.leaving, []);
});

test('what this member does is not news', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  server.answers = () => {
    server.state = state([{ ...milk, wanted: false, wantId: null, stock: 'have' }], 2);
    return Response.json({ status: 'changed', item: server.state.items[0] });
  };
  await store.send({ type: 'remove', item: milk }).done;
  await ticks();
  assert.equal(store.getSnapshot().remote.seq, 0);
});

test('while a finger is on the screen the list does not change', async (t) => {
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  store.touch(true);
  server.state = state([milk, item(2, 'نان')], 2);
  await store.load();
  assert.equal(store.getSnapshot().state!.items.length, 1);
  store.touch(false);
  assert.equal(store.getSnapshot().state!.items.length, 2);
});

const bought = { id: 7, itemId: 1, itemName: 'شیر', buyerId: 1, boughtAt: 1000, quantity: '' };
const boughtAnswer = (body: Body) =>
  Response.json(body.type === 'buy' ? { status: 'bought', purchase: bought } : { status: 'changed' });

/** A buy that is on its way, then undone, then left without an answer. */
async function undoneOnTheWay(t: TestContext) {
  const server = fakeServer(t, state([milk]));
  const local = memoryLocal();
  const store = createStore(() => 1000, () => true, { local });
  await store.load();
  let lose = () => {};
  server.answers = () =>
    new Promise((_, reject) => (lose = () => reject(new TypeError('the connection went before the answer'))));
  const buy = store.send({ type: 'buy', item: milk });
  const undo = store.send({ type: 'undoBuy', purchase: buy.purchase! });
  await ticks();
  lose();
  await ticks();
  server.answers = boughtAnswer;
  return { server, local, store, buy, undo };
}

const sentAs = (ops: Body[]) => ops.map((body) => [body.type, body.opId]);

test('the undo of a buy that got no answer waits for it and follows it', async (t) => {
  const { server, local, store, buy, undo } = await undoneOnTheWay(t);
  assert.deepEqual(server.ops.map((body) => body.type), ['buy'], 'the undo does not overtake its buy');
  assert.equal(store.getSnapshot().queued, 2);
  assert.equal(store.getSnapshot().state!.items[0]!.wanted, true, 'shown as undone already');

  store.flush();
  await ticks();
  assert.equal((await undo.done).kind, 'done');
  assert.deepEqual(sentAs(server.ops).slice(1), [['buy', buy.opId], ['undoBuy', undo.opId]]);
  assert.equal(server.ops[2]!.purchaseId, 7);
  assert.equal(store.getSnapshot().queued, 0);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('that undo is kept on the device, also when the app is closed before or between the two', async (t) => {
  const { server, local, buy, undo } = await undoneOnTheWay(t);

  // Closed while both wait. The next start gets the buy through, and loses the undo.
  server.answers = (body) => {
    if (body.type === 'undoBuy') throw new TypeError('lost between the two');
    return boughtAnswer(body);
  };
  const second = createStore(() => 2000, () => true, { local });
  assert.equal(second.getSnapshot().queued, 2);
  assert.equal(second.getSnapshot().state!.items[0]!.wanted, true);
  second.flush();
  await ticks();
  assert.equal(second.getSnapshot().queued, 1, 'the undo still waits');
  second.sync();
  assert.equal(second.getSnapshot().queued, 1, 'the sent buy does not come back from the device');

  // Closed again: both are sent, with the same opIds, so the server does neither twice.
  server.ops.length = 0;
  server.answers = boughtAnswer;
  const third = createStore(() => 3000, () => true, { local });
  third.flush();
  await ticks();
  assert.deepEqual(sentAs(server.ops), [['buy', buy.opId], ['undoBuy', undo.opId]]);
  assert.equal(third.getSnapshot().queued, 0);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('the undo of a buy that another member made first is dropped with it', async (t) => {
  const { server, local, store, undo } = await undoneOnTheWay(t);
  server.answers = () =>
    Response.json({ status: 'already_bought', by: 'علی', purchase: { ...bought, buyerId: 2 } });
  store.flush();
  await ticks();
  assert.equal((await undo.done).kind, 'dropped');
  assert.deepEqual(server.ops.map((body) => body.type), ['buy', 'buy']);
  assert.deepEqual(local.readOutbox(), { queue: [], rejected: [] });
});

test('another tab forgets a waiting undo once the first tab has sent it', async (t) => {
  const { local, store } = await undoneOnTheWay(t);
  const other = createStore(() => 1000, () => true, { local });
  assert.equal(other.getSnapshot().queued, 2);

  store.flush();
  await ticks();
  assert.deepEqual(local.readOutbox().queue, []);
  other.sync();
  assert.equal(other.getSnapshot().queued, 0);
  assert.equal(other.unsent(), 0);
});

test('an undo tapped while another tab is sending the buy stays on the device until it is sent', async (t) => {
  const server = fakeServer(t, state([milk]));
  const local = memoryLocal();
  const store = createStore(() => 1000, () => true, { local });
  await store.load();
  server.up = false;
  const buy = store.send({ type: 'buy', item: milk });
  await ticks();

  // The other tab has the buy on its way when the undo is tapped in the first one.
  const other = createStore(() => 1000, () => true, { local });
  await ticks();
  server.up = true;
  let answer = () => {};
  server.answers = (body) => new Promise((resolve) => (answer = () => resolve(boughtAnswer(body))));
  other.flush();
  await ticks();
  const undo = store.send({ type: 'undoBuy', purchase: buy.purchase! });
  other.sync();
  server.answers = () => {
    throw new TypeError('lost before the undo');
  };
  answer();
  await ticks();
  assert.equal(local.readOutbox().queue.length, 1, 'the record stays for the undo');

  // Every "storage" event and every new try begins like this.
  other.sync();
  assert.equal(other.getSnapshot().queued, 1);
  server.ops.length = 0;
  server.answers = boughtAnswer;
  other.flush();
  await ticks();
  assert.deepEqual(sentAs(server.ops), [['undoBuy', undo.opId]]);
  assert.deepEqual(local.readOutbox().queue, []);
  store.sync();
  assert.equal(store.unsent(), 0);
});

test('removing an item that is still being added waits for the addition', async (t) => {
  const server = fakeServer(t, state([]));
  const store = createStore(() => 1000);
  await store.load();
  let lose = () => {};
  server.answers = () => new Promise((_, reject) => (lose = () => reject(new TypeError('lost'))));
  store.send(add('پنیر'));
  const shown = store.getSnapshot().state!.items[0]!;
  const removal = store.send({ type: 'remove', item: shown });
  const undoing = store.send({ type: 'undo', targetOpId: removal.opId, before: shown });
  await ticks();
  lose();
  await ticks();
  assert.deepEqual(server.ops.map((body) => body.type), ['add']);

  const real = item(7, 'پنیر');
  server.answers = () => Response.json({ status: 'changed', item: real });
  store.flush();
  await ticks();
  assert.deepEqual(server.ops.map((body) => body.type), ['add', 'add', 'remove', 'undo']);
  assert.equal(server.ops[2]!.itemId, 7);
  assert.equal((await removal.done).kind, 'done');
  assert.equal((await undoing.done).kind, 'done');
});

test('a buy that was already late is still announced as waiting once its request fails', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = fakeServer(t, state([milk]));
  const store = createStore(() => 1000);
  await store.load();
  const events: QueueEvent[] = [];
  store.onQueue((event) => events.push(event));
  let lose = () => {};
  server.answers = () => new Promise((_, reject) => (lose = () => reject(new TypeError('timed out'))));
  assert.equal(store.send({ type: 'buy', item: milk }).held, false);
  await ticks();
  t.mock.timers.tick(LATE_MS);
  assert.equal(store.getSnapshot().waiting.purchases.size, 1);
  assert.equal(events.length, 0);
  lose();
  await ticks();
  assert.deepEqual(events.map((event) => event.kind), ['held']);

  // Once: the next failure of the same buy says nothing new.
  store.flush();
  await ticks();
  lose();
  await ticks();
  assert.equal(events.length, 1);
});

test('a server that answers but does not take what waits is told apart from a lost connection', async (t) => {
  for (const status of [429, 500]) {
    const { server, store } = await unplugged(t);
    store.send(add('پنیر'));
    await ticks();
    assert.equal(store.getSnapshot().stuck, false, 'no answer at all');

    server.up = true;
    server.answers = () => Response.json({ error: 'x', message: 'x' }, { status });
    server.asked.length = 0;
    store.flush();
    await ticks();
    assert.equal(store.getSnapshot().stuck, true, `${status}`);
    assert.equal(server.asked.length, 1, 'a fresh list is asked for, as none follows from the queue');

    server.answers = () => Response.json({ status: 'added' });
    store.flush();
    assert.equal(store.getSnapshot().stuck, false);
    await ticks();
  }
});

test('a row that stays for a moment gives way to what this member does with the item', async (t) => {
  for (const what of ['undo', 'add'] as const) {
    const server = fakeServer(t, state([milk]));
    const store = createStore(() => 1000);
    await store.load();
    const purchase = { ...bought, id: 9, buyerId: 2 };
    server.state = { ...state([{ ...milk, wanted: false, wantId: null, stock: 'have' }], 2), recentPurchases: [purchase] };
    await store.load();
    assert.equal(store.getSnapshot().leaving.length, 1);

    store.send(what === 'undo' ? { type: 'undoBuy', purchase } : add('شیر'));
    assert.deepEqual(store.getSnapshot().leaving, [], what);
    assert.equal(store.getSnapshot().state!.items[0]!.wanted, true);
    await ticks();
  }
});

test('what stays on the device goes with clear, and a storage that throws is replaced by memory', () => {
  const entries = new Map<string, string>();
  const local = createLocal(() => ({
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  }));
  local.writeState({ savedAt: 1, state: state([milk]) });
  local.writeOutbox({ queue: [], rejected: [{ opId: 'a', type: 'add', name: 'x', error: 'y' }] });
  assert.deepEqual([...entries.keys()], [STATE_KEY, QUEUE_KEY]);
  assert.equal(STATE_KEY, 'sabad.state.v1');
  assert.equal(QUEUE_KEY, 'sabad.queue.v1');
  local.clear();
  assert.equal(entries.size, 0);

  entries.set(STATE_KEY, '{broken');
  assert.equal(local.readState(), null);

  const without = createLocal(() => {
    throw new Error('private window');
  });
  without.writeState({ savedAt: 1, state: state([milk]) });
  assert.equal(without.readState()?.savedAt, 1);
  without.clear();
  assert.equal(without.readState(), null);
});
